"use strict";
// Wrong-answer reports: a button under each answer and an export in Dev mode.
// Báo cáo trả lời sai: nút dưới mỗi câu trả lời và xuất tệp trong Dev mode.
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
   refreshFeedbackCount();
  }catch(error){status.textContent=error.message;send.disabled=false;}
 };
}

// Dev mode: how many reports are stored. / Dev mode: số báo cáo đã lưu.
async function refreshFeedbackCount(){
 if(!feedbackSettings||!feedbackSettings.open||!dev.checked)return;
 try{
  const {count}=await api("/api/dev/feedback",{headers:modelHeaders});
  $("feedbackStatus").textContent=count+" báo cáo đã lưu.";
  $("exportFeedback").disabled=!count;
 }catch(error){$("feedbackStatus").textContent=error.message;}
}

// Dev mode: download all reports as JSON Lines. / Dev mode: tải toàn bộ báo cáo dạng JSON Lines.
async function exportFeedback(){
 const response=await fetch("/api/dev/feedback-export",{headers:modelHeaders});
 if(!response.ok){$("feedbackStatus").textContent="Không xuất được báo cáo.";return;}
 const name=(response.headers.get("Content-Disposition")||"").match(/filename="([^"]+)"/)?.[1]||"bao-cao-tra-loi-sai.jsonl";
 const url=URL.createObjectURL(await response.blob());
 const link=element("a");link.href=url;link.download=name;
 document.body.append(link);link.click();link.remove();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
 $("feedbackStatus").textContent="Đã xuất "+name+".";
}

if(feedbackSettings){
 feedbackSettings.ontoggle=refreshFeedbackCount;
 $("exportFeedback").onclick=exportFeedback;
}
