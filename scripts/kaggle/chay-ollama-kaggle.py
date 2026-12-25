# Chạy Ollama trên Kaggle hoặc Google Colab, mở đường hầm cho máy dev. Dán từng khối "# --- CELL" vào một ô, chạy lần lượt 1 -> 2 -> 3.
# Kaggle: Accelerator = GPU T4 x2, Internet = On.   Colab: Runtime > Change runtime type > T4 GPU.
# Tự nhận số GPU: mỗi GPU một Ollama riêng và một địa chỉ riêng (Kaggle 2 địa chỉ, Colab 1).
# Chỉ dùng với tài liệu thử KHÔNG nội bộ/mật: câu hỏi và các câu nguồn đi qua máy Kaggle/Google, và địa chỉ này ai biết cũng gọi được.

# --- CELL 1: cài Ollama + cloudflared (khoảng 2 phút)
import subprocess, os, re, time, urllib.request
def sh(c):
    r = subprocess.run(c, shell=True, capture_output=True, text=True); print((r.stdout + r.stderr)[-800:]); return r.returncode
sh("apt-get update -qq && apt-get install -y -qq zstd pciutils lshw")
sh("curl -fsSL https://ollama.com/install.sh | sh")
sh("curl -fsSL -o /usr/local/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 && chmod +x /usr/local/bin/cloudflared")
GPUS = subprocess.run("nvidia-smi --query-gpu=index --format=csv,noheader", shell=True, capture_output=True, text=True).stdout.split()
print("Số GPU:", len(GPUS), "" if GPUS else "=> CHƯA BẬT GPU, đổi trong cài đặt notebook rồi chạy lại")

# --- CELL 2: chạy Ollama, tải model (khoảng 5 phút). Chạy lại ô này được: tự tắt bản cũ
MODELS = ["bge-m3", "qwen2.5:14b"]
sh("pkill cloudflared; pkill ollama; sleep 2")
for g in GPUS:
    port = 11434 + int(g)
    env = dict(os.environ, OLLAMA_HOST=f"0.0.0.0:{port}", CUDA_VISIBLE_DEVICES=g, OLLAMA_KEEP_ALIVE="24h", OLLAMA_NUM_PARALLEL="2",
               OLLAMA_MAX_LOADED_MODELS="2", OLLAMA_FLASH_ATTENTION="1")
    subprocess.Popen(["ollama", "serve"], env=env, stdout=open(f"/tmp/ollama{g}.log", "w"), stderr=subprocess.STDOUT)
time.sleep(8)
for m in MODELS: sh(f"OLLAMA_HOST=127.0.0.1:11434 ollama pull {m} 2>&1 | tail -1")
sh("OLLAMA_HOST=127.0.0.1:11434 ollama list")

# --- CELL 3: mở đường hầm, in địa chỉ rồi theo dõi. ĐỂ Ô NÀY CHẠY, đừng bấm dừng
def tunnel(g):
    log = f"/tmp/cf{g}.log"                       # ghi ra tệp: để trong PIPE không ai đọc thì cloudflared treo khi bộ đệm đầy
    p = subprocess.Popen(["cloudflared", "tunnel", "--url", f"http://127.0.0.1:{11434 + int(g)}", "--no-autoupdate"],
                         stdout=open(log, "w"), stderr=subprocess.STDOUT)
    for _ in range(60):
        m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", open(log).read())
        if m: return p, m.group(0)
        time.sleep(1)
    return p, None
sh("pkill cloudflared; sleep 1")
T = {g: tunnel(g) for g in GPUS}
for g, (p, url) in T.items(): print(f"ĐỊA CHỈ GPU {g} = {url or 'KHÔNG MỞ ĐƯỢC, xem /tmp/cf' + g + '.log'}", flush=True)
while True:
    time.sleep(300); out = []
    for g, (p, url) in list(T.items()):
        if p.poll() is not None:                  # đường hầm chết: mở lại, địa chỉ sẽ khác
            T[g] = tunnel(g); print(f"!!! ĐỊA CHỈ MỚI GPU {g} = {T[g][1]}", flush=True)
        try: urllib.request.urlopen(f"http://127.0.0.1:{11434 + int(g)}/api/tags", timeout=20); ok = "sống"
        except Exception as e: ok = f"LỖI {e}"
        out.append(f"GPU {g}: Ollama {ok}")
    print(time.strftime("%H:%M"), " | ".join(out), flush=True)
