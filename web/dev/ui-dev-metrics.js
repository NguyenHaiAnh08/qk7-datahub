"use strict";
// Dev mode: per-task metric panels, OCR read previews and JSON export.
// Dev mode: bảng thông số theo tác vụ, xem bản đọc OCR và xuất JSON.
const readers={pdf:"PyMuPDF · lớp chữ PDF",tesseract:"Tesseract",paddle:"PP-OCRv6",protonx:"ProtonX · hiệu chỉnh OCR",paddle_vl:"PaddleOCR-VL",docling:"Docling",ovis:"OvisOCR2",oxr:"OXR",human:"Đã hiệu chỉnh thủ công"};
function showNextRead(){
 if(!dev.checked || !$("pdfPreview").hidden || !pendingReads.length)return;
 const job=pendingReads.shift();
 openReads(job.id.slice(4));
}
function saveReport(job){
 const url=URL.createObjectURL(new Blob([JSON.stringify({
  upload_at:job.upload_at,timeline:job.timeline,question:job.name,status:job.status,error:job.error,stages:job.rows,runs:job.runs,worker:job.worker,details:job.details,progress:job.progress,batch_progress:job.batch_progress,attempt_id:job.attempt_id,pending_reviews:job.pending_reviews,
  answer:job.text||undefined // Answer text and sources / Nội dung câu trả lời và nguồn
 },null,2)],{type:"application/json"}));
 const link=element("a");
 link.href=url;link.download="rag-"+job.id+".json";
 link.click();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}
// Figures of one question turn; a missing value says so instead of showing 0.
// Số đo của một lượt hỏi đáp; giá trị thiếu ghi "không đo được", không ghi 0.
const turnFields=[
 ["outcome","Kết quả lượt",{ready:"Hoàn tất",error:"Lỗi",cancelled:"Đã hủy"}],
 ["total_s","Tổng thời gian","giây"],["first_char_s","Chờ tới chữ đầu tiên đã kiểm chứng","giây"],
 ["retrieval_s","Tìm nguồn","giây"],["prompt_s","Model đọc câu hỏi và nguồn","giây"],
 ["generation_s","Model viết câu trả lời","giây"],["verify_s","Kiểm chứng câu trả lời","giây"],
 ["prompt_tokens","Số token đầu vào"],["output_tokens","Số token đầu ra"],
 ["prompt_tps","Tốc độ đọc đầu vào","token/giây"],["output_tps","Tốc độ viết","token/giây"],
 ["sources_found","Số nguồn tìm được"],["sources_used","Số nguồn được dùng"],
 ["cache","Bộ nhớ đệm",{hit:"Dùng lại được",miss:"Không có sẵn",off:"Đang tắt"}],
 ["model","Model trả lời"],["tier","Cấu hình máy",{light:"Light",pro:"Pro",pro_max:"Pro Max"}]];
function turnMetrics(values){
 const detail=element("details",undefined,"turn-metrics"),list=element("dl");
 detail.open=true;
 for(const [key,label,unit] of turnFields){
  const value=values[key];
  const shown=value==null?"không đo được":typeof unit==="object"?unit[value]||value
   :(typeof value==="number"&&!Number.isInteger(value)?value.toFixed(2):String(value))+(unit?" "+unit:"");
  list.append(element("dt",label),element("dd",shown));
 }
 detail.append(element("summary","Số đo của lượt"),list);
 return detail;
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
 if(group==="chat"&&!extra.hidden&&job?.turn_metrics)extra.prepend(turnMetrics(job.turn_metrics));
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
 panels[group].close=()=>{toggle(false);button.focus();};
 close.onclick=panels[group].close;button.onclick=()=>{toggle(box.hidden);if(group==="docs")refreshDocMetrics();};
 movable(box,bar);
}
// Esc closes one metric panel: the focused one, else the front one. Dialogs and the source viewer go first.
// Esc đóng một bảng thông số: bảng đang focus, nếu không thì bảng trên cùng. Hộp thoại và khung xem nguồn được ưu tiên.
document.addEventListener("keydown",event=>{
 if(event.key!=="Escape"||event.defaultPrevented||document.querySelector("dialog[open]")||!$("pdfPreview").hidden)return;
 const open=Object.values(panels).filter(panel=>!panel.box.hidden);
 if(!open.length)return;
 const target=open.find(panel=>panel.box.contains(document.activeElement))
  ||open.sort((a,b)=>b.box.style.zIndex-a.box.style.zIndex)[0];
 event.preventDefault();target.close();
});
