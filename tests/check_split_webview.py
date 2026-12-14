"""Test WebView2 against both real CLIs with an isolated temporary store. / Kiểm tra tương tác WebView2 với hai CLI thật và kho tạm độc lập."""
import base64
import socket
import urllib.request
import websocket
from contextlib import closing
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import traceback

import pymupdf
import webview

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
import app


def main():
    results=[]
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        debug_port=sock.getsockname()[1]
    os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"]=f"--remote-debugging-port={debug_port}"
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        folder=Path(tmp)
        cfg=json.loads((ROOT/"Luong1_Nap_Tai_Lieu/config.json").read_text())
        cfg.update(data=str(folder/"data"),models=str(ROOT.parent/"models"),
                   tesseract=str(ROOT.parent/"tools/tesseract/tesseract.exe"))
        app.config=folder/"config.json"
        app.config.write_text(json.dumps(cfg))
        app.cfg=cfg
        app.data_root=Path(cfg["data"])
        os.environ["RAG_FLOW_HISTORY"]=str(folder/"history.db")
        with closing(app.connect(app.data_root)):
            pass
        proc=app.start_ollama(Path(cfg["models"]))
        server=app.ThreadingHTTPServer(("127.0.0.1",0),app.Handler)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        threading.Thread(target=app.gpu_sampler,daemon=True).start()
        url=f"http://127.0.0.1:{server.server_port}/"
        win=webview.create_window("Kiểm thử Folio",url,width=1280,height=840,x=-1600,y=20,focus=False)
        def test():
            js=win.evaluate_js
            def wait(condition,seconds=25):
                end=time.monotonic()+seconds
                while time.monotonic()<end:
                    if js(condition):return
                    time.sleep(.2)
                raise AssertionError(condition+" | "+str(js("document.body.innerText.slice(-2000)")))
            def check(name,cond):
                wait(cond)
                results.append("PASS | "+name);print(results[-1],flush=True)
            try:
                wait("document.querySelector('#check')!==null")
                check("Header xanh quân đội và logo branding tải thành công", "document.querySelector('.brandmark').naturalWidth>0 && document.querySelector('.brandmark').getAttribute('src')==='/branding/logo-local.svg' && getComputedStyle(document.querySelector('.top')).backgroundColor==='rgb(48, 62, 42)'")
                check("1280×840 · hai cột ngang nhau","Math.abs(document.querySelector('.ingest').clientWidth-document.querySelector('.chat').clientWidth)<2 && document.querySelector('.chat').offsetLeft>document.querySelector('.ingest').offsetLeft")
                check("Kho trống · tải bị khóa","document.querySelector('#upload').disabled")
                check("Kho trống · thông báo hàng chờ","document.querySelector('#queue').innerText.includes('Chưa có')")
                check("Tên ứng dụng và tên trường", "document.title==='Trợ lý văn thư' && document.querySelector('.brand').innerText.includes('TRƯỜNG QUÂN SỰ QUÂN KHU 7')")
                check("Tắt Dev mode · ẩn số đo, model và số luồng", "Array.from(document.querySelectorAll('[data-dev]')).every(node=>node.hidden)")
                js("document.querySelector('#toggleIntake').click()")
                check("Thu gọn khung nạp sang trái", "document.querySelector('#intake').hidden && document.querySelector('#toggleIntake').getAttribute('aria-expanded')==='false'")
                js("document.querySelector('#toggleIntake').click();document.querySelector('#devmode').click()")
                check("Bật Dev mode · hiện công cụ kỹ thuật", "Array.from(document.querySelectorAll('[data-dev]')).every(node=>!node.hidden)")
                check("Footer kiểm tra toàn bộ model","document.querySelectorAll('.chip').length>=13")
                js("document.querySelector('#check').click()")
                check("Kiểm tra lại · hiện số model sẵn sàng","document.querySelector('#summary').innerText.includes('sẵn sàng')")
                check("Model khả dụng có dấu tích","document.querySelector('.chip.ok')?.textContent.startsWith('✓')")
                js("document.querySelector('[data-panel=docs]').click()")
                check("Hai popup · chữ 100%, nền xanh hồng 75%","Array.from(document.querySelectorAll('.popup')).every(p=>getComputedStyle(p).opacity==='1' && getComputedStyle(p).backgroundImage.includes('rgba(187, 223, 252, 0.75)') && getComputedStyle(p).backgroundImage.includes('rgba(251, 220, 237, 0.75)') && getComputedStyle(p.querySelector('th')).opacity==='1') && !document.querySelector('.popup').hidden")
                check("Bảng nạp cho phép kéo hai chiều","getComputedStyle(document.querySelector('.popup')).resize==='both'")
                opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
                with opener.open(f"http://127.0.0.1:{debug_port}/json/list") as response:
                    target=next(t for t in json.load(response) if t["url"].startswith(url))
                with closing(websocket.create_connection(target["webSocketDebuggerUrl"],suppress_origin=True,timeout=5)) as ws:
                    def mouse(kind,x,y,held):
                        ws.send(json.dumps(dict(id=1,method="Input.dispatchMouseEvent",params=dict(type=kind,x=x,y=y,button="left",buttons=int(held),clickCount=1))))
                        while json.loads(ws.recv()).get("id")!=1:pass
                    def drag(x,y,dx,dy):
                        mouse("mousePressed",x,y,True);mouse("mouseMoved",x+dx,y+dy,True);mouse("mouseReleased",x+dx,y+dy,False)
                    x,y,w,h=js("(()=>{const r=document.querySelector('.popup').getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()")
                    drag(x+70,y+15,46,28)
                    check("Kéo thanh tiêu đề · bảng đổi vị trí",f"document.querySelector('.popup').getBoundingClientRect().left>{x+35}")
                    x,y,w,h=js("(()=>{const r=document.querySelector('.popup').getBoundingClientRect();return [r.x,r.y,r.width,r.height]})()")
                    drag(x+w-4,y+h-4,38,27)
                    check("Kéo góc · bảng đổi kích thước",f"document.querySelector('.popup').offsetWidth>{w+20}")
                js("document.querySelector('[data-panel=chat]').click()")
                check("Hai bảng mở độc lập","document.querySelectorAll('.popup:not([hidden])').length===2")
                js("document.querySelector('.drag button').click()")
                check("Ẩn bảng nạp, giữ bảng chat","document.querySelectorAll('.popup:not([hidden])').length===1")
                js("document.querySelector('#suggest').click()")
                check("Câu hỏi gợi ý điền đúng ô","document.querySelector('#question').value.includes('bao nhiêu')")
                with pymupdf.open() as pdf:
                    page=pdf.new_page()
                    page.insert_text((30,60),"Folio document reference 123 with searchable text.")
                    payload=base64.b64encode(pdf.tobytes()).decode()
                def upload_folder():
                    js("(()=>{const dt=new DataTransfer();const bytes=Uint8Array.from(atob("+json.dumps(payload)+"),c=>c.charCodeAt(0));for(const [name,path] of [['folio-one.pdf','Tài liệu/folio-one.pdf'],['folio-two.pdf','Tài liệu/Phụ lục/folio-two.pdf'],['notes.txt','Tài liệu/notes.txt']]){const f=new File([bytes],name);Object.defineProperty(f,'webkitRelativePath',{value:path});dt.items.add(f)}const el=document.querySelector('#folder');el.files=dt.files;el.dispatchEvent(new Event('change'));})()")
                    check("Chọn thư mục · nhận PDF trong thư mục con và bỏ qua TXT", "document.querySelector('#folder').webkitdirectory && document.querySelector('#filetitle').innerText.includes('2 tài liệu') && document.querySelector('#uploadstatus').innerText.includes('bỏ qua 1 tệp')")
                    js("document.querySelector('#upload').click()")
                check("Dev mode được bật", "document.querySelector('#devmode').checked")
                upload_folder()
                check("Tệp thứ nhất xuất hiện trên hàng chờ","document.querySelector('#queue').innerText.includes('folio-one.pdf')")
                check("Cho chọn tệp mới sau khi tiếp nhận","!document.querySelector('#pick').disabled")
                check("Thông báo nạp mô tả tiến độ, không dùng xưng hô", "/^(Đã tiếp nhận|Đang tiếp nhận)/.test(document.querySelector('#uploadstatus').innerText)")
                check("Tệp thứ hai được xếp hàng","document.querySelector('#queue').innerText.includes('folio-two.pdf')")
                js("document.querySelector('#ask').requestSubmit()")
                check("Chat trả lời khi hàng chờ đang chạy","document.querySelector('.bubble:not(.user)')?.innerText.includes('tài liệu trong phạm vi lọc')")
                check("Số đo thực hiển thị ba chữ số","/\\d+\\.\\d{3}/.test(document.querySelectorAll('.popup')[1].innerText)")
                js("document.querySelector('#queue .job').click()")
                check("Chọn tài liệu mở số đo tiếp nhận","document.querySelector('.popup').innerText.includes('Tiếp nhận và xếp hàng')")
                wait("Array.from(document.querySelectorAll('#queue .job')).length===2 && Array.from(document.querySelectorAll('#queue .job')).every(b=>b.innerText.includes('Đã lập chỉ mục'))",240)
                check("Dev mode · tự mở cửa sổ đọc và hiển thị nội dung theo trang", "document.querySelector('#reads').open && document.querySelector('#readPages').innerText.includes('PyMuPDF') && document.querySelector('#readPages').innerText.includes('Folio document reference 123')")
                check("Cửa sổ đọc dùng gradient 75% và có thể đổi kích thước", "getComputedStyle(document.querySelector('#reads')).resize==='both' && getComputedStyle(document.querySelector('#reads')).backgroundImage.includes('rgba(251, 220, 237, 0.75)')")
                js("document.querySelector('#closeReads').click()")
                check("Dev mode · mở tài liệu hoàn tất tiếp theo", "document.querySelector('#reads').open && document.querySelector('#reads-title').innerText.includes('folio-two.pdf')")
                js("document.querySelector('#closeReads').click()")
                check("Hai tệp hoàn thành · progress đầy","Array.from(document.querySelectorAll('progress')).every(p=>p.value===p.max)")
                js("document.querySelector('#question').value='Có bao nhiêu tài liệu?';document.querySelector('#ask').requestSubmit()")
                check("Kho trả đúng tổng số 2 tài liệu","document.querySelector('#messages').innerText.includes('Thưa đồng chí, có 2 tài liệu trong phạm vi lọc') && !document.querySelector('.send').disabled")
                check("Bảng đo có kết quả checkpoint thực","document.querySelector('.popup').innerText.includes('Ghi checkpoint trang')")
                js("document.querySelector('#question').value='Tóm tắt folio-one.pdf, nêu rõ mã tham chiếu';document.querySelector('#ask').requestSubmit()")
                js("window.scrollFixture=document.createElement('div');scrollFixture.style.flex='0 0 1500px';document.querySelector('#messages').prepend(scrollFixture);document.querySelector('#messages').scrollTop=125")
                check("Thanh cuộn dùng được khi câu trả lời đang xử lý", "document.querySelector('.send').disabled && Math.abs(document.querySelector('#messages').scrollTop-125)<1")
                wait("document.querySelectorAll('.bubble.user').length===3 && !document.querySelector('.send').disabled",420)
                check("Truy xuất thật · hoàn tất qua model sinh","document.querySelector('#chatstatus').innerText==='Đã hoàn tất câu trả lời.' && document.querySelectorAll('.popup')[1].innerText.includes('Sinh câu trả lời')")
                check("Luồng trả lời giữ vị trí cuộn người dùng", "Math.abs(document.querySelector('#messages').scrollTop-125)<1")
                js("scrollFixture.remove()")
                check("Tóm tắt chỉ dẫn tệp được yêu cầu", "Array.from(document.querySelectorAll('.answer-sources')).at(-1)?.innerText.includes('folio-one.pdf') && !Array.from(document.querySelectorAll('.answer-sources')).at(-1)?.innerText.includes('folio-two.pdf')")
                check("Nội dung trả lời · đúng mã và nguồn trang", "(()=>{const t=Array.from(document.querySelectorAll('.bubble:not(.user)')).at(-1).innerText;return t.includes('123') && !t.includes('Trích nguồn:') && !t.includes('Chưa đủ bằng chứng') && t.includes('[1]') && t.includes('Tài liệu đã dùng') && t.includes('trang 1') && t.includes('folio-')})()")
                check("Hai popup · hàng Tổng cuối bảng, số lượt và lỗi bằng tổng chi tiết", """Array.from(document.querySelectorAll('.popup table')).every(t=>{
                  const total=t.tFoot.rows[0], rows=Array.from(t.tBodies[0].rows);
                  return total?.cells[0].innerText==='Tổng' && t.lastElementChild===t.tFoot &&
                    [1,7].every(i=>Number(total.cells[i].innerText)===rows.reduce((s,r)=>s+Number(r.cells[i].innerText),0)) &&
                    Number(total.cells[2].innerText)>0 && Number(total.cells[4].innerText)>0;
                })""")
                js("document.querySelector('.answer-citation').click()")
                check("Trích dẫn trong ý chuyển đến đúng nguồn", "document.activeElement.matches('.answer-sources li') && document.activeElement.value===1")
                check("Dev mode · báo cáo Ollama có TTFT, token và tốc độ", "document.querySelectorAll('.popup')[1].innerText.includes('Chờ token đầu') && document.querySelectorAll('.popup')[1].innerText.includes('Token/giây')")
                js("""(()=>{
                  const click=HTMLAnchorElement.prototype.click;
                  HTMLAnchorElement.prototype.click=function(){window.savedReport=this.download};
                  Array.from(document.querySelectorAll('button')).find(b=>!b.hidden && b.textContent==='Lưu thông số JSON').click();
                  HTMLAnchorElement.prototype.click=click;
                })()""")
                check("Dev mode · nút lưu tạo báo cáo JSON", "window.savedReport?.endsWith('.json')")
                js("window.sample=document.createElement('div');document.querySelector('#messages').append(sample);renderAnswer(sample,'Thưa đồng chí, nội dung như sau.\\n# Nội dung\\n1. **Ý chính** [1]\\n  - *Ý con* và <u>điểm cần lưu ý</u> [1]\\n\\nTài liệu đã dùng\\n[1] Folio')")
                check("Định dạng đậm, nghiêng và gạch chân", "sample.querySelector('strong').textContent==='Ý chính' && sample.querySelector('em').textContent==='Ý con' && sample.querySelector('u').textContent==='điểm cần lưu ý'")
                check("Danh sách lồng nhau và căn đều hai lề", "sample.querySelector('.answer-prose ol > li > ul > li') && getComputedStyle(sample.querySelector('.answer-prose')).textAlign==='justify' && getComputedStyle(sample.querySelector('.answer-prose ol > li > ul')).listStyleType==='circle'")
                js("renderAnswer(sample,'# I. Tổng quan\\n## 1. Bối cảnh\\nChi tiết.\\n2. Phạm vi\\nII. Kết luận')")
                check("Tiêu đề I, II và mục 1., 2. đúng cấp", "Array.from(sample.querySelectorAll('h3')).map(x=>x.textContent).join('|')==='I. Tổng quan|II. Kết luận' && Array.from(sample.querySelectorAll('h4')).map(x=>x.textContent).join('|')==='1. Bối cảnh|2. Phạm vi'")
                js("sample.remove()")
                js("document.querySelector('#question').value='Có bao nhiêu tài liệu chưa READY?';document.querySelector('#ask').requestSubmit()")
                check("Đếm chưa READY tách biệt với tài liệu READY", "document.querySelector('#messages').innerText.includes('Thưa đồng chí, có 0 tài liệu chưa READY') && !document.querySelector('.send').disabled")
                check("Trạng thái hoàn tất riêng với câu trả lời", "document.querySelector('#chatstatus').innerText==='Đã hoàn tất câu trả lời.'")
                js("document.querySelector('.source-open').click()")
                check("Mở đúng nguồn PDF và tự thu gọn khung nạp", "document.querySelector('#intake').hidden && document.querySelector('.pdf-sheet[data-page=\"1\"] img')?.naturalWidth>0 && document.querySelector('#pdfTitle').innerText==='folio-one.pdf' && document.querySelector('#pdfPage').value==='1'")
                js("document.querySelector('#pdfPlus').click()")
                check("Zoom PDF bằng nút cộng", "document.querySelector('#pdfZoom').value==='125%'")
                js("document.querySelector('#pdfViewport').dispatchEvent(new WheelEvent('wheel',{ctrlKey:true,deltaY:120,cancelable:true}))")
                check("Zoom PDF bằng Ctrl và cuộn", "document.querySelector('#pdfZoom').value==='100%'")
                js("document.querySelector('#pdfExpand').click()")
                check("Mở rộng trình xem PDF", "document.querySelector('#pdfPreview').classList.contains('expanded')")
                js("document.querySelector('#pdfClose').click();document.querySelector('#onlyDuplicates').click()")
                check("Lọc trùng theo hàm băm nội dung trong SQLite", "document.querySelectorAll('#queue .job').length===2 && document.querySelector('#onlyDuplicates').checked")
                js("window.confirm=()=>true;Array.from(document.querySelectorAll('.document-remove')).find(b=>b.getAttribute('aria-label').includes('folio-two.pdf')).click()")
                check("Xóa tài liệu cập nhật bộ lọc trùng", "document.querySelector('#queue').innerText.includes('Không có tài liệu trùng nội dung') && document.querySelector('#uploadstatus').innerText.includes('Đã xóa')")
                js("document.querySelector('#onlyDuplicates').click();document.querySelector('#devmode').click();document.querySelector('#question').value='Có bao nhiêu tài liệu?';document.querySelector('#ask').requestSubmit()")
                check("Tài liệu đã xóa không còn được đếm", "Array.from(document.querySelectorAll('.bubble:not(.user)')).at(-1).innerText.includes('có 1 tài liệu') && !document.querySelector('.send').disabled")
                check("Tắt Dev mode · các popup kỹ thuật đóng", "!document.querySelector('.popup:not([hidden])') && document.querySelector('footer').hidden")
                win.resize(800,650)
                check("800×650 · không tràn ngang","document.documentElement.scrollWidth<=window.innerWidth")
            except Exception:
                results.append("FAIL | "+traceback.format_exc());print(results[-1],flush=True)
            finally:
                win.destroy()
        try:
            webview.start(test,gui="edgechromium",private_mode=True,storage_path=str(folder/"browser"))
        finally:
            server.shutdown();server.server_close();app.stop.set()
            app.writers.shutdown();app.readers.shutdown()
            if proc and proc.poll() is None:
                proc.terminate();proc.wait()
        (ROOT/"dianostics/kiem_tra_webview_hai_luong.txt").write_text("\n".join(results),encoding="utf8")
        return int(not results or any(r.startswith("FAIL") for r in results))


if __name__=="__main__":
    raise SystemExit(main())

