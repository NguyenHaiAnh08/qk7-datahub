function sourceExcerpt(version, chunk){
 const details=element("details",undefined,"source-excerpt");
 const summary=element("summary","Xem nguyên văn");
 const quote=element("blockquote");
 quote.setAttribute("aria-live","polite");
 details.append(summary,quote);
 // Fetch excerpts on open and recheck each time / Tải trích đoạn và kiểm tra lại quyền xem mỗi lần mở.
 let request=0;
 details.addEventListener("toggle",async ()=>{
  const id=++request;
  if(!details.open)return;
  quote.textContent="Đang mở đoạn nguồn…";
  try{
   const value=await api("/api/evidence/"+version+"/"+chunk);
   if(id===request)quote.textContent=value.text;
  }catch(error){if(id===request)quote.textContent=error.message;}
 });
 return details;
}

function renderAnswer(reply, text){
 const marker="\nTài liệu đã dùng\n";
 const index=text.lastIndexOf(marker);
 const list=element("ol",undefined,"answer-sources");
 const targets=new Map();
 for(const line of (index<0?"":text.slice(index+marker.length)).trim().split("\n")){
  const match=line.match(/^\[(\d+)\] (.+)$/);
  if(!match)continue;
  const item=element("li");
  // "· vùng x0,y0,x1,y1": a block region drawn on the original page / Vùng khối được tô trên trang gốc.
  const source=/^(.*) · phiên bản (\d+) · trang ([\d, ]+)(?: · đoạn (\d+))?(?: · vùng ([\d.,]+))?$/.exec(match[2]);
  if(source){
   const region=source[5]?source[5].split(",").map(Number):null;
   const open=element("button",source[1],"source-open"+(region?" source-region":""));
   open.type="button";
   open.onclick=()=>openPreview(source[2],parseInt(source[3],10),region);
   item.append(open,document.createTextNode(" · trang "));
   source[3].split(",").forEach((value,i)=>{
    if(i)item.append(document.createTextNode(", "));
    const page=Number(value);
    const button=element("button",String(page),"source-open source-page");
    button.onclick=()=>openPreview(source[2],page,region);
    item.append(button);
   });
   if(source[4])item.append(sourceExcerpt(source[2],source[4]));
  }else item.textContent=match[2];
  item.value=Number(match[1]);
  item.tabIndex=-1;
  list.append(item);
  targets.set(match[1],item);
 }
 function inline(node,value){
  const pattern=/\[(\d+)\]|\*\*\*([^*]+)\*\*\*|\*\*(.+?)\*\*|__(.+?)__|\*([^*]+)\*|(?<!\w)_([^_]+)_(?!\w)|<u>(.*?)<\/u>/gi;
  let from=0;
  for(const match of value.matchAll(pattern)){
   node.append(document.createTextNode(value.slice(from,match.index)));
   const target=targets.get(match[1]);
   if(target){
    const button=element("button",match[0],"answer-citation");
    button.type="button";
    button.setAttribute("aria-label","Đến nguồn "+match[0]);
    button.onclick=()=>target.focus();
    node.append(button);
   }else if(match[1]){
    node.append(document.createTextNode(match[0]));
   }else{
    const tag=match[2]||match[3]||match[4]?"strong":match[7]?"u":"em";
    const styled=element(tag);
    const inner=match[2]?element("em"):styled;
    if(inner!==styled)styled.append(inner);
    inline(inner,match.slice(2).find(part=>part!==undefined));
    node.append(styled);
   }
   from=match.index+match[0].length;
  }
  node.append(document.createTextNode(value.slice(from)));
 }
 const prose=element("div",undefined,"answer-prose");
 const levels=[];
 let romanSection=false;
 for(const line of (index<0?text:text.slice(0,index)).trimEnd().split("\n")){
  const markdown=line.match(/^\s*(#{1,6})\s+(.+)/);
  const headingText=markdown?markdown[2]:line;
  const roman=/^[IVXLCDM]+\.\s+\S/.test(headingText);
  const subheading=(markdown||romanSection)&&/^\d+\.\s+\S/.test(headingText);
  if(markdown||roman||subheading){
   levels.length=0;
   if(roman)romanSection=true;
   else if(markdown&&!subheading&&markdown[1].length===1)romanSection=false;
   const rank=roman?3:subheading?4:Math.min(6,markdown[1].length+2);
   const heading=element("h"+rank);
   inline(heading,headingText);
   prose.append(heading);
   continue;
  }
  const bullet=line.match(/^([ \t]*)([-+*•]|\d+[.)]|[a-z][.)])\s+(.+)/i);
  if(bullet){
   const indent=bullet[1].replace(/\t/g,"  ").length;
   const type=/\d/.test(bullet[2])?"numeric":/[a-z]/i.test(bullet[2])?"alpha":"bullet";
   while(levels.length && levels.at(-1).indent>indent)levels.pop();
   if(levels.at(-1)?.indent===indent && levels.at(-1).type!==type)levels.pop();
   if(levels.at(-1)?.indent!==indent){
    const container=element(type==="bullet"?"ul":"ol");
    if(type==="alpha")container.type="a";
    (levels.at(-1)?.last||prose).append(container);
    levels.push({indent,type,container});
   }
   const level=levels.at(-1),item=element("li");
   if(type==="numeric")item.value=parseInt(bullet[2],10);
   if(type==="alpha")item.value=bullet[2].toLowerCase().charCodeAt(0)-96;
   inline(item,bullet[3]);
   level.container.append(item);
   level.last=item;
  }else if(line.trim()){
   levels.length=0;
   const paragraph=element("p");
   inline(paragraph,line.trim());
   prose.append(paragraph);
  }
 }
 reply.replaceChildren(prose);
 if(targets.size)reply.append(element("strong","Tài liệu đã dùng","answer-source-title"),list);
}

function answerTyper(reply){
 const segmenter = new Intl.Segmenter("vi",{granularity:"grapheme"});
 let target="", shown="", units=[], index=0, reserve=0, previous=0, speed=15, frame;
 function tick(now){
  if(!previous)previous=now;
  reserve+=Math.min(.25,(now-previous)/1000)*speed;
  previous=now;
  while(reserve>=1 && index<units.length){
   shown+=units[index++];
   reserve--;
  }
  if(index<units.length){
   // Keep streamed text stable; render citations/lists when complete / Giữ chữ đang truyền ổn định; dựng dẫn nguồn/danh sách khi nhận đủ.
   if(reply.textContent!==shown)reply.textContent=shown;
   frame=requestAnimationFrame(tick);
  }else{
   frame=undefined;previous=0;reserve=0;
   renderAnswer(reply,target);
   // Signer/recipient answers open the original page at once. / Câu trả lời khối ký, nơi nhận mở ngay trang gốc.
   reply.querySelector(".source-region")?.click();
  }
 }
 return {
  update(text, rate){
   speed=Math.max(15,Number(rate)||15);
   if(text===target)return;
   if(!text.startsWith(shown))shown="";
   target=text;
   const letters=Array.from(segmenter.segment(text.slice(shown.length)),x=>x.segment);
   units=[];
   for(let i=0;i<letters.length;i+=4)units.push(letters.slice(i,i+4).join(""));
   index=0;
   if(frame===undefined)frame=requestAnimationFrame(tick);
  },
  cancel(){if(frame!==undefined)cancelAnimationFrame(frame);}
 };
}

function messageWithCopy(text, user=false){
 const turn=element("div",undefined,"chat-turn"+(user?" user-turn":""));
 const message=element("div",text,"bubble"+(user?" user":""));
 const copy=element("button",undefined,"copy-message reader-button");
 copy.type="button";
 copy.disabled=!user;
 const label=user?"Sao chép câu hỏi":"Sao chép câu trả lời";
 copy.title=label;
 copy.setAttribute("aria-label",label);
 drawIcon(copy,"copy");
 copy.onclick=async()=>{
  const value=message.innerText;
  try{
   await navigator.clipboard.writeText(value);
  }catch{
   const field=element("textarea");
   field.value=value;
   field.style.position="fixed";
   field.style.opacity="0";
   document.body.append(field);
   field.select();
   try{
    if(!document.execCommand("copy"))throw Error("Trình duyệt từ chối sao chép.");
   }catch(error){$("copyStatus").textContent=error.message;return;}
   finally{field.remove();copy.focus({preventScroll:true});}
  }
  $("copyStatus").textContent="Đã sao chép tin nhắn.";
  copy.classList.add("copied");
  setTimeout(()=>copy.classList.remove("copied"),900);
 };
 // Actions row: copy, plus a wrong-answer report for answers. / Hàng thao tác: sao chép, thêm báo sai cho câu trả lời.
 const actions=element("div",undefined,"message-actions");
 const report=user?undefined:reportButton(turn);
 actions.append(copy,...(report?[report]:[]));
 turn.append(message,actions);
 $("messages").append(turn);
 return {message,copy,report};
}

for(const scroller of document.querySelectorAll(".pane-scroll > *")){
 const frame=scroller.parentElement;
 let pending=false;
 function refreshFade(){
  if(pending)return;
  pending=true;
  requestAnimationFrame(()=>{
   pending=false;
   const limit=scroller.scrollHeight-scroller.clientHeight;
   const opacity=distance=>Math.max(0,Math.min(1,(distance-1)/16));
   frame.style.setProperty("--fade-start",opacity(scroller.scrollTop));
   frame.style.setProperty("--fade-end",opacity(limit-scroller.scrollTop));
  });
 }
 scroller.addEventListener("scroll",refreshFade,{passive:true});
 new ResizeObserver(refreshFade).observe(scroller);
 new MutationObserver(refreshFade).observe(scroller,{childList:true,subtree:true,characterData:true});
 refreshFade();
}

let busy=false, current=null;
const send=document.querySelector(".send");
// While answering, the send button becomes a stop button. / Khi đang trả lời, nút gửi đổi thành nút dừng.
function sendMode(stop){
 send.classList.toggle("stop",stop);
 send.title=send.ariaLabel=stop?"Dừng trả lời":"Gửi câu hỏi";
 drawIcon(send.querySelector("[data-icon]"),stop?"stop":"arrow");
}
async function cancelQuestion(){
 if(!current)return;
 send.disabled=true;$("chatstatus").textContent="Đang dừng trả lời…";
 try{await api("/api/task/"+current+"/cancel",{method:"POST",headers:{"X-RAG":"1","Content-Type":"application/json"},body:"{}"});}
 catch(error){$("chatstatus").textContent=error.message;send.disabled=false;}
}
const session=sessionStorage.ragSession||(sessionStorage.ragSession=crypto.randomUUID());
$("suggest").onclick=()=>{$("question").value="Có bao nhiêu tài liệu?";$("question").focus();};
$("question").onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing){e.preventDefault();if(!busy)$("ask").requestSubmit();}};
$("ask").onsubmit=async e=>{
 e.preventDefault();
 if(busy){cancelQuestion();return;}
 const question=$("question").value.trim();if(!question)return;
 busy=true;send.disabled=true;$("welcome")?.remove();
 messageWithCopy(question,true);
 const {message:reply,copy,report}=messageWithCopy("Đang chuẩn bị trả lời…");
 const typing=answerTyper(reply);$("question").value="";$("chatstatus").textContent="Đang gửi câu hỏi…";
 const stopElapsed=startElapsed($("chatElapsed"));
 try{const {id}=await api("/api/chat",{method:"POST",headers:{"X-RAG":"1","Content-Type":"application/json"},body:JSON.stringify({question,session,dev:dev.checked})});
 current=id;sendMode(true);send.disabled=false;brandFlip.fast(true);
 let first=true;
 while(true){const job=await api("/api/task/"+id);tasks.chat.set(id,job);drawPanel("chat");
 if(first&&!panels.chat.box.hidden){panels.chat.select.value=id;drawPanel("chat");}first=false;
 if(job.text||job.error){
  typing.update(job.text||job.error,job.typing_rate);
  copy.disabled=!job.text;
 }
 else reply.textContent=taskMessage(job);
 $("chatstatus").textContent=taskMessage(job);
 if(job.status==="cancelled"){
  typing.cancel();
  // Keep what was already shown and mark it as stopped. / Giữ phần đã hiện và ghi chú đã dừng.
  if(!job.text)reply.textContent="Đã hủy câu hỏi.";
  else reply.append(element("small","(Đã dừng trả lời)","cancel-note"));
  copy.disabled=!job.text;report.disabled=true;
  break;
 }
 if(job.status==="ready"||job.status==="failed"){
  report.dataset.job=id;
  report.disabled=job.status!=="ready"||!job.text;
  if(dev.checked)panels.chat.show(id);
  break;
 }await new Promise(r=>setTimeout(r,350));}
 }catch(err){typing.cancel();reply.textContent=err.message;$("chatstatus").textContent="Không thể gửi câu hỏi hoặc nhận câu trả lời.";}
 finally{stopElapsed();busy=false;current=null;sendMode(false);brandFlip.fast(false);send.disabled=false;$("question").focus({preventScroll:true});}
};
async function models(){
 $("check").disabled=true;$("summary").textContent="Đang kiểm tra…";
 try{const list=await api("/api/models");$("models").className="chips";$("models").replaceChildren();
 for(const m of list){const tag=element("span",(m.ready?"✓ ":"○ ")+m.name,"chip"+(m.ready?" ok":""));tag.title=m.detail;tag.setAttribute("aria-label",m.name+" · "+m.detail);$("models").append(tag);}
 $("summary").textContent=list.filter(x=>x.ready).length+"/"+list.length+" sẵn sàng";
 }catch(e){$("summary").textContent=e.message;}finally{$("check").disabled=false;}
}
let resetChallenge=null;
function resetFields(){
 const phase=resetChallenge?2:1;
 $("resetInstruction").textContent="Lần "+phase+"/2. Nhập đúng XÁC NHẬN XÓA";
 $("confirmReset").textContent=phase===1?"Tiếp tục":"Xóa dữ liệu";
 $("resetPhrase").value="";
 $("resetError").textContent="";
 $("resetPhrase").focus();
}
$("resetData").onclick=()=>{
 if(!dev.checked)return;
 resetChallenge=null;
 $("resetDialog").showModal();
 resetFields();
};
$("cancelReset").onclick=()=>$("resetDialog").close();
$("resetForm").onsubmit=async event=>{
 event.preventDefault();
 if($("resetPhrase").value!=="XÁC NHẬN XÓA"){
  $("resetError").textContent="Cụm từ xác nhận chưa chính xác.";
  return;
 }
 const body={phrase:$("resetPhrase").value};
 if(resetChallenge)body.challenge=resetChallenge;
 $("confirmReset").disabled=true;
 try{
  const result=await api("/api/dev/reset",{method:"POST",headers:{"X-RAG":"1","X-RAG-Dev":dev.checked?"1":"0"},body:JSON.stringify(body)});
  if(result.challenge){
   resetChallenge=result.challenge;
   resetFields();
   return;
  }
  // Reload to clear answers, popups and old corpus IDs / Tải lại để xóa đáp án, popup và ID của kho cũ.
  location.reload();
 }catch(error){
  resetChallenge=null;
  resetFields();
  $("resetError").textContent=error.message;
 }finally{$("confirmReset").disabled=false;}
};

$("check").onclick=models;showDevTools();
