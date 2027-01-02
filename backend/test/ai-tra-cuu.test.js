// Dữ liệu trong tệp này đều là giả.
const test=require('node:test'),a=require('node:assert/strict');
const m=require('../src/ai-tra-cuu.js'),c=require('../src/ai-clause.js');
const D=(file_id,document_code,security_level_id=1)=>({file_id,document_code,security_level_id,title:'t'});
const DB=[D('A','901/2025/TT-ABC'),D('B','902/2025/QĐ-ABC'),D('M','903/2025/TT-ABC',3),D('Q','904/2025/QĐ-ABC')];
const nut=(path,segment_no=0,page_no=1)=>({seq:0,path,label:path.split(' > ').pop(),level:/Điều \d+\w?$/.test(path)?'dieu':'khoan',segment_no,page_no});
const CAY={A:['Điều 1','Điều 2','Điều 2 > khoản 1','Điều 2 > khoản 2','Điều 3'].map(p=>nut(p)),B:['Điều 1','Điều 3'].map(p=>nut(p)),Q:[nut('Điều 1'),nut('Điều 1',1),nut('Điều 2',1)],M:[nut('Điều 1')]};
const pool={request(){const i={};const r={input(k,t,v){i[k]=v;return r;},query:async()=>({recordset:CAY[i.f]||[]})};return r;}};
const RE=/\d+\/(?:\d{4}\/)?\p{L}+[\p{L}\d-]*/iu;
const goi=(query,x={})=>m.answerStructured({pool,sql:{VarChar:()=>0},query,history:[],clearance:3,salutation:'BC.',
  findRef:s=>({ref:RE.exec(s)?.[0]||null}),refFromHistory:h=>RE.exec(h.map(y=>y.content).join(' '))?.[0]||null,
  findDocuments:async({ref,clearance,fileId})=>DB.filter(d=>d.security_level_id<=clearance&&(fileId?d.file_id===fileId:d.document_code.toLowerCase()===ref.toLowerCase())),
  articleFromTree:async({fileId,article})=>({text:`${fileId}-${article}`,page:4}),
  answerOne:async(q,f)=>({answer:`\nTrong ${f}: ${q}`,citations:[{file_id:f}]}),...x});
test('đếm Điều', async()=>{
  a.match((await goi('901/2025/TT-ABC có bao nhiêu điều?')).answer,/- 3 Điều/);
  a.match((await goi('902/2025/QĐ-ABC có mấy điều?')).answer,/chưa chắc đủ.*Thiếu Điều: 2/);
  a.match((await goi('có bao nhiêu điều?',{history:[{role:'user',content:'901/2025/TT-ABC là gì'}]})).answer,/3 Điều/);
  a.match((await goi('904/2025/QĐ-ABC có bao nhiêu điều')).answer,/1 Điều\n.*2 Điều/);
  a.match((await goi('Điều 2 của 901/2025/TT-ABC có mấy khoản')).answer,/Điều 2 có 2 khoản/);
  a.equal(await goi('901/2025/TT-ABC có bao nhiêu điều kiện cấp phép?'),null);
});
test('Điều hoặc số hiệu không có', async()=>{
  const r=await goi('Điều 99 của 901/2025/TT-ABC quy định gì?'); a.match(r.answer,/không có Điều 99.*Điều 1 đến Điều 3/);
  a.equal(await goi('Điều 2 của 901/2025/TT-ABC quy định gì?'),null);
  a.equal(await goi('Điều 2 của 902/2025/QĐ-ABC quy định gì?'),null,'cây thiếu Điều thì không được khẳng định');
  a.equal(await goi('901/2025/TT-ABC có theo Điều 45 Luật X không?'),null);
  a.match((await goi('Điều 1 của 999/2025/TT-ABC?')).answer,/Không tìm thấy 999/);
});
test('quyền: cấp cao trả lời y như không có; cấp 3 chưa mở khoá đi đường cũ', async()=>{
  const x=await goi('Điều 1 của 903/2025/TT-ABC?',{clearance:2}), y=await goi('Điều 1 của 999/2025/TT-ABC?',{clearance:2});
  a.equal(x.answer.replace('903','N'),y.answer.replace('999','N'));
  a.equal(await goi('903/2025/TT-ABC có bao nhiêu điều?'),null);
  a.match((await goi('903/2025/TT-ABC có bao nhiêu điều?',{isUnlocked:()=>true})).answer,/1 Điều/);
});
test('nhiều số hiệu', async()=>{
  const r=await goi('Thời hạn trong 901/2025/TT-ABC và 902/2025/QĐ-ABC khác nhau thế nào?');
  a.match(r.answer,/Trong A:[^]*Trong B:/); a.doesNotMatch(r.answer,/90[12]/); a.equal(r.citations.length,2);
  a.match((await goi('So sánh Điều 1 của 901/2025/TT-ABC và 902/2025/QĐ-ABC')).answer,/A-1 \[p.4\][^]*B-1/);
  a.equal(await goi('901/2025/TT-ABC có thay thế 999/2025/TT-ABC không?'),null);
});
test('hỏi về hội thoại', async()=>{
  const history=[{role:'user',content:'Ai ký?'},{role:'assistant',content:'X'},{role:'user',content:'Ngày nào?'}];
  a.match((await goi('tôi vừa hỏi gì?',{history})).answer,/"Ngày nào\?"/);
  a.match((await goi('câu hỏi đầu tiên của tôi là gì',{history})).answer,/"Ai ký\?"/);
});
test('bảng Markdown giữ hàng cột', ()=>{
  const r=m.tachBang('| STT | Tên | Tỷ lệ |\n|---|---|---|\n| 1 | Chất A: loại 1 | 1:2 |\n| 2 | B | |');
  a.deepEqual(r.khoi.map(x=>x.text),['STT: 1; Tên: Chất A: loại 1; Tỷ lệ: 1:2','STT: 2; Tên: B; Tỷ lệ: [trống]']);
});
const S=(sent_no,text,path='Điều 5 > khoản 1',segment_no=0)=>({sent_no,text,path,segment_no,title:'',page_no:1});
const kt=(ans,src,q='Thời hạn giấy phép?')=>c.verifyAnswer(ans+' [S1]',[S(1,src)],q);
test('verifyAnswer: số', ()=>{
  a.equal(kt('30 ngày kể từ khi nhận hồ sơ.','Thời hạn là 30 ngày kể từ khi nhận hồ sơ.').lines[0].text,'30 ngày kể từ khi nhận hồ sơ.');
  a.equal(kt('1. Giấy phép có thời hạn 5 năm.','Giấy phép có thời hạn 5 năm.').lines[0].text,'Giấy phép có thời hạn 5 năm.');
  a.equal(kt('Giấy phép có thời hạn 3 năm.','Giấy phép có thời hạn 5 năm.').dropped[0].why,'so-la');
  a.equal(kt('Giấy phép có thời hạn 05 năm.','Giấy phép có thời hạn 5 năm.').lines.length,1);
  a.equal(kt('Giấy phép có thời hạn 3 năm.','Giấy phép có thời hạn ba năm.').lines.length,1);
});
test('verifyAnswer: phủ định', ()=>{
  const n='Học viên không được mang vật liệu nổ vào phòng học.';
  a.equal(kt('Học viên được mang vật liệu nổ vào phòng học.',n,'Mang gì?').dropped[0].why,'dao-phu-dinh');
  a.equal(kt('Học viên không được mang vật liệu nổ vào phòng học.',n,'Mang gì?').lines.length,1);
  a.equal(kt('Không được mang vật liệu nổ vào phòng học.','Học viên được mang vật liệu nổ vào phòng học.','Mang gì?').dropped[0].why,'dao-phu-dinh');
});
test('cùng Khoản, không lẫn phần khác', ()=>{
  const all=[S(1,'a'),S(2,'b','Điều 5 > khoản 1 > điểm a'),S(3,'c','Điều 5 > khoản 2'),S(4,'d','Điều 5 > khoản 1',1),S(5,'e','Điều 5 > khoản 10')];
  a.deepEqual(c.sameClause([all[0]],all).map(x=>x.sent_no),[2]);
});
test('answerByClauses chạy trọn luồng, nguồn gồm cả Khoản', async()=>{
  const art=require('../src/ai-article.js'); if(!art.DB) return; art.DB.splice(0,9,D('A','901/2025/TT-ABC'));
  const sent=[S(1,'Giấy phép nổ mìn có thời hạn 5 năm.'),S(2,'Trừ trường hợp đặc biệt do cấp trên quyết định.'),S(3,'Hồ sơ nộp trực tiếp.','Điều 6')];
  const p={request(){const r={input:()=>r,query:async s=>({recordset:/JOIN DOCUMENT_CLAUSE/.test(s)?sent.map(x=>({...x})):[{seq:1,segment_no:0,path:'Điều 5',page_no:1,content:'Điều 5. Cấp phép',head:'Điều 5. Cấp phép'}]})};return r;}};
  let sys='';
  const r=await c.answerByClauses({pool:p,sql:{VarChar:()=>0,NVarChar:()=>0},query:'Giấy phép nổ mìn trong 901/2025/TT-ABC thời hạn mấy năm?',clearance:1,salutation:'BC.',ask:async o=>{sys=o.system;return JSON.stringify({lines:[{text:'Giấy phép nổ mìn có thời hạn 5 năm.',ids:[1]}]});}});
  a.match(sys,/Trừ trường hợp/); a.match(r.answer,/5 năm\. \[p\.1/);
});
