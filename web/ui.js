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
// Header logos flip every 2.5 s, every 0.6 s while answering (half the former speed). The unit name stays fixed.
// Logo header lật mỗi 2,5 giây, mỗi 0,6 giây khi đang trả lời (chậm bằng một nửa trước đây). Tên đơn vị đứng yên.
const brandFlip=(()=>{
 const box=$("brandFlip"), card=box.querySelector(".brandcard"), still=matchMedia("(prefers-reduced-motion: reduce)");
 let fast=false, turns=0, timer;
 function flip(){
  turns++;
  card.style.transform="rotateY("+turns*180+"deg)";
  // Restart the slight zoom on every flip. / Khởi động lại hiệu ứng phóng to nhẹ mỗi lần lật.
  box.classList.toggle("pop-a",turns%2===1);box.classList.toggle("pop-b",turns%2===0);
 }
 function schedule(){
  clearInterval(timer);box.classList.toggle("fast",fast);
  if(!still.matches)timer=setInterval(flip,fast?600:2500);
 }
 still.addEventListener("change",schedule);schedule();
 return {fast(on){if(on!==fast){fast=on;schedule();}}};
})();
function element(tag,text,cls){
 const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el;
}
const settings=$("settings"), openSettings=$("openSettings");
const answerModel=$("answerModel"), answerModelStatus=$("answerModelStatus");
// Dev model choices live in web/dev/ui-dev-models.js. / Chọn model Dev nằm ở web/dev/ui-dev-models.js.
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
let preferredTheme=uiPrefs.get("theme");
function applyTheme(dark){
 document.documentElement.dataset.theme=dark?"dark":"light";
 theme.checked=dark;
}
applyTheme(preferredTheme?preferredTheme==="dark":systemTheme.matches);
theme.onchange=()=>{
 preferredTheme=theme.checked?"dark":"light";
 applyTheme(theme.checked);
 uiPrefs.set("theme",preferredTheme);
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
  // Display text only; stage ids stay as the pipeline reports them. / Chỉ đổi chữ hiển thị, giữ nguyên mã bước.
  "FTS · Tìm theo từ khóa":"Đang tìm các đoạn khớp từ khóa…",
  "Trigram · Tìm gần đúng theo ký tự":"Đang tìm gần đúng theo cách viết…",
  "Xếp hạng theo cách viết gần":"Đang xếp thứ tự các kết quả gần đúng…",
  "HNSW · Tìm theo ngữ nghĩa":"Đang tìm các đoạn gần nghĩa với câu hỏi…",
  "HNSW · Tìm passage":"Đang tìm những câu sát với câu hỏi…",
  "RRF · Hợp nhất thứ hạng":"Đang gộp kết quả từ các cách tìm…",
  "BGE · Xếp hạng lại":"Đang sắp xếp các đoạn theo độ liên quan…",
  "BGE · Xếp hạng passage":"Đang chọn phần sát câu hỏi nhất…",
  "Chọn đoạn đại diện theo trang":"Đang chọn đoạn tiêu biểu của từng trang…",
  "Expand source context":"Đang lấy thêm phần liền trước và sau nguồn…",
  "Lắp ghép bằng chứng theo ngân sách token":"Đang ghép các nguồn để chuẩn bị trả lời…",
  "Truy xuất bổ sung":"Đang tìm thêm nguồn cho các ý còn thiếu…",
  "Xem lại câu báo thiếu":"Đang tìm lại cho phần chưa trả lời được…",
  "Xét nghĩa câu diễn đạt lại":"Đang kiểm tra câu diễn đạt lại có đúng ý nguồn…",
  "Kiểm người và đối tượng theo nguồn":"Đang kiểm tra đúng người, đúng đối tượng theo nguồn…",
  "Xem trước ý đã kiểm chứng":"Đang hiện trước các ý đã đối chiếu với nguồn…",
  "Thử lại vế còn thiếu":"Đang thử trả lời lại phần còn thiếu…",
  "Rà soát độ tin cậy nguồn":"Đang rà soát độ tin cậy của các nguồn được dẫn…",
  "Viết lại câu bị loại":"Đang viết lại câu chưa khớp nguồn…",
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
   // The panel may leave the window on every side; keep 60 px of its title bar reachable so it can be dragged back.
   // Cho phép kéo bảng ra ngoài cửa sổ ở mọi phía; chừa 60 px thanh tiêu đề để còn kéo về được.
   const keep=60;
   box.style.left=Math.max(keep-box.offsetWidth,Math.min(innerWidth-keep,event.clientX-dx))+"px";
   box.style.top=Math.max(0,Math.min(innerHeight-keep,event.clientY-dy))+"px";
  };
  bar.onlostpointercapture=()=>bar.onpointermove=null;
 };
}
const dev=$("devmode"), pendingReads=[];
const readOnly=document.documentElement.hasAttribute("data-readonly");
dev.checked=!readOnly&&uiPrefs.get("dev")==="true";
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
 uiPrefs.set("dev",dev.checked);
 if(!dev.checked)pendingReads.length=0;
 lastDocs="";
 drawPanel("chat");
};
// Dev metric panels live in web/dev/ui-dev-metrics.js. / Bảng thông số Dev nằm ở web/dev/ui-dev-metrics.js.
async function api(path,options){
 const response=await fetch(path,options);const value=await response.json();
 if(!response.ok)throw Error(value.error||"Không kết nối được");return value;
}
