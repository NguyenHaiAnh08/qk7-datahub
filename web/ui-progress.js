"use strict";
// Shared intake/diagnostic helpers; render sources with textContent / Tiện ích chung cho nạp và chẩn đoán; hiện nguồn bằng textContent.
const phaseLabels={extraction:"Trích xuất",quality:"Kiểm định nguồn",review:"Rà soát / chia câu",embedding:"Embedding",index:"Ghi chỉ mục",publication:"Công bố"};
function formatLocation(c={},attempt){
 const parts=[];
 if(attempt)parts.push("Lần chạy "+attempt);
 if(c.version)parts.push("V"+c.version);
 if(c.page)parts.push("Tr. "+c.page+(c.page_end&&c.page_end!==c.page?"–"+c.page_end:"")+(c.pages_total?"/"+c.pages_total:""));
 if(c.region_id)parts.push("Vùng "+c.region_id);
 if(c.model)parts.push(c.model);
 if(c.batch)parts.push("Batch "+c.batch+(c.batches?"/"+c.batches:""));
 if(c.worker)parts.push(c.worker);
 return parts.length?" · "+parts.join(" · "):"";
}
function progressSummary(job,percentage){
 const root=element("div",undefined,"progress-summary");
 const head=element("div",undefined,"progress-head");
 head.append(element("span",job.status==="ready"?"Hoàn tất":"Tiến độ ước tính"),element("span",Number(percentage||0).toFixed(1)+"%"));
 root.append(head);
 const counters=job.progress||{};
 for(const phase of Object.keys(phaseLabels)){
  const value=counters[phase];if(!value)continue;
  const row=element("div",undefined,"progress-phase"),bar=element("progress");
  row.append(element("span",phaseLabels[phase]),element("span",value.done+"/"+value.total+" "+(value.unit==="version"?"bản":value.unit==="chunk"?"chunk":value.unit==="segment"?"đoạn":"trang")));
  bar.max=Math.max(1,value.total);bar.value=value.done;row.append(bar);root.append(row);
 }
 if(!Object.keys(counters).length&&job.total)root.append(element("span","Đã ghi chỉ mục "+(job.done||0)+"/"+job.total+" trang"));
 for(const task of (job.activities||[]).slice(-4))root.append(element("div",task.stage+formatLocation(task.context,task.attempt_id),"progress-location"));
 for(const value of Object.values(job.batch_progress||{})){
  if((job.activities||[]).some(a=>a.context?.page===value.page))root.append(element("div",(value.model||phaseLabels[value.phase]||value.phase)+": "+value.completed+"/"+value.total+" "+value.unit+formatLocation(value),"progress-location"));
 }
 const pending=job.pending_review??job.pending_reviews;
 if(job.status==="needs_review"||job.pending_review>0)root.append(element("span",pending?pending+" nguồn cần xác minh":"Còn nguồn cần xác minh. Chỉ mục chưa được công bố."));
 return root;
}
function progressDiagnostics(job){
 const node=element("div",undefined,"dev-progress");
 node.append(element("strong","Tiến độ và vị trí xử lý"),progressSummary(job,job.status==="ready"?100:job.percent||0));
 if(job.worker?.tree_rss!=null)node.append(element("p","RSS cây tiến trình: "+job.worker.tree_rss.toFixed(1)+" MiB (không gồm dịch vụ model chung)."));
 if(typeof timelineDiagnostics==="function")node.append(timelineDiagnostics(job));
 return node;
}
// Seconds waited for an answer, counted in the page without asking the server.
// Số giây đã chờ câu trả lời, đếm tại giao diện, không hỏi máy chủ.
function elapsedText(seconds){
 return seconds<60?`Đã chờ ${seconds} giây`:`Đã chờ ${Math.floor(seconds/60)} phút ${seconds%60} giây`;
}
function startElapsed(node,now=Date.now){
 const began=now();
 const draw=()=>{node.textContent=elapsedText(Math.floor((now()-began)/1000));};
 draw();node.hidden=false;
 const timer=setInterval(draw,1000);
 return ()=>{clearInterval(timer);node.hidden=true;node.textContent="";};
}
if(typeof module!=="undefined")module.exports={elapsedText,startElapsed};
