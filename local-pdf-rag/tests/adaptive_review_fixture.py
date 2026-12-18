"""Serve the actual review UI with disposable data / Chạy UI thật bằng dữ liệu kiểm thử riêng."""
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
import json
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from Luong1_Nap_Tai_Lieu.source_layout.review_focus import text_focus

text='BỘ QUỐC PHÒNG. Nội dung đã đúng.'
other='BỘ QUÓC PHÒNG. Nội dung đả đúng.'
words=text.split()
member=dict(text=text,word_boxes=[dict(text=w,box=[.02+i*.10,.2,.10+i*.10,.25]) for i,w in enumerate(words)])
options=[dict(text=text,score=.92,engine='native'),dict(text=other,score=.90,engine='ocr')]
cards=[dict(page=1,index=0,signature='text',box=[0,.1,1,.3],options=options,
            focus=text_focus({},[member],options)),
       dict(page=2,index=0,signature='table',box=[0,.1,1,.4],options=[],
            focus=dict(cell_keys=[[1,1]]),cells=[dict(row=0,column=0,text='Ô đã đúng',box=[0,.1,.4,.2]),
              dict(row=1,column=1,text='Nội dung dài cần đối chiếu; '*12+'Kết thúc.',box=[.4,.2,1,.4])])]
html='''<!doctype html><html lang="vi"><meta charset="utf-8"><title>Adaptive review test</title>
<link rel="stylesheet" href="/web/ui.css"><link rel="stylesheet" href="/web/ui-review.css">
<body><input id="devmode" type="checkbox"><dialog id="sourceReview"><button id="closeSourceReview">Đóng</button><div id="sourceReviewRows"></div></dialog>
<p id="results">Chưa lưu</p><script>
window.$=id=>document.getElementById(id);
window.element=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
window.docs=async()=>{};window.requests=[];
window.api=async(url,opts)=>{const r=JSON.parse(opts.body);if(r.action==='cards')return {cards:CARDS};requests.push(r);$('results').textContent='Đã lưu '+requests.length+' vùng: '+JSON.stringify(requests);return {saved:true,resumed:true}};
</script><script src="/web/ui-review.js"></script><script>openSourceReview({id:'doc-1'});</script></body></html>'''.replace('CARDS',json.dumps(cards,ensure_ascii=False))


class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*a,**kw): super().__init__(*a,directory=str(ROOT),**kw)
    def do_GET(self):
        if self.path=='/':
            data=html.encode();self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.end_headers();self.wfile.write(data)
        elif self.path.startswith('/api/preview/'):
            data=b'<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="800"><rect width="1000" height="800" fill="white"/><text x="20" y="190" font-size="40">BO QUOC PHONG</text></svg>'
            self.send_response(200);self.send_header('Content-Type','image/svg+xml');self.end_headers();self.wfile.write(data)
        else: super().do_GET()


if __name__=='__main__':
    if len(sys.argv)==3 and sys.argv[1]=='--export':
        # File mode also works with isolated loopback / Mở bằng tệp khi loopback bị cách ly.
        from urllib.parse import quote
        svg='<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="800"><rect width="1000" height="800" fill="white"/><text x="20" y="190" font-size="40">BO QUOC PHONG</text></svg>'
        url='data:image/svg+xml,'+quote(svg)
        shim='<script>const Native=window.Image;window.Image=function(){const i=new Native();Object.defineProperty(i,"src",{get(){return '+json.dumps(url)+'},set(v){Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,"src").set.call(this,'+json.dumps(url)+')}});return i};</script>'
        target=Path(sys.argv[2])
        target.write_text(html.replace('/web/',ROOT.joinpath('web').as_uri()+'/').replace('<body>','<body>'+shim),encoding='utf-8')
        print(target.resolve())
        raise SystemExit(0)
    with ThreadingHTTPServer(('127.0.0.1',0),Handler) as server:
        print(f'http://127.0.0.1:{server.server_port}',flush=True)
        try: server.serve_forever()
        except KeyboardInterrupt: pass
