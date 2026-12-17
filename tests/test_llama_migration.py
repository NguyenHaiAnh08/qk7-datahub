"""Ollama → llama.cpp: names, resources and request translation. / Chuyển Ollama sang llama.cpp: tên, tài nguyên và chuyển đổi yêu cầu."""
from contextlib import contextmanager
import json
from pathlib import Path
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / "Luong1_Nap_Tai_Lieu" / "config.json"
# Target laptop: Core i5-1334U (2P + 8E = 10 cores), 16 GB RAM, Iris Xe only. / Máy đích: i5-1334U 10 lõi, 16 GB RAM, chỉ có Iris Xe.
TARGET_CORES = 10


def _gguf(path):
    """Write a tiny file with a GGUF header. / Ghi tệp nhỏ có phần đầu GGUF."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"GGUF" + b"\0" * 64)
    return path


def test_thread_budget_fits_target_laptop(monkeypatch):
    from runtime_support.threads import llama_threads

    monkeypatch.delenv("RAG_LLAMA_THREADS", raising=False)
    assert llama_threads(TARGET_CORES) == 4
    assert llama_threads(4) == 2 and llama_threads(1) == 1
    monkeypatch.setenv("RAG_LLAMA_THREADS", "3")
    assert llama_threads(TARGET_CORES) == 3


def test_embedding_revision_and_signature_unchanged():
    """Existing indexes and half-done runs stay valid after the switch. / Chỉ mục và lượt nạp dở vẫn hợp lệ sau khi chuyển."""
    from model_services.llama_embedding import embedding_revision
    from Luong1_Nap_Tai_Lieu.ingestion_state import signature

    new = json.loads(CONFIG.read_text(encoding="utf-8"))
    old = json.loads(json.dumps(new))
    old["ollama_embedding"] = old.pop("gguf_embedding")
    old["embedding_gpu"] = "auto"
    old["language_review"].update(missing_model="ollama", grammar_model="qwen3.5:4b")
    assert embedding_revision(new) == f'{new["embedding_revision"]}:ollama:qwen3-embedding:0.6b'
    assert signature(new) == signature(old)


def test_saved_ollama_choices_are_mapped():
    from model_services.dev_models import apply

    base = json.loads(CONFIG.read_text(encoding="utf-8"))
    config = apply(base, {"embedding": "ollama:qwen3-embedding:0.6b", "weak": "ollama:qwen3.5:2b"})
    assert config["gguf_embedding"] == "qwen3-embedding:0.6b"
    assert config["dev_models"]["weak"] == "auto"
    assert "gguf_embedding" not in apply(base, {"embedding": "local"})


def test_bundled_gguf_keeps_model_names(tmp_path):
    from model_services import llama_runtime

    _gguf(tmp_path / "gguf" / "qwen3.5-4b-Q4_K_M.gguf")
    assert set(llama_runtime.model_files(tmp_path)) == {"qwen3.5/4b"}
    labels = llama_runtime.model_labels(tmp_path)
    assert labels["qwen3.5/4b"] == "qwen3.5:4b · Q4_K_M"
    assert labels["auto"] == "Tự động · qwen3.5:4b · Q4_K_M"
    assert llama_runtime.model_path(tmp_path, "auto").name == "qwen3.5-4b-Q4_K_M.gguf"


def test_resource_flags_follow_binary_help(monkeypatch):
    from model_services import llama_runtime

    monkeypatch.delenv("RAG_LLAMA_IDLE_SECONDS", raising=False)
    monkeypatch.setattr(llama_runtime, "help_output",
                        lambda exe, rev: "--repack, -nr, --no-repack --sleep-idle-seconds --no-webui")
    assert llama_runtime.resource_flags("x", 1) == ["--no-repack", "--sleep-idle-seconds", "300", "--no-webui"]
    monkeypatch.setattr(llama_runtime, "help_output", lambda exe, rev: "")
    assert llama_runtime.resource_flags("x", 1) == []


@pytest.fixture
def captured(monkeypatch):
    """Capture llama-server commands instead of starting them. / Ghi lại lệnh llama-server thay vì chạy."""
    from model_services import llama_runtime
    from runtime_support import threads

    commands = []

    @contextmanager
    def fake_launch(command, url, client, stderr, env=None):
        commands.append(command)
        yield url

    monkeypatch.setattr(llama_runtime, "launch_process", fake_launch)
    monkeypatch.setattr(llama_runtime, "help_output", lambda exe, rev: "--no-repack --sleep-idle-seconds")
    monkeypatch.setattr(threads, "llama_threads", lambda physical=None: 4)
    monkeypatch.setenv("RAG_PROFILE", "cpu")
    return commands


def test_generator_shares_one_server_on_cpu(tmp_path, monkeypatch, captured):
    from types import SimpleNamespace
    from model_services import llama_runtime
    import httpx

    server = _gguf(tmp_path / "llama.cpp" / "llama-server.exe")
    _gguf(tmp_path / "gguf" / "qwen3.5-4b-Q4_K_M.gguf")
    monkeypatch.setattr(llama_runtime, "server_executable", lambda root: server)
    with httpx.Client() as client:
        with llama_runtime.launch(tmp_path, "auto", SimpleNamespace(context=4096, profile="cpu"), client):
            pass
    command = captured[0]
    value = lambda flag: command[command.index(flag) + 1]
    assert value("-c") == "8192" and value("-np") == "2" and "-kvu" in command
    assert value("-t") == value("-tb") == "4" and value("-ngl") == "0"
    assert "--no-repack" in command and value("--sleep-idle-seconds") == "300"


def test_embedding_server_command(tmp_path, monkeypatch, captured):
    from model_services import llama_embedding, llama_runtime

    server = _gguf(tmp_path / "llama.cpp" / "llama-server.exe")
    _gguf(tmp_path / llama_embedding.GGUF_FILES["qwen3-embedding:0.6b"])
    monkeypatch.setattr(llama_runtime, "server_executable", lambda root: server)
    encoder = llama_embedding.ResidentEncoder(tmp_path)
    encoder.endpoint("qwen3-embedding:0.6b")
    command = captured[0]
    value = lambda flag: command[command.index(flag) + 1]
    assert value("--pooling") == "last" and "--embedding" in command
    assert value("-c") == "2048" and value("-np") == "2" and value("-t") == "4" and value("-ngl") == "0"
    assert "--no-repack" in command
    encoder.close()
    with pytest.raises(RuntimeError, match="EMBEDDING_GGUF_MISSING"):
        encoder.endpoint("other-encoder")


def test_query_lane_has_its_own_small_server(tmp_path, monkeypatch, captured):
    """Questions never queue behind a document batch. / Câu hỏi không xếp hàng sau lô tài liệu."""
    from model_services import llama_embedding, llama_runtime

    server = _gguf(tmp_path / "llama.cpp" / "llama-server.exe")
    _gguf(tmp_path / llama_embedding.GGUF_FILES["qwen3-embedding:0.6b"])
    monkeypatch.setattr(llama_runtime, "server_executable", lambda root: server)
    query = llama_embedding.resident(tmp_path, "query")
    assert query is not llama_embedding.resident(tmp_path) and query.lane == "query"
    query.endpoint("qwen3-embedding:0.6b")
    command = captured[0]
    value = lambda flag: command[command.index(flag) + 1]
    assert value("-np") == "1" and value("-c") == "512" and value("-t") == "2"
    llama_embedding.close_all(tmp_path)
    with pytest.raises(ValueError, match="EMBEDDING_LANE_UNKNOWN"):
        llama_embedding.resident(tmp_path, "other")


def test_query_embedding_is_sent_on_query_lane(monkeypatch):
    from model_services import llama_embedding, model_client

    sent = []
    monkeypatch.setattr(model_client, "available", lambda: True)
    monkeypatch.setattr(model_client, "call", lambda op, values, **kw: sent.append((op, values, kw)) or [[1.0]])
    llama_embedding.embed("models", "qwen3-embedding:0.6b", ["câu hỏi"], lane="query")
    assert sent[0][0] == "gguf_embedding" and sent[0][1][2] == "query" and sent[0][2]["timeout"] == 60


def test_review_request_becomes_schema_chat(monkeypatch):
    """Ollama-shaped review payloads are sent as a JSON-schema chat request. / Yêu cầu rà soát dạng Ollama được gửi thành chat có JSON schema."""
    from language_core import llm_client
    import httpx

    sent = {}

    def handler(request):
        sent.update(json.loads(request.content), auth=request.headers["Authorization"], path=request.url.path)
        return httpx.Response(200, json={"choices": [{"message": {"content": "{\"loi\": []}"}, "finish_reason": "length"}]})

    real_client = httpx.Client
    monkeypatch.setattr(llm_client, "_endpoint", lambda name, timeout: ("http://127.0.0.1:9", "secret"))
    monkeypatch.setattr(llm_client.httpx, "Client", lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw))
    schema = {"type": "object"}
    answer = llm_client.request_model("/api/generate", {
        "model": "auto", "system": "S", "prompt": "P", "format": schema,
        "options": {"temperature": 0, "num_ctx": 8192, "num_predict": 128}}, timeout=5)
    assert answer == {"response": "{\"loi\": []}", "done_reason": "length"}
    assert sent["json_schema"] == schema and sent["max_tokens"] == 128 and sent["path"] == "/v1/chat/completions"
    assert [m["role"] for m in sent["messages"]] == ["system", "user"] and sent["auth"] == "Bearer secret"
    assert llm_client.model_name("qwen3.5:4b") == llm_client.CURRENT
    assert llm_client.model_name("qwen3:4b-instruct") == "qwen3/4b-instruct"


def test_review_reuses_resident_answer_model(tmp_path, monkeypatch):
    from model_services import llama_runtime

    generator = llama_runtime.ResidentGenerator(tmp_path)
    generator.identity = (Path("other.gguf"), 1, 1, 8192, "cpu", None)
    generator.url, generator.token = "http://127.0.0.1:9", "t"

    class Healthy:
        def get(self, url, timeout):
            from types import SimpleNamespace
            return SimpleNamespace(is_success=True)

    generator.client = Healthy()
    assert generator.endpoint("current", 8192, "cpu") == ("http://127.0.0.1:9", "t")


def test_legacy_review_modes_still_load():
    from language_core.review_pipeline import LanguageReview

    config = json.loads(CONFIG.read_text(encoding="utf-8"))
    config["language_review"] = dict(config["language_review"], mode="ollama", missing_model="ollama")
    review = LanguageReview(config, ROOT.parent / "models")
    assert review.mode == "llm" and review.spell == review.missing == "llm"


def test_no_ollama_left_in_runtime_code():
    files = subprocess.run(["git", "grep", "-l", "-i", "import ollama\\|ollama_local\\|ollama_metadata\\|start_ollama",
                            "--", "*.py", ":!tests"], cwd=ROOT, capture_output=True, text=True).stdout.split()
    assert files == []


def test_release_retrieval_can_keep_the_reranker(monkeypatch):
    # The reranker stays resident unless memory is still short. / Model xếp hạng được giữ trừ khi vẫn thiếu RAM.
    from functools import lru_cache
    from model_services import model_loaders

    @lru_cache(maxsize=2)
    def ranker(path):
        return object()

    @lru_cache(maxsize=2)
    def encoder(path, device):
        return object()

    monkeypatch.setattr(model_loaders, "ranker", ranker)
    monkeypatch.setattr(model_loaders, "encoder", encoder)
    ranker("r"); encoder("e", "cpu")
    model_loaders.release_retrieval(keep_ranker=True)
    assert ranker.cache_info().currsize == 1 and encoder.cache_info().currsize == 0
    model_loaders.release_retrieval()
    assert ranker.cache_info().currsize == 0


def test_running_generator_is_reused_without_eviction(tmp_path, monkeypatch):
    # running() is true only for a healthy server of the same model, context and profile. / Chỉ đúng khi server cùng model, ngữ cảnh, cấu hình còn sống.
    from model_services import llama_runtime as lr

    model = tmp_path / "m.gguf"; model.write_bytes(b"x")
    monkeypatch.setattr(lr, "model_path", lambda root, name: model if name == "qwen3.5/4b" else None)
    gen = lr.ResidentGenerator(tmp_path)
    assert not gen.running("qwen3.5/4b", 4096, "cpu")

    class Client:
        def get(self, url, timeout):
            return type("R", (), {"is_success": True})()

    gen.identity, gen.url, gen.client = (model, 1, 1, 8192, "cpu", None), "http://x", Client()
    assert gen.running("qwen3.5/4b", 4096, "cpu")
    assert not gen.running("qwen3.5/4b", 4096, "light")
    assert not gen.running("qwen3.5/2b", 4096, "cpu")
