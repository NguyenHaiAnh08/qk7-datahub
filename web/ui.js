"use strict";
const $ = id => document.getElementById(id);
const paths = {
 layers:"M3 8l9-5 9 5-9 5z M3 12l9 5 9-5 M3 16l9 5 9-5",
 chat:"M20 15a3 3 0 0 1-3 3H9l-5 3v-5a3 3 0 0 1-1-2V7a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3z M7 9h9 M7 13h6",
 chart:"M4 20V5 M4 20h17 M8 16v-4 M13 16V7 M18 16v-6",
 file:"M6 2h8l5 5v15H6z M14 2v6h5 M9 13h7 M9 16h5",
 upload:"M12 16V3 M7 8l5-5 5 5 M4 15v5h16v-5",arrow:"M5 12h14 M13 6l6 6-6 6",
 chip:"M6 6h12v12H6z M9 9h6v6H9z M9 2v4 M15 2v4 M9 18v4 M15 18v4 M2 9h4 M2 15h4 M18 9h4 M18 15h4",
 expand:"M14 4h6v6 M20 4l-7 7 M10 20H4v-6 M4 20l7-7",
 copy:"M8 8h12v12H8z M16 8V4H4v12h4",
 refresh:"M20 10a8 8 0 0 0-14-4L3 9 M3 4v5h5 M4 14a8 8 0 0 0 14 4l3-3 M21 20v-5h-5",
 stop:"M7 7h10v10H7z"
};
function drawIcon(el,name){
 el.innerHTML='<svg aria-hidden="true" class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>';
}
document.querySelectorAll('[data-icon]').forEach(el=>drawIcon(el,el.dataset.icon));
// Header logos flip every 1.25 s, every 0.3 s while answering. / Logo header lật mỗi 1,25 giây, mỗi 0,3 giây khi đang trả lời.
const brandFlip=(()=>{
 const box=$("brandFlip"), card=box.querySelector(".brandcard"), text=document.querySelector(".brandtext"), still=matchMedia("(prefers-reduced-motion: reduce)");
 let fast=false, turns=0, timer;
 function flip(){
  turns++;
  card.style.transform="rotateY("+turns*180+"deg)";
  // Restart the slight zoom on every flip. / Khởi động lại hiệu ứng phóng to nhẹ mỗi lần lật.
  box.classList.toggle("pop-a",turns%2===1);box.classList.toggle("pop-b",turns%2===0);
  // Unit name slides with the logo on show. / Tên đơn vị trượt theo logo đang hiện.
  text.classList.toggle("back",turns%2===1);
 }
 function schedule(){
  clearInterval(timer);box.classList.toggle("fast",fast);text.classList.toggle("fast",fast);
  if(!still.matches)timer=setInterval(flip,fast?300:1250);
 }
 still.addEventListener("change",schedule);schedule();
 return {fast(on){if(on!==fast){fast=on;schedule();}}};
})();
function element(tag,text,cls){
 const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el;
}
const settings=$("settings"), openSettings=$("openSettings");
const answerModel=$("answerModel"), answerModelStatus=$("answerModelStatus");
const pipelineSettings=$("pipelineModelSettings"), pipelineModels=$("pipelineModels"),
 pipelineModelStatus=$("pipelineModelStatus");
const modelHeaders={"X-RAG":"1","X-RAG-Dev":"1","Content-Type":"application/json"};
async function loadPipelineModels(){
 pipelineModels.replaceChildren();
 pipelineModelStatus.textContent="Đang đọc cấu hình công đoạn…";
 try{
  const result=await api("/api/dev/pipeline-models",{headers:modelHeaders});
  for(const [stage,info] of Object.entries(result.stages)){
   const label=element("label",info.label,"pipeline-model");
   const select=element("select");
   for(const item of info.options)select.add(new Option(item.label,item.id));
   if(!info.options.some(option=>option.id===info.selected)){
    const unavailable=new Option(info.selected+" · chưa khả dụng",info.selected);
    unavailable.disabled=true;
    select.add(unavailable);
   }
   select.value=info.selected;
   select.id="pipelineModel-"+stage;
   const locked=stage==="embedding" && result.embedding_locked;
   select.disabled=locked;
   if(locked){
    const hint=element("small","Kho đang có tài liệu. Chọn embedding khác khi dùng kho trống.");
    hint.id="embeddingLock";
    select.setAttribute("aria-describedby",hint.id);
    label.append(select,hint);
   }else label.append(select);
   select.onchange=async()=>{
    select.disabled=true;
    try{
     const saved=await api("/api/dev/pipeline-models",{method:"POST",headers:modelHeaders,
      body:JSON.stringify({stage,value:select.value})});
     info.selected=saved.selected;
     pipelineModelStatus.textContent="Đã lưu cho các tác vụ tiếp theo.";
    }catch(error){
     select.value=info.selected;
     pipelineModelStatus.textContent=error.message;
    }finally{select.disabled=false;}
   };
   pipelineModels.append(label);
  }
  pipelineModelStatus.textContent="";
 }catch(error){pipelineModelStatus.textContent=error.message;}
}
pipelineSettings.ontoggle=()=>{if(pipelineSettings.open && dev.checked)loadPipelineModels();};
let savedAnswerModel;
async function loadAnswerModels(){
 answerModel.disabled=true;
 $("reloadAnswerModels").disabled=true;
 answerModelStatus.textContent="Đang đọc danh sách model…";
 try{
  const result=await api("/api/settings/generator");
  savedAnswerModel=result.selected;
  // Show the model's real name, keep its id as value. / Hiện đúng tên model, giữ mã làm giá trị.
  answerModel.replaceChildren(...result.models.map(name=>new Option((result.labels||{})[name]||name,name)));
  if(!result.models.includes(savedAnswerModel)){
   const selected=new Option(savedAnswerModel+" · chưa có tệp GGUF",savedAnswerModel);
   selected.disabled=true;
   answerModel.prepend(selected);
  }
  answerModel.value=savedAnswerModel;
  answerModel.disabled=!result.models.length;
  answerModelStatus.textContent=!result.connected?"Chưa tìm thấy llama-server trong thư mục tools\\llama.cpp."
   :!result.models.length?"Chưa có model GGUF. Hãy đặt tệp .gguf vào thư mục models\\gguf rồi bấm Làm mới."
   :result.models.includes(savedAnswerModel)?"Model áp dụng cho các câu hỏi tiếp theo.":"Chọn một model đã cài để trả lời câu hỏi.";
 }catch(error){answerModelStatus.textContent=error.message;}
 finally{$("reloadAnswerModels").disabled=false;}
}
openSettings.onclick=()=>{
 settings.showModal();
 loadAnswerModels();
 if(dev.checked && pipelineSettings.open)loadPipelineModels();
};
$("reloadAnswerModels").onclick=loadAnswerModels;
answerModel.onchange=async()=>{
 answerModel.disabled=true;
 $("reloadAnswerModels").disabled=true;
 try{
  const response=await api("/api/settings/generator",{method:"POST",headers:{"X-RAG":"1","Content-Type":"application/json"},
   body:JSON.stringify({model:answerModel.value})});
  savedAnswerModel=response.selected;
  answerModelStatus.textContent="Đã lưu model cho các câu hỏi tiếp theo.";
  if(dev.checked)models();
 }catch(error){
  answerModel.value=savedAnswerModel;
  answerModelStatus.textContent=error.message;
 }finally{
  answerModel.disabled=false;
  $("reloadAnswerModels").disabled=false;
 }
};
settings.onclose=()=>openSettings.focus();
const theme=$("themeToggle"),systemTheme=matchMedia("(prefers-color-scheme: dark)");
let preferredTheme=localStorage.getItem("rag-theme");
function applyTheme(dark){
 document.documentElement.dataset.theme=dark?"dark":"light";
 theme.checked=dark;
}
applyTheme(preferredTheme?preferredTheme==="dark":systemTheme.matches);
theme.onchange=()=>{
 preferredTheme=theme.checked?"dark":"light";
 applyTheme(theme.checked);
 localStorage.setItem("rag-theme",preferredTheme);
};
systemTheme.addEventListener("change",event=>{if(!preferredTheme)applyTheme(event.matches);});

const tasks={docs:new Map(),chat:new Map()},panels={};
let topLayer=5;
function taskMessage(job, intake=false){
 if(job.status==="paused")return "Đã tạm dừng. Có thể tiếp tục từ trang đã lưu.";
 if(job.status==="pausing")return "Đang tạm dừng sau khi lưu phần đã xử lý…";
 if(job.status==="queued"){
  const c=job.ingestion_capacity;
  if(intake&&c)return `Chờ slot tài liệu · ${c.active}/${c.documents} đang nạp · ${c.cpu_workers} CPU Worker dùng chung`;
  return intake?"Tài liệu đang chờ đến lượt xử lý.":"Câu hỏi đang chờ đến lượt xử lý.";
 }
 if(job.status==="needs_review")return "Đã trích xuất tài liệu · cần xác minh nguồn trước khi công bố.";
 if(job.status==="cancelled")return "Đã hủy câu hỏi.";
 if(job.status==="failed")return intake?"Không thể hoàn tất việc nạp tài liệu.":"Không thể hoàn tất câu trả lời.";
 if(job.status==="ready")return intake?"Đã lập chỉ mục. Tài liệu sẵn sàng để tra cứu.":"Đã hoàn tất câu trả lời.";
 const descriptions={
  "Khởi tạo tiến trình":intake?"Đang mở tài liệu và chuẩn bị bộ đọc…":"Đang chuẩn bị xử lý câu hỏi…",
  "Phân tích trang":"Đang đọc nội dung và phân tích bố cục trang…",
  "Nạp encoder":"Đang nạp mô hình mã hóa tài liệu…",
  "Chuẩn hóa và chia đoạn":"Đang chuẩn hóa nội dung và chia thành các đoạn…",
  "Tạo embedding":"Đang tạo biểu diễn tìm kiếm cho các đoạn văn…",
  "Ghi checkpoint trang":"Đang lưu kết quả đọc trang…",
  "Kiểm tra chỉ mục và công bố":"Đang kiểm tra chỉ mục trước khi đưa tài liệu vào kho…",
  "Phân tích câu hỏi và chọn phạm vi":"Đang xác định nội dung và phạm vi cần tra cứu…",
  "Lọc tài liệu READY":"Đang xác định các tài liệu có thể tra cứu…",
  "Lọc và thống kê tài liệu":"Đang đối chiếu điều kiện lọc và đếm tài liệu…",
  "Tra cache chính xác":"Đang kiểm tra câu trả lời đã có…",
  "Tra cache gần nghĩa":"Đang tìm các nguồn từng dùng cho câu hỏi tương tự…",
  "Mã hóa câu hỏi":"Đang chuẩn bị truy vấn tìm kiếm ngữ nghĩa…",
  "Sinh câu trả lời":"Đang tổng hợp câu trả lời từ các nguồn đã tìm…",
  "Tổng hợp bằng chứng đã kiểm tra":"Đang gom các phần đã xác minh trước khi tạo câu trả lời…",
  "Kiểm tra bằng chứng trước khi sinh":"Đang đối chiếu bằng chứng với kho và quyền đọc…",
  "Kiểm tra ảnh trước khi sinh":"Đang kiểm tra ảnh đính kèm…",
  "Đối chiếu trích dẫn đầu ra":"Đang đối chiếu các mã nguồn được trích dẫn…",
  "Lưu lịch sử phiên":"Đang lưu kết quả vào cuộc trò chuyện…"
 };
 return descriptions[job.stage]||(intake?"Đang xử lý tài liệu":"Đang xử lý câu hỏi")+" · "+job.stage;
}
function movable(box, bar){
 box.onpointerdown=()=>box.style.zIndex=++topLayer;
 bar.onpointerdown=e=>{
  if(e.button!==0 || e.target.closest("button"))return;
  const rect=box.getBoundingClientRect(),dx=e.clientX-rect.left,dy=e.clientY-rect.top;
  bar.setPointerCapture(e.pointerId);
  bar.onpointermove=event=>{
   box.style.left=Math.max(0,Math.min(innerWidth-box.offsetWidth,event.clientX-dx))+"px";
   box.style.top=Math.max(0,Math.min(innerHeight-36,event.clientY-dy))+"px";
  };
  bar.onlostpointercapture=()=>bar.onpointermove=null;
 };
}
const dev=$("devmode"), pendingReads=[];
const readOnly=document.documentElement.hasAttribute("data-readonly");
dev.checked=!readOnly&&localStorage.getItem("ragDevMode")==="true";
function showDevTools(){
 document.querySelectorAll("[data-dev]").forEach(node=>node.hidden=!dev.checked);
 if(dev.checked)models();
}
dev.onchange=()=>{
 showDevTools();
 if(dev.checked && pipelineSettings.open)loadPipelineModels();
 if(!dev.checked){
  for(const button of document.querySelectorAll('[data-panel][aria-expanded="true"]'))button.click();
 }
 localStorage.setItem("ragDevMode",String(dev.checked));
 if(!dev.checked)pendingReads.length=0;
 lastDocs="";
 drawPanel("chat");
};
const readers={pdf:"PyMuPDF · lớp chữ PDF",tesseract:"Tesseract",paddle:"PP-OCRv6",protonx:"ProtonX · hiệu chỉnh OCR",paddle_vl:"PaddleOCR-VL",docling:"Docling",ovis:"OvisOCR2",oxr:"OXR",human:"Đã hiệu chỉnh thủ công"};
function showNextRead(){
 if(!dev.checked || !$("pdfPreview").hidden || !pendingReads.length)return;
 const job=pendingReads.shift();
 openPreview(job.id.slice(4),1,true);
}
function saveReport(job){
 const url=URL.createObjectURL(new Blob([JSON.stringify({
  question:job.name,status:job.status,error:job.error,stages:job.rows,runs:job.runs,worker:job.worker,details:job.details,progress:job.progress,batch_progress:job.batch_progress,attempt_id:job.attempt_id,pending_reviews:job.pending_reviews
 },null,2)],{type:"application/json"}));
 const link=element("a");
 link.href=url;link.download="rag-"+job.id+".json";
 link.click();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function drawPanel(group){
 const {box,select,body,foot,extra,save,detailJob}=panels[group];
 if(box.hidden)return;
 const current=select.value;
 const entries=Array.from(tasks[group].values()).reverse();
 const measured=entries.filter(job=>job.dev||Object.keys(job.rows||{}).length);
 const options=measured.length?measured:entries;
 const signature=options.map(job=>job.id).join(",");
 if(select.dataset.jobs!==signature){
  select.replaceChildren(...options.map(job=>new Option(job.name,job.id)));
  select.dataset.jobs=signature;
  if(options.some(job=>job.id===current))select.value=current;
  else if(options.some(job=>["running","pausing"].includes(job.status)))
   select.value=options.find(job=>["running","pausing"].includes(job.status)).id;
 }
 const job=detailJob?.id===select.value?detailJob:tasks[group].get(select.value);
 body.replaceChildren();
 extra.hidden=!dev.checked;
 save.hidden=extra.hidden||!job||!["ready","failed","paused","needs_review"].includes(job.status);
 save.onclick=()=>saveReport(job);
 extra.replaceChildren();
 if(!extra.hidden){
  for(const entry of job?.details||[]){
   const detail=element("details");
   detail.open=true;
   detail.append(element("summary",entry.label));
   const list=element("dl");
   for(const [label,value] of Object.entries(entry.values)){
    const display=typeof value==="number"?value.toFixed(3):Array.isArray(value)?value.join(", "):value??"—";
    list.append(element("dt",label),element("dd",display));
   }
   detail.append(list);
   extra.append(detail);
  }
 }
 if(group==="docs"&&job)extra.prepend(progressDiagnostics(job));
 const rows=Object.values(job?.rows||{});
 const activeJob=["running","pausing"].includes(job?.status);
 function metricRow(name,m,starts=[],sub=false,active=false){
  const row=element("tr",undefined,sub?"metric-run"+(active?" metric-running":""):undefined);
  const values=[name,m.count,m.seconds,m.cpu,m.ram,m.gpu,m.io,m.errors];
  values.forEach((v,i)=>{
   const cell=element("td",typeof v==="number"?(i===1||i===7?String(v):v.toFixed(3)):(v??"—"));
   if(i===2&&starts.length)cell.dataset.clock=JSON.stringify([v||0,...starts]);
   row.append(cell);
  });
  return row;
 }
 const grouped=job?.runs||{}, summaries=job?.rows||{};
 let liveCount=0;
 for(const name of new Set([...Object.keys(grouped),...Object.keys(summaries)])){
  const runs=grouped[name]||[];
  const running=runs.filter(run=>activeJob&&run.status==="running");
  const summary=summaries[name]||{count:0,seconds:0};
  liveCount+=running.length;
  body.append(metricRow(name,{...summary,count:summary.count+running.length},running.map(run=>run.started_at)));
  for(const run of runs){
   const active=activeJob&&run.status==="running";
   const status=active?"Đang chạy":run.status==="failed"?"Lỗi":"Hoàn tất";
   body.append(metricRow("Lượt "+run.number+" · "+status+formatLocation(run.context,run.attempt_id),{...run,count:null},
    active?[run.started_at]:[],true,active));
  }
 }
 foot.replaceChildren();
 const upload=job?.rows?.["Tiếp nhận và xếp hàng"],worker=job?.worker;
 const seconds=(upload?.seconds||0)+(worker?.seconds||0);
 const cpuSeconds=(upload?.seconds||0)*(upload?.cpu||0)/100+(worker?.cpu_seconds||0);
 const observed=[...rows,...Object.values(grouped).flat().filter(run=>run.status==="running"),worker].filter(Boolean);
 const gpu=observed.map(r=>r.gpu).filter(v=>v!=null), ram=observed.map(r=>r.ram).filter(v=>v!=null);
 foot.append(metricRow("Tổng",{count:rows.reduce((s,r)=>s+r.count,liveCount),seconds:seconds||null,
  cpu:seconds?100*cpuSeconds/seconds:null,ram:ram.length?Math.max(...ram):null,
  gpu:gpu.length?Math.max(...gpu):null,io:worker||upload?(worker?.io||0)+(upload?.io||0):null,
  errors:rows.reduce((s,r)=>s+r.errors,0)},activeJob&&worker?.sampled_at?[worker.sampled_at]:[]));
 if(!body.children.length){const tr=element("tr"),td=element("td",job?.dev?"Chờ quy trình hoàn tất":"Chưa có số đo. Bật Dev mode trước khi bắt đầu tác vụ.");td.colSpan=8;tr.append(td);body.append(tr);}
 tickMetrics();
}
function tickMetrics(){
 const now=Date.now()/1000;
 for(const cell of document.querySelectorAll(".popup:not([hidden]) [data-clock]")){
  const [base,...starts]=JSON.parse(cell.dataset.clock);
  cell.textContent=(base+starts.reduce((sum,start)=>sum+Math.max(0,now-start),0)).toFixed(3);
 }
}
setInterval(tickMetrics,200);

async function refreshDocMetrics(){
 const panel=panels.docs;
 const id=panel.select.value;
 if(panel.box.hidden||!id||panel.fetching===id)return;
 const current=tasks.docs.get(id), detail=panel.detailJob;
 if(detail?.id===id&&detail.status===current?.status&&detail.ticket===current?.ticket
    &&["ready","failed","paused","needs_review"].includes(detail.status))return;
 panel.fetching=id;
 try{
  const job=await api("/api/task/"+id);
  if(!panel.box.hidden&&panel.select.value===id){panel.detailJob=job;drawPanel("docs");}
 }catch(error){if(!tasks.docs.has(id))panel.detailJob=null;}
 finally{if(panel.fetching===id)panel.fetching=null;}
}
for(const button of document.querySelectorAll("[data-panel]")){
 const group=button.dataset.panel,box=element("section",undefined,"popup");
 box.hidden=true;box.setAttribute("aria-label",button.parentElement.querySelector("h2").textContent+" · Thông số");
 if(group==="chat")box.style.left="min(42vw, calc(100vw - min(640px, 90vw)))";
 const bar=element("div",undefined,"drag"),close=element("button","×");close.setAttribute("aria-label","Ẩn bảng");
 bar.append(element("span","Thông số · "+(group==="docs"?"Nạp tài liệu":"Hỏi đáp")),close);
 const select=element("select");select.setAttribute("aria-label","Tác vụ đo");
 const table=element("table"),head=table.createTHead().insertRow(),body=table.createTBody(),foot=table.createTFoot();
 ["Quy trình","Lượt","Giây","CPU %","RAM MiB","GPU %","I/O MiB","Lỗi"].forEach(x=>head.append(element("th",x)));
 box.append(bar,select,element("p","Mỗi lượt có đồng hồ riêng. Tổng dùng thời gian tác vụ và mẫu tài nguyên đã ghi nhận. — khi thiếu mẫu."),table);
 const extra=element("div",undefined,"dev-details"),save=element("button","Lưu thông số JSON","outline");
 extra.hidden=save.hidden=true;
 box.append(extra,save);
 document.body.append(box);panels[group]={box,select,body,foot,extra,save};
 select.onchange=()=>{drawPanel(group);if(group==="docs")refreshDocMetrics();};
 function toggle(show){box.hidden=!show;box.style.zIndex=++topLayer;button.setAttribute("aria-expanded",String(show));drawPanel(group);}
 panels[group].show=id=>{toggle(true);select.value=id;select.onchange();};
 close.onclick=()=>toggle(false);button.onclick=()=>{toggle(box.hidden);if(group==="docs")refreshDocMetrics();};
 movable(box,bar);
}
async function api(path,options){
 const response=await fetch(path,options);const value=await response.json();
 if(!response.ok)throw Error(value.error||"Không kết nối được");return value;
}
