# Chạy Ollama trên Kaggle, mở đường hầm cho máy dev. Dán từng khối "# --- CELL" vào một ô, chạy lần lượt 1 -> 2 -> 3.
# Kaggle: Accelerator = GPU T4 x2, Internet = On.
# qwen4:35b-a3b cần khoảng 22,5GB VRAM ở num_ctx 8192: MỘT Ollama trải trên cả 2 GPU, một địa chỉ.
# Máy một GPU 16GB (Colab T4) không đủ: model tràn sang CPU và rất chậm, khi đó đổi MODEL sang cỡ nhỏ hơn.
# Chỉ dùng với tài liệu thử KHÔNG nội bộ/mật: câu hỏi và các câu nguồn đi qua máy Kaggle/Google, và địa chỉ này ai biết cũng gọi được.

# --- CELL 1: cài Ollama + cloudflared (khoảng 2 phút)
import subprocess, os, re, time, json, urllib.request
def sh(c):
    r = subprocess.run(c, shell=True, capture_output=True, text=True); print((r.stdout + r.stderr)[-800:]); return r.returncode
sh("apt-get update -qq && apt-get install -y -qq zstd pciutils lshw")
sh("curl -fsSL https://ollama.com/install.sh | sh")
sh("curl -fsSL -o /usr/local/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 && chmod +x /usr/local/bin/cloudflared")
GPUS = subprocess.run("nvidia-smi --query-gpu=index --format=csv,noheader", shell=True, capture_output=True, text=True).stdout.split()
print("Số GPU:", len(GPUS), "" if GPUS else "=> CHƯA BẬT GPU, đổi trong cài đặt notebook rồi chạy lại")

# --- CELL 2: chạy Ollama, tải và NẠP SẴN model (khoảng 5-10 phút). Chạy lại ô này được: tự tắt bản cũ
MODEL = "qwen4:35b-a3b"
NUM_CTX = 8192          # phải bằng num_ctx ở máy dev (doi-sang-kaggle.js): khác nhau thì Ollama nạp lại cả model
sh("pkill cloudflared; pkill ollama; sleep 2")
env = dict(os.environ, OLLAMA_HOST="0.0.0.0:11434", OLLAMA_SCHED_SPREAD="1", OLLAMA_KEEP_ALIVE="24h",
           OLLAMA_NUM_PARALLEL="1", OLLAMA_MAX_LOADED_MODELS="2", OLLAMA_FLASH_ATTENTION="1")
subprocess.Popen(["ollama", "serve"], env=env, stdout=open("/tmp/ollama.log", "w"), stderr=subprocess.STDOUT)
time.sleep(8)
for m in ["bge-m3", MODEL]: sh(f"OLLAMA_HOST=127.0.0.1:11434 ollama pull {m} 2>&1 | tail -1")

def goi(route, body):     # gọi ngay trên máy Kaggle: không bị đường hầm cắt ở 100 giây
    req = urllib.request.Request(f"http://127.0.0.1:11434{route}", json.dumps(body).encode(), {"Content-Type": "application/json"})
    return urllib.request.urlopen(req, timeout=900).read()
t = time.time()
goi("/api/chat", {"model": MODEL, "messages": [{"role": "user", "content": "1+1?"}], "stream": False, "think": False,
                  "keep_alive": "24h", "options": {"num_ctx": NUM_CTX, "num_predict": 1}})
goi("/api/embed", {"model": "bge-m3", "input": ["thử"], "keep_alive": "24h", "options": {"num_ctx": 2048}})
print(f"Đã nạp sẵn model sau {time.time() - t:.0f} giây")
sh("OLLAMA_HOST=127.0.0.1:11434 ollama ps")     # cột PROCESSOR phải là 100% GPU

# --- CELL 3: mở đường hầm, in địa chỉ rồi theo dõi. ĐỂ Ô NÀY CHẠY, đừng bấm dừng
def tunnel():
    log = "/tmp/cf.log"                       # ghi ra tệp: để trong PIPE không ai đọc thì cloudflared treo khi bộ đệm đầy
    p = subprocess.Popen(["cloudflared", "tunnel", "--url", "http://127.0.0.1:11434", "--no-autoupdate"],
                         stdout=open(log, "w"), stderr=subprocess.STDOUT)
    for _ in range(60):
        m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", open(log).read())
        if m: return p, m.group(0)
        time.sleep(1)
    return p, None
sh("pkill cloudflared; sleep 1")
p, url = tunnel()
print(f"ĐỊA CHỈ = {url or 'KHÔNG MỞ ĐƯỢC, xem /tmp/cf.log'}", flush=True)
while True:
    time.sleep(300)
    if p.poll() is not None:                  # đường hầm chết: mở lại, địa chỉ sẽ khác
        p, url = tunnel(); print(f"!!! ĐỊA CHỈ MỚI = {url}", flush=True)
    try: urllib.request.urlopen("http://127.0.0.1:11434/api/tags", timeout=20); ok = "sống"
    except Exception as e: ok = f"LỖI {e}"
    print(time.strftime("%H:%M"), "Ollama", ok, flush=True)
