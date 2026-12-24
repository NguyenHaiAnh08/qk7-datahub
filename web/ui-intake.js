const submitted=new Set();
let chosen=[],uploading=false;
function choose(files){
 const entries=Array.from(files);
 chosen=entries.filter(file=>/\.(pdf|png|jpe?g|tiff?|webp|bmp)$/i.test(file.name));
 $("filetitle").textContent=chosen.length===1?chosen[0].name:chosen.length?chosen.length+" tài liệu đã chọn":"Kéo thả tài liệu vào đây";
 $("upload").disabled=!chosen.length||uploading;
 $("uploadstatus").textContent=entries.length===chosen.length?"":"Đã bỏ qua "+(entries.length-chosen.length)+" tệp có định dạng chưa hỗ trợ.";
}
$("pick").onclick=()=>$("file").click();
$("pickFolder").onclick=()=>$("folder").click();
for(const input of [$("file"),$("folder")]){
 input.onchange=()=>{choose(input.files);input.value="";};
}
$("drop").ondragover=e=>{e.preventDefault();$("drop").classList.add("over");};
$("drop").ondragleave=()=>$("drop").classList.remove("over");
$("drop").ondrop=e=>{e.preventDefault();$("drop").classList.remove("over");if(!uploading)choose(e.dataTransfer.files);};
$("upload").onclick=async()=>{
 if(!chosen.length||uploading)return;
 uploading=true;
 $("upload").disabled=$("pick").disabled=$("pickFolder").disabled=true;
 const failures=[];
 let sent=0,lastJob;
 try{
  for(const file of chosen){
   $("uploadstatus").textContent="Đang tiếp nhận "+file.name+" ("+(sent+failures.length+1)+"/"+chosen.length+")…";
   const document=file.webkitRelativePath || file.name;
   try{
    lastJob=await api("/api/upload",{method:"POST",headers:{
     "X-RAG":"1","X-RAG-Dev":dev.checked?"1":"0","X-Filename":encodeURIComponent(file.name),"X-Document":encodeURIComponent(document)
    },body:file});
    if(tasks.docs.get(lastJob.id)?.status!=="ready")submitted.add(lastJob.id);
    sent++;
   }catch(error){failures.push(file.name+" · "+error.message);}
  }
  choose([]);
  $("uploadstatus").textContent="Đã tiếp nhận "+sent+" tài liệu."
    +(failures.length?" Tệp chưa nạp được: "+failures.join(", "):"");
  lastDocs="";
  await docs();
  if(lastJob&&!panels.docs.box.hidden){panels.docs.select.value=lastJob.id;drawPanel("docs");}
 }finally{uploading=false;$("pick").disabled=$("pickFolder").disabled=false;$("upload").disabled=!chosen.length;}
};
let lastDocs="";
$("onlyDuplicates").onchange=()=>{lastDocs="";docs();};
async function removeDocument(job){
 if(!window.confirm("Xóa tài liệu và các phiên bản của tài liệu khỏi kho tra cứu?"))return;
 try{
  const result=await api("/api/documents/"+job.id.slice(4)+"/delete",{
   method:"POST",headers:{"X-RAG":"1"},body:"{}"
  });
  for(const id of result.removed){
   tasks.docs.delete(id);
   submitted.delete(id);
   panels.docs.select.querySelector('option[value="'+id+'"]')?.remove();
  }
  if(result.removed.includes("doc-"+(preview?.version??reading?.version)))closePreview();
  lastDocs="";
  await docs();
  $("uploadstatus").textContent="Đã xóa "+job.name+" khỏi kho tra cứu.";
 }catch(error){$("uploadstatus").textContent=error.message;}
}
// Dev mode: pause or resume every document at once. / Dev mode: tạm dừng hoặc tiếp tục mọi tài liệu cùng lúc.
for(const [id,action] of [["pauseAll","pause"],["resumeAll","resume"]]){
 $(id).onclick=async()=>{
  $(id).disabled=true;
  try{
   const result=await api("/api/documents/"+action+"-all",{method:"POST",headers:{"X-RAG":"1","X-RAG-Dev":"1"},body:"{}"});
   $("uploadstatus").textContent=(action==="pause"?"Đã tạm dừng ":"Đã tiếp tục ")+result.changed+" tài liệu.";
   await docs();
  }catch(error){$("uploadstatus").textContent=error.message;}
  finally{$(id).disabled=false;}
 };
}
async function docs(){
 try{const list=await api("/api/docs");
 // Remove superseded cards from both lists / Gỡ thẻ đã thay thế khỏi danh sách và bộ chọn chẩn đoán.
 const visible=new Set(list.map(job=>job.id));
 for(const id of tasks.docs.keys())if(!visible.has(id)){tasks.docs.delete(id);submitted.delete(id);}
 if(panels.docs.detailJob&&!visible.has(panels.docs.detailJob.id))panels.docs.detailJob=null;
 const filtered=$("onlyDuplicates").checked;
 const duplicates=new Set(filtered?await api("/api/duplicates"):[]);
 if(filtered!==$("onlyDuplicates").checked)return;
 const signature=JSON.stringify([list.map(j=>[j.id,j.name,j.status,j.stage,j.done,j.total,j.error,j.percent,j.progress,j.batch_progress,(j.activities||[]).map(a=>[a.stage,a.context,a.started_at]),j.pending_reviews,j.pending_review,j.ingestion_capacity]),filtered,[...duplicates]]);if(signature===lastDocs)return;lastDocs=signature;
 $("count").textContent=list.filter(x=>["queued","running"].includes(x.status)).length;
 // Documents and sources awaiting review; pending_review is stored data, so it survives a restart.
 // Số tài liệu và số nguồn cần xác minh; pending_review lấy từ dữ liệu bền nên còn đúng sau khi mở lại.
 const reviewing=list.filter(x=>x.status==="needs_review"||x.pending_review>0).length;
 const sources=list.reduce((sum,x)=>sum+(x.pending_review||0),0);
 $("reviewCount").hidden=!reviewing;$("reviewCount").textContent=reviewing+" tài liệu"+(sources?" · "+sources+" nguồn":"")+" cần xác minh";
 $("queue").replaceChildren();if(!list.length||filtered&&!duplicates.size)$("queue").append(element("p",filtered?"Không có tài liệu trùng nội dung.":"Chưa có tài liệu trong hàng chờ.","empty"));
 // Newest first, but documents needing review lead, fewest pending regions first.
 // Mới nhất trước; tài liệu cần xác minh lên đầu, ít vùng cần xác minh nhất trước.
 const order=job=>job.status==="needs_review"?(job.pending_review??job.pending_reviews??Infinity):Infinity;
 const ordered=list.reverse().map((job,i)=>[job,i]).sort((a,b)=>order(a[0])-order(b[0])||a[1]-b[1]).map(([job])=>job);
 for(const job of ordered){
 const previous=tasks.docs.get(job.id);
 if(job.status==="ready"){
  const wasSubmitted=submitted.delete(job.id);
  if(dev.checked&&(wasSubmitted||(previous&&previous.status!=="ready"))){pendingReads.push(job);showNextRead();}
 }
 tasks.docs.set(job.id,job);
 if(filtered&&!duplicates.has(job.id.slice(4)))continue;
 const b=element("button",undefined,"job"),progress=element("progress");
 progress.max=100;
 const percentage=job.status==="ready"?100:job.percent??(job.total?Math.min(99.9,100*(job.done||0)/job.total):0);
 progress.value=percentage;
 b.append(element("strong",job.name),element("small",taskMessage(job,true)),progress,progressSummary(job,percentage));
 if(job.error&&job.status!=="needs_review")b.append(element("small",job.error.split("\n").slice(-1)[0],"err"));
 if(job.status==="needs_review")b.classList.add("needs-review");
 b.onclick=()=>{
  if(dev.checked)panels.docs.show(job.id);
  else openPreview(job.id.slice(4),1);
 };
 $("queue").append(b);
 const view=element("button","Xem tài liệu","outline");
 view.onclick=()=>openPreview(job.id.slice(4),1);
 $("queue").append(view);
 if(["queued","running","paused","pausing","failed"].includes(job.status)){
  const resume=["paused","failed"].includes(job.status), action=resume?"resume":"pause";
  const control=element("button",resume?(job.status==="failed"?"Thử lại":"Tiếp tục"):job.status==="pausing"?"Đang tạm dừng…":"Tạm dừng","outline");
  control.disabled=job.status==="pausing";
  control.onclick=async()=>{
   control.disabled=true;
   try{
    await api("/api/documents/"+job.id.slice(4)+"/"+action,{method:"POST",headers:{"X-RAG":"1"},body:JSON.stringify({dev:dev.checked})});
    await docs();
   }catch(error){$("uploadstatus").textContent=error.message;control.disabled=false;}
  };
  $("queue").append(control);
 }
 if(job.status==="needs_review"){
 const review=element("button","Xác minh nguồn","outline review-action");
 review.onclick=()=>openSourceReview(job);
 $("queue").append(review);
 }
 if(["ready","failed","queued","paused","needs_review"].includes(job.status)){
  const remove=element("button","Xóa","outline document-remove");
  remove.setAttribute("aria-label","Xóa "+job.name);
  remove.onclick=()=>removeDocument(job);
  $("queue").append(remove);
 }
 if(dev.checked && (job.status==="ready"||job.done>0||job.progress?.extraction?.done>0)){
  const inspect=element("button","Xem nội dung đã đọc","outline");
  inspect.onclick=()=>openReads(job.id.slice(4));
  $("queue").append(inspect);
 }
 }drawPanel("docs");
 }catch(e){$("uploadstatus").textContent=e.message;}
}
async function pollDocs(){await docs();await refreshDocMetrics();setTimeout(pollDocs,800);}
if(!readOnly)pollDocs();
const intakeToggle=$("toggleIntake");
function setIntake(visible){
 if(visible&&!$("pdfPreview").hidden)closePreview(false);
 $("intake").hidden=!visible;
 $("workspace").classList.toggle("intake-hidden",!visible);
 intakeToggle.setAttribute("aria-expanded",String(visible));
 const label=visible?"Thu gọn khung nạp tài liệu":"Hiện khung nạp tài liệu";
 intakeToggle.textContent=visible?"‹":"›";
 intakeToggle.title=label;
 intakeToggle.setAttribute("aria-label",label);
}
// Draggable splitter between the two visible panes; ratio is the left pane's share, kept 20-80 %.
// Thanh kéo giữa hai khung đang hiện; tỉ lệ là phần chiều rộng của khung trái, giữ trong 20-80 %.
const splitter=$("paneSplitter");
function setSplit(ratio,save=true){
 ratio=Math.min(.8,Math.max(.2,ratio));
 const style=$("workspace").style;
 style.setProperty("--split",ratio);
 style.setProperty("--col-a",ratio+"fr");
 style.setProperty("--col-b",(1-ratio)+"fr");
 splitter.setAttribute("aria-valuenow",String(Math.round(ratio*100)));
 if(save)uiPrefs.set("pane_split",ratio);
 return ratio;
}
function currentSplit(){return parseFloat($("workspace").style.getPropertyValue("--split"))||.5;}
splitter.onpointerdown=e=>{
 if(e.button!==0)return;
 e.preventDefault();
 const box=$("workspace").getBoundingClientRect(),gap=18;
 splitter.setPointerCapture(e.pointerId);
 splitter.classList.add("dragging");document.body.classList.add("splitting");
 // Move without saving; save once on release. / Kéo thì chưa lưu; thả tay mới lưu một lần.
 let moved=false;
 splitter.onpointermove=event=>{moved=true;setSplit((event.clientX-box.left-gap/2)/(box.width-gap),false);};
 splitter.onlostpointercapture=()=>{
  if(moved)setSplit(currentSplit());
  splitter.onpointermove=splitter.onlostpointercapture=null;
  splitter.classList.remove("dragging");document.body.classList.remove("splitting");
 };
};
splitter.ondblclick=()=>setSplit(.5);
splitter.onkeydown=e=>{
 const step=e.key==="ArrowLeft"?-.02:e.key==="ArrowRight"?.02:0;
 if(step){e.preventDefault();setSplit(currentSplit()+step,false);}
};
// A held arrow key saves once, when it is released. / Giữ phím mũi tên thì chỉ lưu một lần khi nhả.
splitter.onkeyup=e=>{if(e.key==="ArrowLeft"||e.key==="ArrowRight")setSplit(currentSplit());};
setSplit(parseFloat(uiPrefs.get("pane_split"))||.5,false);
intakeToggle.onclick=()=>setIntake($("intake").hidden);
if(readOnly)setIntake(false);

let preview=null, previewRequest=0, restoreIntake=false;
function closePreview(restore=true){
 previewRequest++;
 preview?.observer.disconnect();
 preview=null;
 setReading(false);
 $("pdfPreview").hidden=true;
 $("pdfPreview").classList.remove("expanded");
 drawIcon($("pdfExpand"),"expand");
 $("pdfExpand").title="Mở rộng PDF";
 $("pdfExpand").setAttribute("aria-label","Mở rộng PDF");
 $("pdfDocument").replaceChildren();
 $("pdfExpand").setAttribute("aria-pressed","false");
 $("workspace").classList.remove("preview-open");
 if(restore&&restoreIntake)setIntake(true);
 restoreIntake=false;
}
const pdfViewport=$("pdfViewport"), pdfDocument=$("pdfDocument");

function pdfPageAt(offset){
 let first=0,last=preview.sheets.length-1;
 while(first<last){
  const mid=Math.ceil((first+last)/2);
  if(preview.sheets[mid].offsetTop<=offset)first=mid;
  else last=mid-1;
 }
 return first;
}
function zoomPdf(scale,pointer){
 if(!preview)return;
 const bounds=pdfViewport.getBoundingClientRect();
 const x=pointer?pointer.clientX-bounds.left:pdfViewport.clientWidth/2;
 const y=pointer?pointer.clientY-bounds.top:Math.min(120,pdfViewport.clientHeight/2);
 const sheet=preview.sheets[pdfPageAt(pdfViewport.scrollTop+y)];
 const relativeY=(pdfViewport.scrollTop+y-sheet.offsetTop)/Math.max(sheet.offsetHeight,1);
 const relativeX=(pdfViewport.scrollLeft+x-pdfDocument.offsetLeft)/Math.max(pdfDocument.offsetWidth,1);
 preview.zoom=Math.max(.25,Math.min(4,scale));
 pdfDocument.style.width=preview.zoom*100+"%";
 pdfViewport.scrollTop=sheet.offsetTop+relativeY*sheet.offsetHeight-y;
 pdfViewport.scrollLeft=pdfDocument.offsetLeft+relativeX*pdfDocument.offsetWidth-x;
 $("pdfZoom").textContent=Math.round(preview.zoom*100)+"%";
 $("pdfMinus").disabled=preview.zoom===.25;
 $("pdfPlus").disabled=preview.zoom===4;
}
function showPdfPage(number){
 if(!preview)return;
 const page=Math.min(preview.pages,Math.max(1,Math.trunc(number)||1));
 $("pdfPage").value=page;
 pdfViewport.scrollTop=preview.sheets[page-1].offsetTop;
}
pdfViewport.addEventListener("scroll",()=>{
 if(preview && document.activeElement!==$("pdfPage")){
  const offset=pdfViewport.scrollTop+Math.min(20,pdfViewport.clientHeight/4);
  const end=pdfViewport.scrollHeight-pdfViewport.clientHeight;
  $("pdfPage").value=end>0&&pdfViewport.scrollTop>=end-2?preview.pages:pdfPageAt(offset)+1;
 }
},{passive:true});
function pdfSheets(source,version){
 const observer=new IntersectionObserver(entries=>{
  for(const entry of entries){
   if(!entry.isIntersecting)continue;
   observer.unobserve(entry.target);
   const sheet=entry.target;
   const picture=element("img");
   picture.alt="Trang "+sheet.dataset.page+" · "+source.name;
   picture.decoding="async";
   picture.onerror=()=>sheet.replaceChildren(element("p","Không thể tải trang "+sheet.dataset.page+"."));
   sheet.append(picture);
   picture.src="/api/preview/"+version+"/"+sheet.dataset.page;
  }
 },{root:pdfViewport,rootMargin:"360px 0px"});
 const sheets=source.sizes.map(([width,height],index)=>{
  const sheet=element("div",undefined,"pdf-sheet");
  sheet.style.aspectRatio=width+" / "+height;
  sheet.dataset.page=index+1;
  observer.observe(sheet);
  return sheet;
 });
 pdfDocument.replaceChildren(...sheets);
 return {observer,sheets};
}
// Draw a block region [x0,y0,x1,y1] (page fractions) and scroll to it. / Tô vùng khối (tỷ lệ trang) và cuộn tới.
function markPdfRegion(page,region){
 const sheet=preview?.sheets[page-1];
 if(!sheet||!Array.isArray(region)||region.length!==4)return;
 const [x0,y0,x1,y1]=region;
 const mark=element("div",undefined,"pdf-region");
 Object.assign(mark.style,{left:x0*100+"%",top:y0*100+"%",width:(x1-x0)*100+"%",height:(y1-y0)*100+"%"});
 sheet.append(mark);
 pdfViewport.scrollTop=Math.max(0,sheet.offsetTop+y0*sheet.clientHeight-48);
}
async function openPreview(version,page,region){
 const token=++previewRequest;
 setReading(false);
 if($("pdfPreview").hidden)restoreIntake=!$("intake").hidden;
 setIntake(false);
 $("workspace").classList.add("preview-open");
 $("pdfPreview").hidden=false;
 $("pdfTitle").textContent="Tài liệu nguồn";
 preview?.observer.disconnect();
 pdfDocument.replaceChildren();
 $("pdfStatus").textContent="Đang mở tài liệu…";
 preview=null;
 try{
  const source=await api("/api/preview/"+version);
  if(token!==previewRequest)return;
  preview={...source,version,zoom:1,...pdfSheets(source,version)};
  $("pdfStatus").textContent="";
  $("pdfPage").max=source.pages;
  $("pdfTitle").textContent=source.name;
  $("pdfPages").textContent="/ "+source.pages;
  zoomPdf(1);
  showPdfPage(page);
  markPdfRegion(page,region);
 }catch(error){if(token===previewRequest)$("pdfStatus").textContent=error.message;}
}
$("pdfClose").onclick=()=>closePreview();
$("pdfExpand").onclick=()=>{
 const page=Number($("pdfPage").value);
 const expanded=$("pdfPreview").classList.toggle("expanded");
 $("pdfExpand").setAttribute("aria-pressed",String(expanded));
 const label=expanded?"Thu về":"Mở rộng PDF";
 $("pdfExpand").title=label;
 $("pdfExpand").setAttribute("aria-label",label);
 showPdfPage(page);
};
$("pdfPlus").onclick=()=>zoomPdf((preview?.zoom||1)*1.25);
$("pdfMinus").onclick=()=>zoomPdf((preview?.zoom||1)/1.25);
$("pdfViewport").addEventListener("wheel",event=>{
 if(!event.ctrlKey||!preview)return;
 event.preventDefault();
 zoomPdf(preview.zoom*(event.deltaY<0?1.25:0.8),event);
},{passive:false});
$("pdfPage").onchange=()=>showPdfPage(Number($("pdfPage").value));

document.addEventListener("keydown",event=>{
 if(event.key==="Escape"&&!$("pdfPreview").hidden)closePreview();
});

