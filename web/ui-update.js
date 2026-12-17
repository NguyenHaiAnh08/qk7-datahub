"use strict";
// Settings > Update: check GitHub releases on demand, download, restart to apply.
// Cài đặt > Cập nhật: kiểm tra bản phát hành GitHub khi bấm, tải về, khởi động lại để áp dụng.
const updateStatus=$("updateStatus"), updateAction=$("updateAction"), updateProgress=$("updateProgress");
const updateHeaders={"X-RAG":"1","Content-Type":"application/json"};
let updatePoll=null;

function megabytes(bytes){return (bytes/1048576).toFixed(1).replace(".",",")+" MB";}

// Show one state and pick what the button does next. / Hiển thị trạng thái và chọn việc nút làm tiếp.
function showUpdate(state){
 const info=state.info||{}, current="Phiên bản "+(info.current||state.current||"?");
 updateProgress.hidden=state.status!=="downloading";
 updateAction.disabled=["checking","downloading","restarting"].includes(state.status);
 let text=current, label="Kiểm tra cập nhật", next="check";
 if(state.status==="checking")text=current+" · Đang kiểm tra…";
 else if(state.status==="latest")text=current+" · Đây là bản mới nhất.";
 else if(state.status==="error")text=current+" · Không kiểm tra được ("+(state.error||"lỗi")+"). Kiểm tra kết nối mạng.";
 else if(state.status==="available"&&info.full_required){
  text=current+" · Có bản "+info.latest+", cần tải bộ cài đầy đủ.";label="Mở trang tải";next="open-page";
 }else if(state.status==="available"){
  text=current+" · Có bản "+info.latest+" ("+megabytes(info.package.size)+").";label="Tải và cập nhật";next="download";
 }else if(state.status==="downloading"){
  updateProgress.value=state.total?state.received/state.total:0;
  text="Đang tải bản "+info.latest+"… "+megabytes(state.received||0)+" / "+megabytes(state.total||0);label="Đang tải…";
 }else if(state.status==="ready"){
  text="Đã tải bản "+info.latest+". Ứng dụng sẽ đóng, cập nhật rồi tự mở lại.";label="Khởi động lại để cập nhật";next="apply";
 }else if(state.status==="restarting")text="Đang đóng ứng dụng để cập nhật…";
 updateStatus.textContent=text;
 updateAction.textContent=label;
 updateAction.dataset.next=next;
 clearTimeout(updatePoll);
 if(state.status==="downloading")updatePoll=setTimeout(refreshUpdate,700);
}

async function refreshUpdate(){
 try{showUpdate(await api("/api/update"));}catch(error){updateStatus.textContent=error.message;}
}

updateAction.onclick=async()=>{
 const next=updateAction.dataset.next||"check";
 if(next==="apply"&&!confirm("Đóng ứng dụng để cài bản cập nhật? Các tài liệu đang nạp sẽ tiếp tục khi mở lại."))return;
 updateAction.disabled=true;
 if(next==="check")showUpdate({status:"checking",current:updateStatus.textContent.replace(/^Phiên bản\s*/,"").split(" ·")[0]});
 try{showUpdate(await api("/api/update/"+next,{method:"POST",headers:updateHeaders,body:"{}"}));}
 catch(error){updateStatus.textContent=error.message;updateAction.disabled=false;}
};
$("updateSettings").addEventListener("toggle",event=>{if(event.target.open)refreshUpdate();});
refreshUpdate();
