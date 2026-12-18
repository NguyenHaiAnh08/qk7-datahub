"""Chromium checks for word review and text selection / Kiểm thử Chromium giao diện từ lỗi và chọn chữ."""
from pathlib import Path
from io import BytesIO
from base64 import b64encode
import shutil
import os
from PIL import Image
from playwright.sync_api import sync_playwright
from Luong1_Nap_Tai_Lieu.source_layout.review_focus import text_focus

ROOT=Path(__file__).resolve().parents[1]


def main():
    base='Nội dung đã đúng: 12 hồ sơ ngày 25 tháng 6.'
    alt='Nội dung đã đúng: 13 hồ sơ ngày 26 tháng 6.'
    words=base.split()
    members=[{'text':base,'word_boxes':[dict(text=w,box=[.05+i*.075,.2,.11+i*.075,.24]) for i,w in enumerate(words)]}]
    options=[{'text':base,'score':.92,'engine':'native'},{'text':alt,'score':.91,'engine':'ocr'}]
    focus=text_focus({},members,options)
    card=dict(page=1,index=0,signature='sig',box=[.02,.1,.99,.5],focus=focus,options=options)
    data=BytesIO();Image.new('RGB',(1000,800),'white').save(data,format='PNG')
    with sync_playwright() as p:
        executable=os.getenv('RAG_TEST_BROWSER') or shutil.which('chromium') or r'C:\Program Files\Google\Chrome\Application\chrome.exe'
        browser=p.chromium.launch(executable_path=executable,headless=True,args=['--no-sandbox'])
        page=browser.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
        page.set_content('''<input type="checkbox" id="devmode"><dialog id="sourceReview"><button id="closeSourceReview">Đóng</button><div id="sourceReviewRows"></div></dialog><div class="messages"><div class="chat-turn"><div class="bubble"><div class="answer-prose"><p id="answer">Nội dung chatbot có thể chọn và sao chép.</p></div></div></div></div>''')
        # Use in-memory previews to test canvas crops offline. / Dùng ảnh trong RAM để kiểm tra cắt canvas không qua mạng.

        page.evaluate('''url => {const Native=window.Image; window.Image=function(){const image=new Native();Object.defineProperty(image,'src',{get(){return url},set(value){Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src').set.call(this,url)}});return image}}''','data:image/png;base64,'+b64encode(data.getvalue()).decode())
        page.evaluate('''card => {
          window.$=id=>document.getElementById(id);
          window.element=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
          window.requests=[];window.docs=async()=>{};window.card=card;
          window.auto={page:2,index:0,signature:'auto',box:[.1,.1,.9,.2],choice:{text:'Vùng tự chọn',auto_score:1}};
          window.api=async(url,opts)=>{const r=JSON.parse(opts.body);requests.push(r);if(r.action==='cards')return {cards:[card,auto]};if(r.action==='choose')return {saved:true};if(r.action==='finish')return {id:3};throw Error('unexpected request')};
        }''',card)
        page.add_style_tag(path=str(ROOT/'web/ui.css'))
        page.add_style_tag(path=str(ROOT/'web/ui-review.css'))
        page.add_script_tag(path=str(ROOT/'web/ui-review.js'))
        page.evaluate("openSourceReview({id:'doc-1'})")
        page.get_by_text('Vị trí 1/2').wait_for()
        assert page.locator('.review-snippet').all_text_contents()==['đúng: 12 hồ','đúng: 13 hồ']
        assert all(page.locator('.review-snippet').nth(i).is_visible() for i in range(2))
        assert page.get_by_text('Đã ẩn 1 vùng tự động chọn.').is_visible()
        page.wait_for_function('document.querySelector(".review-word canvas")?.width > 0 && document.querySelector(".review-word canvas")?.width !== 300')
        assert page.locator('.review-word canvas').first.evaluate('(c)=>c.width')<260
        assert page.locator('.review-word canvas').first.evaluate('(c)=>c.height')<65
        assert not page.get_by_text(base,exact=True).is_visible()
        page.get_by_role('textbox',name='Từ cần xác minh 1').fill('14')
        page.get_by_role('textbox',name='Từ cần xác minh 1').press('Enter')
        page.get_by_text('Vị trí 2/2').wait_for()
        assert page.locator('.review-snippet').all_text_contents()==['ngày 25 tháng','ngày 26 tháng']
        page.locator('.review-word-choices button').nth(1).click()
        page.get_by_text('Đã lưu tất cả vùng; đang xử lý trong phiên hiện tại.').wait_for()
        assert page.evaluate('requests[1].text')=='Nội dung đã đúng: 14 hồ sơ ngày 26 tháng 6.'
        assert page.evaluate('requests.some(r=>r.action==="finish")') is False
        page.get_by_role('button',name='Đóng').last.click()
        box=page.locator('#answer').bounding_box();page.mouse.move(box['x']+1,box['y']+7);page.mouse.down();page.mouse.move(box['x']+120,box['y']+7,steps=10);page.mouse.up()
        assert page.evaluate('window.getSelection().toString()').strip()
        assert not errors,errors
        browser.close()
        print('BROWSER_SMOKE_V4: PASS — small actual crop, two visible choices, one position at a time, full-text reconstruction, chat drag selection; no JS errors.')


if __name__=='__main__':main()
