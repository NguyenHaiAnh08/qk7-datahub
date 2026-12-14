"""Offline inference entry point for an external Python environment. / Điểm suy luận offline cho môi trường Python bên ngoài."""

from contextlib import redirect_stdout
import gc
import json
import os
from pathlib import Path
import sys


def load_bartpho_tokenizer(path):
    from sentencepiece.sentencepiece_model_pb2 import ModelProto
    from transformers import BartphoTokenizer

    path = Path(path)
    tokenizer = BartphoTokenizer(
        str(path / "sentencepiece.bpe.model"), str(path / "dict.txt"),
        model_max_length=1024, clean_up_tokenization_spaces=False,
    )
    processor = tokenizer.sp_model
    proto = ModelProto.FromString(processor.serialized_model_proto())
    vocabulary = tokenizer.get_vocab()
    for piece in proto.pieces:
        if piece.type == ModelProto.SentencePiece.NORMAL and len(piece.piece) > 1 and piece.piece not in vocabulary:
            piece.type = ModelProto.SentencePiece.UNUSED
    if "self_test_data" in proto.DESCRIPTOR.fields_by_name:
        proto.ClearField("self_test_data")
    processor.load_from_serialized_proto(proto.SerializeToString())
    return tokenizer


def bounded_generation(tokenizer, model, torch, texts, prefix, max_input, beams, backend):
    """Keep the original sentence when input or generation reaches its token limit. / Giữ câu gốc khi đầu vào hoặc phần sinh chạm giới hạn token."""
    results = list(texts)
    valid, skipped_input, skipped_output = [], 0, 0
    # Inspect true lengths before padding; never silently truncate source sentences. / Kiểm tra độ dài thật trước khi đệm; không âm thầm cắt câu nguồn.
    for i, text in enumerate(texts):
        ids = tokenizer.encode(prefix + text, add_special_tokens=True, truncation=False)
        if len(ids) > max_input:
            skipped_input += 1
        else:
            valid.append(i)
    if not valid:
        return results, {"input_limit": skipped_input, "output_limit": 0}
    inputs = tokenizer([prefix + texts[i] for i in valid], padding=True,
                       truncation=False, return_tensors="pt")
    estimated_output = int(inputs["input_ids"].shape[1] * 1.3) + 10
    max_tokens = min(1023, estimated_output) if backend in {"vit5", "bartpho"} else 192
    with torch.inference_mode():
        outputs = model.generate(**inputs, num_beams=beams, max_new_tokens=max_tokens)
    decoded = tokenizer.batch_decode(outputs, skip_special_tokens=True)
    sequences = outputs.tolist() if hasattr(outputs, "tolist") else list(outputs)
    if len(decoded) != len(valid) or len(sequences) != len(valid):
        raise RuntimeError("Model returned an unexpected number of sequences.")
    pad = getattr(tokenizer, "pad_token_id", None)
    config = getattr(model, "generation_config", None)
    eos = getattr(config, "eos_token_id", None)
    if eos is None:
        eos = getattr(tokenizer, "eos_token_id", None)
    eos_ids = {eos} if isinstance(eos, int) else set(eos or ())
    for i, sequence, corrected in zip(valid, sequences, decoded, strict=True):
        # Seq2Seq generates one decoder start token plus new tokens. Ignore right padding. / Seq2Seq có một token khởi đầu decoder rồi token mới; bỏ đệm bên phải.
        generated = list(sequence[1:])
        if pad is not None and pad not in eos_ids:
            while generated and generated[-1] == pad:
                generated.pop()
        # A forced EOS at the cap is not proof that the sentence was completed. / EOS bị ép ở giới hạn không chứng minh câu đã hoàn chỉnh.
        if (len(generated) >= max_tokens or not generated or not corrected.strip()
                or (eos_ids and not any(token in eos_ids for token in generated))):
            skipped_output += 1
            continue
        results[i] = corrected
    return results, {"input_limit": skipped_input, "output_limit": skipped_output}


def corrected(path, lines):
    """Reuse V5 token-limit checks; never accept a truncated correction. / Dùng lại kiểm tra token V5; không nhận bản sửa bị cắt."""
    import torch
    from model_services.model_loaders import protonx
    tokenizer, model = protonx(path)
    result=[]
    for start in range(0,len(lines),8):
        texts, limits=bounded_generation(tokenizer,model,torch,lines[start:start+8],
                                          'sửa câu: ',256,4,'protonx')
        result.extend(texts)
        if any(limits.values()):
            from ingestion_services.flow_metrics import report
            report('ProtonX token limits',limits)
    return result


def load(backend, path):
    import torch
    from transformers import AutoTokenizer

    threads = min(os.cpu_count() or 1, 4)
    torch.set_num_threads(threads)
    max_input = 256
    if backend == "bartpho":
        from transformers import MBartForConditionalGeneration

        tokenizer = load_bartpho_tokenizer(path)
        model = MBartForConditionalGeneration.from_pretrained(
            path, local_files_only=True, use_safetensors=True,
        ).eval()
        prefix, beams, max_input = "", 1, 1024
    elif backend == "nom":
        from onnxruntime import SessionOptions
        from optimum.onnxruntime import ORTModelForSeq2SeqLM

        options = SessionOptions()
        options.intra_op_num_threads = threads
        # Let idle encoder/decoder threads sleep. / Cho luồng encoder/decoder rảnh chuyển sang chờ.
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        tokenizer = AutoTokenizer.from_pretrained(path, local_files_only=True)
        model = ORTModelForSeq2SeqLM.from_pretrained(
            path, local_files_only=True, provider="CPUExecutionProvider", session_options=options,
            use_merged=False,
        )
        prefix, beams = "", 1
    else:
        from transformers import AutoModelForSeq2SeqLM

        tokenizer = AutoTokenizer.from_pretrained(path, local_files_only=True)
        model = AutoModelForSeq2SeqLM.from_pretrained(path, local_files_only=True, use_safetensors=True).eval()
        prefix, beams = ("" if backend == "vit5" else "sửa câu: "), 4
        if backend == "vit5":
            max_input = 512

    def correct(texts):
        return bounded_generation(tokenizer, model, torch, texts, prefix, max_input, beams, backend)

    return correct


def main():
    current = correct = None
    for line in sys.stdin:
        try:
            backend, path, texts = json.loads(line)
            with redirect_stdout(sys.stderr):
                if (backend, path) != current:
                    current = correct = None
                    gc.collect()
                    correct = load(backend, path)
                    current = backend, path
                corrected, limits = correct(texts)
                reply = {"texts": corrected, "limits": limits}
        except Exception as exc:
            reply = {"error": f"{type(exc).__name__}: {exc}"}
        print(json.dumps(reply, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
