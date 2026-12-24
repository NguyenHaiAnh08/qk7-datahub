"use strict";
// Wrong-answer reports: a button under each answer, and sending the stored reports.
// Báo cáo trả lời sai: nút dưới mỗi câu trả lời và gửi các báo cáo đã lưu.
paths.flag="M5 21V4 M5 4h12l-2.5 4 2.5 4H5";
const feedbackSettings=$("feedbackSettings");

// Report button for one answer; enabled once the answer is ready. / Nút báo cáo cho một câu trả lời; bật khi trả lời xong.
function reportButton(turn){
 const button=element("button",undefined,"report-message reader-button");
 button.type="button";
 button.disabled=true;
 button.title="Báo trả lời sai";
 button.setAttribute("aria-label","Báo trả lời sai");
 drawIcon(button,"flag");
 button.onclick=()=>openReport(turn,button);
 return button;
}

// Inline form with an optional note. / Biểu mẫu tại chỗ với ghi chú tùy chọn.
function openReport(turn,button){
 const open=turn.querySelector(".report-form");
 if(open){open.querySelector("textarea").focus();return;}
 const form=element("form",undefined,"report-form");
 const note=element("textarea");
 note.rows=2;note.maxLength=2000;
 note.placeholder="Chỗ nào chưa đúng hoặc còn thiếu? (không bắt buộc)";
 note.setAttribute("aria-label","Mô tả chỗ trả lời sai");
 const cancel=element("button","Hủy","outline");cancel.type="button";
 const send=element("button","Gửi báo cáo","primary");send.type="submit";
 const status=element("p",undefined,"report-status");status.setAttribute("role","status");
 const actions=element("div",undefined,"report-actions");
 actions.append(cancel,send);
 form.append(note,actions,status);
 turn.append(form);
 note.focus({preventScroll:true});
 // Bring the form into the chat view, e.g. on a narrow screen. / Đưa biểu mẫu vào vùng nhìn của khung chat, ví dụ trên màn hình hẹp.
 form.scrollIntoView({block:"nearest"});
 cancel.onclick=()=>{form.remove();button.focus({preventScroll:true});};
 form.onsubmit=async event=>{
  event.preventDefault();send.disabled=true;status.textContent="Đang gửi…";
  try{
   await api("/api/feedback",{method:"POST",headers:{"X-RAG":"1","Content-Type":"application/json"},
    body:JSON.stringify({job:button.dataset.job,note:note.value})});
   form.remove();
   button.classList.add("reported");
   button.title="Đã báo trả lời sai";
   button.setAttribute("aria-label","Đã báo trả lời sai");
   $("copyStatus").textContent="Đã ghi nhận báo cáo trả lời sai.";
   refreshFeedback();
  }catch(error){status.textContent=error.message;send.disabled=false;}
 };
}

// Reports are sent to a public repository, so sending needs an explicit confirmation.
// Báo cáo được gửi lên kho công khai nên phải hỏi xác nhận trước khi gửi.
let feedbackState=null, feedbackTimer=0;

function feedbackText(state){
 if(state.state==="sending")return state.message||"Đang gửi báo cáo…";
 let text=state.message||(state.state==="sent"?"Đã gửi báo cáo."
  :state.state==="error"?"Không gửi được báo cáo"+(state.error?" ("+state.error+")":"")+"."
  :state.total?state.total+" báo cáo đã lưu, "+state.unsent+" chưa gửi.":"Chưa có báo cáo nào.");
 // A failed send (e.g. no permission) keeps the file here; say where it is.
 // Gửi hỏng (ví dụ chưa có quyền) thì tệp nằm lại máy; chỉ rõ chỗ.
 if(state.state==="error"&&state.file)text+=" Tệp: "+state.file;
 return text;
}

function showFeedback(state){
 feedbackState=state;
 $("feedbackStatus").textContent=feedbackText(state);
 $("feedbackStatus").dataset.state=state.state;
 $("exportFeedback").disabled=!state.can_send;
 clearTimeout(feedbackTimer);
 if(state.state==="sending")feedbackTimer=setTimeout(refreshFeedback,1000);
}

async function refreshFeedback(){
 if(readOnly||(!feedbackSettings.open&&feedbackState?.state!=="sending"))return;
 try{showFeedback(await api("/api/feedback/status"));}
 catch(error){
  $("feedbackStatus").textContent=error.message;
  if(feedbackState?.state==="sending")feedbackTimer=setTimeout(refreshFeedback,3000);
 }
}

async function exportFeedback(){
 const state=feedbackState;
 if(!state)return;
 const question="Gửi "+state.unsent+" báo cáo trả lời sai tới "+state.destination+"?\n\n"
  +"Đây là kho CÔNG KHAI: câu hỏi, câu trả lời, ghi chú và trích đoạn tài liệu trong báo cáo ai cũng xem được."
  +"\n\nNếu máy chưa có quyền gửi, tệp báo cáo được lưu tại máy.";
 if(!window.confirm(question))return;
 $("exportFeedback").disabled=true;
 $("feedbackStatus").textContent="Đang gửi báo cáo…";
 try{
  showFeedback(await api("/api/feedback/export",{method:"POST",
   headers:{"X-RAG":"1","Content-Type":"application/json"},body:JSON.stringify({confirm:true})}));
 }catch(error){$("feedbackStatus").textContent=error.message;$("exportFeedback").disabled=false;}
}

// Dev mode: download all reports as JSON Lines. / Dev mode: tải toàn bộ báo cáo dạng JSON Lines.
async function downloadFeedback(){
 const response=await fetch("/api/dev/feedback-export",{headers:modelHeaders});
 if(!response.ok){$("feedbackStatus").textContent="Không tải được tệp báo cáo.";return;}
 const name=(response.headers.get("Content-Disposition")||"").match(/filename="([^"]+)"/)?.[1]||"bao-cao-tra-loi-sai.jsonl";
 const url=URL.createObjectURL(await response.blob());
 const link=element("a");link.href=url;link.download=name;
 document.body.append(link);link.click();link.remove();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
 $("feedbackStatus").textContent="Đã tải "+name+".";
}

feedbackSettings.ontoggle=refreshFeedback;
$("exportFeedback").onclick=exportFeedback;
$("downloadFeedback").onclick=downloadFeedback;
