"""Optional real Chromium smoke test; no live HTTP server or model required. / Smoke test Chromium thật tùy chọn, không cần HTTP server hay model đang chạy."""
from pathlib import Path
import os
import shutil
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]


def main():
    browser_exe=os.getenv('RAG_TEST_CHROMIUM') or shutil.which('chromium') or shutil.which('chrome')
    with sync_playwright() as playwright:
        browser=playwright.chromium.launch(executable_path=browser_exe,headless=True,args=['--no-sandbox'])
        page=browser.new_page()
        errors=[]
        page.on('pageerror',lambda exc:errors.append(str(exc)))
        page.set_content('''<input type="checkbox" id="devmode"><dialog id="sourceReview"><header><button type="button" id="closeSourceReview">Đóng</button></header><div id="sourceReviewRows"></div></dialog>''')
        page.evaluate('''() => {
          window.$=id=>document.getElementById(id);
          window.element=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
          window.requests=[];window.refreshes=0;window.docs=async()=>{refreshes++};
          window.api=async (url,opts)=>{const r=JSON.parse(opts.body);requests.push(r.action);
            if(r.action==='cards')return {cards:[{page:1,index:0,signature:'a',box:[.1,.1,.9,.2],severity:'S2',focus:{options:[['Correct'],['Alternative.']],parts:[{editable:'Correct'},{fixed:' source.'}],localized:true,boxes:[[.1,.1,.2,.2]]},options:[{text:'Correct source.',score:.99,engine:'primary'},{text:'Alternative.',score:.80,engine:'layout'}]},{page:2,index:0,signature:'b',box:[.1,.1,.9,.2],severity:'S2',options:[{text:'Second source.',score:.95,engine:'primary'}],choice:{text:'Second source.',auto_score:.99}}]};
            if(r.action==='choose')return {saved:true};
            if(r.action==='finish')return {id:'doc-2'};
            throw Error('unexpected request')};
        }''')
        page.add_script_tag(path=str(ROOT/'web/ui-review.js'))
        page.evaluate("openSourceReview({id:'doc-1'})")
        page.locator('.review-choice').filter(has=page.locator('.review-snippet',has_text='Correct')).click()
        assert page.locator('#sourceReview').evaluate('(e)=>e.open'), 'choosing must not close dialog'
        page.get_by_role('button',name='Hoàn tất và tạo một phiên bản').click()
        page.get_by_text('Đã xác minh và tạo phiên bản doc-2').wait_for()
        assert page.evaluate('requests')==['cards','choose','finish']
        page.locator('#closeSourceReview').click()
        assert not page.locator('#sourceReview').evaluate('(e)=>e.open'), 'header close after finish'
        # Open a new session and close from the success card rather than the header. / Mở phiên mới và đóng từ thẻ thành công thay vì nút đầu trang.
        page.evaluate("openSourceReview({id:'doc-3'})")
        page.locator('.review-choice').filter(has=page.locator('.review-snippet',has_text='Correct')).click()
        page.get_by_role('button',name='Hoàn tất và tạo một phiên bản').click()
        page.locator('#sourceReviewRows').get_by_role('button',name='Đóng').click()
        assert not page.locator('#sourceReview').evaluate('(e)=>e.open')
        # No model or source data is fetched by the fixture. Validate main-stage grouping. / Fixture không lấy model hay nguồn thật; kiểm tra nhóm công đoạn chính.
        page.add_script_tag(path=str(ROOT/'web/ui-timeline.js'))
        groups=page.evaluate('''() => timelineGroups({'Phân tích trang':[{started_at:0,seconds:10,status:'done'},{started_at:5,seconds:10,status:'done'}],'OCR · PaddleOCR-VL':[{started_at:2,seconds:6,status:'done'}],'Tạo embedding':[{started_at:8,seconds:12,status:'done'}],'Embedding microbatch':[{started_at:9,seconds:5,status:'done'}]},30)''')
        assert len(groups)==2
        assert groups[0]['seconds']==15 and groups[1]['seconds']==12
        assert not errors,errors
        browser.close()
        print('BROWSER_SMOKE_V3: PASS — select stays open; finish; header and card close; main-stage union; no JS exceptions.')


if __name__=='__main__': main()
