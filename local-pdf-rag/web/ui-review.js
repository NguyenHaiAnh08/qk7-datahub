"use strict";
// Commit source choices immediately / Lưu xác minh ngay trong phiên hiện tại.
let reviewSession=null;
const sourceScore = score => Number(score) === 1 ? "100.00" : Math.min(99.99, Number(score)*100).toFixed(2);
async function sourceRequest(session,payload){
 return api("/api/documents/"+session.version+"/approve-source",{method:"POST",headers:{"X-RAG":"1","Content-Type":"application/json"},body:JSON.stringify({...payload,dev:$("devmode").checked})});
}
function disclosure(label,content){
 // Button-driven panel instead of <details> / Nút mở bảng phụ thay cho <details>.
 const wrap=element("div",undefined,"review-more"),toggle=element("button",label,"review-toggle"),panel=element("div",undefined,"review-panel");
 toggle.type="button";toggle.setAttribute("aria-expanded","false");panel.hidden=true;
 toggle.onclick=()=>{const open=toggle.getAttribute("aria-expanded")!=="true";toggle.setAttribute("aria-expanded",String(open));panel.hidden=!open;
  // Delay image decoding until opened / Chỉ tải ảnh khi mở.
  if(open&&!panel.childElementCount)panel.append(typeof content==="function"?content():content);};
 wrap.append(toggle,panel);return wrap;
}
function devMode(){return Boolean($("devmode")?.checked);}
function sourceCrop(session,card,boxes=[card.box],uniform=false){
 const wrapper=element("div",undefined,"source-crop"),caption=element("small","Ảnh gốc · Trang "+card.page);
 const canvases=boxes.map(()=>element("canvas"));wrapper.append(...canvases,caption);
 const image=new Image();
 image.onload=()=>{
  const w=image.naturalWidth,h=image.naturalHeight;
  boxes.forEach((box,i)=>{
   const canvas=canvases[i],b=box||[0,0,1,1];
   const x=Math.max(0,Math.floor(b[0]*w)-8),y=Math.max(0,Math.floor(b[1]*h)-8);
   const right=Math.min(w,Math.ceil(b[2]*w)+8),bottom=Math.min(h,Math.ceil(b[3]*h)+8);
   if(right<=x||bottom<=y){caption.textContent="Không có tọa độ hợp lệ; mở trang gốc.";return;}
   canvas.width=right-x;canvas.height=bottom-y;
   canvas.getContext("2d").drawImage(image,x,y,right-x,bottom-y,0,0,canvas.width,canvas.height);
  });
  // Same scale for every line so short words do not look huge. / Cùng tỉ lệ cho mọi dòng để từ ngắn không bị phóng to.
  if(uniform){const widest=Math.max(...canvases.map(c=>c.width));canvases.forEach(c=>{if(c.width)c.style.width=(c.width/widest*100)+"%";});}
 };
 image.onerror=()=>{caption.textContent="Không tải được ảnh vùng; mở trang gốc để đối chiếu.";};
 image.src="/api/preview/"+session.version+"/"+card.page;
 const full=element("a","Mở ảnh toàn trang","review-link");full.href=image.src;full.target="_blank";full.rel="noopener noreferrer";wrapper.append(full);
 return wrapper;
}
function sourceNav(session,delta){session.index=Math.max(0,Math.min(session.cards.length-1,session.index+delta));renderSourceCard(session);}
async function saveReviewChoice(session,card,decision){
 if(session.busy||session!==reviewSession)return;
 card.pendingDecision=decision;session.busy=true;renderSourceCard(session);
 try{
  const result=await sourceRequest(session,{action:"choose",page:card.page,index:card.index,signature:card.signature,confirmed:true,...decision});
  card.choice=decision;
  delete card.pendingDecision;
  // Same dispute elsewhere: apply the remembered choice and skip it. / Cùng chỗ khác biệt ở thẻ khác: áp dụng lựa chọn đã nhớ, bỏ qua thẻ đó.
  let same=0;
  for(const item of result.remembered||[]){
   const other=session.cards.find(c=>c.page===item.page&&c.index===item.index&&!c.choice);
   if(other){other.choice=item.choice;same++;}
  }
  const next=session.cards.findIndex((c,i)=>i>session.index&&!c.choice),first=session.cards.findIndex(c=>!c.choice);
  session.index=next>=0?next:first>=0?first:session.index;
  session.message=(result.resumed?"Đã lưu và tiếp tục xử lý trong phiên hiện tại.":"Đã lưu vùng đã xác minh.")+(same?` Đã tự áp dụng cho ${same} thẻ giống nhau.`:"");
  if(session.cards.every(c=>c.choice)){session.finished=true;session.message="Đã lưu tất cả vùng; đang xử lý trong phiên hiện tại.";}
  await docs();
 }catch(e){
  session.message="Chưa lưu: "+e.message;
  // Retry busy indexing without discarding edits / Tự thử lại khi đang lập chỉ mục, giữ nội dung đã sửa.
  if(/locked|busy|không đủ điều kiện xác minh/i.test(e.message)){
   session.message="Đang chờ xử lý trang trước để lưu lựa chọn này…";
   clearTimeout(session.retryTimer);
   session.retryTimer=setTimeout(()=>{if(session===reviewSession&&card.pendingDecision&&!session.busy)saveReviewChoice(session,card,card.pendingDecision);},2000);
  }
 }
 finally{session.busy=false;if(session===reviewSession)renderSourceCard(session);}
}
function enterKeys(field,submit){
 // Enter saves and moves on; Shift/Alt+Enter adds a line. / Enter lưu và sang tiếp; Shift/Alt+Enter xuống dòng.
 field.addEventListener("keydown",e=>{
  if(e.key!=="Enter"||e.isComposing||e.ctrlKey||e.metaKey)return;
  if(e.altKey){e.preventDefault();field.setRangeText("\n",field.selectionStart,field.selectionEnd,"end");field.dispatchEvent(new Event("input"));return;}
  if(!e.shiftKey){e.preventDefault();submit();}
 });
}
function segmentEditor(session,card,container){
 // Step through short disputed segments, never the whole region. / Duyệt từng đoạn ngắn khác nhau, không hiện cả vùng.
 const segments=card.focus?.segments||[],steps=segments.map((s,i)=>i).filter(i=>segments[i].differs);
 if(!steps.length||card.options?.length<1)return false;
 const values=segments.map(s=>s.variants[0]);let position=0;
 const slot=element("div",undefined,"review-word review-segment"),nav=element("div",undefined,"review-actions"),back=element("button","Đoạn trước","outline");
 back.type="button";nav.append(back);
 const save=()=>saveReviewChoice(session,card,{text:(segments[0].lead||"")+segments.map((s,i)=>values[i].trim()+s.gap).join("")});
 const advance=()=>{if(++position<steps.length)renderStep();else save();};
 function renderStep(){
  const i=steps[position],seg=segments[i];slot.replaceChildren();back.disabled=position===0||session.busy;
  slot.append(element("small",`Đoạn ${position+1}/${steps.length}`,"review-step"));
  slot.append(sourceCrop(session,card,seg.boxes.length?seg.boxes:[card.box],true));
  if(!seg.complete_geometry)slot.append(element("small","Ảnh đoạn có thể thiếu chữ; mở ảnh toàn trang nếu cần.","review-meta"));
  const choices=element("div",undefined,"review-word-choices"),buttons=[],field=element("textarea");
  field.value=values[i];field.disabled=session.busy;field.rows=3;field.setAttribute("aria-label",`Sửa đoạn ${position+1}`);
  const unique=[...new Set(seg.variants.filter(Boolean))];
  for(const [j,text] of unique.entries()){
   const b=choiceButton(session,{text},card.options?.[seg.variants.indexOf(text)],j+1,null);
   b.setAttribute("aria-pressed",String(values[i]===text));b.onclick=()=>{values[i]=text;advance();};buttons.push(b);choices.append(b);
  }
  field.oninput=()=>{values[i]=field.value;};
  enterKeys(field,()=>{if(field.value.trim()){values[i]=field.value;advance();}});
  const hint=element("small","Enter: lưu và sang đoạn sau · Shift/Alt+Enter: xuống dòng","review-meta");
  slot.append(choices,field,hint);
  session.onKey=e=>{const k=Number(e.key);if(k>=1&&k<=buttons.length&&!buttons[k-1].disabled){e.preventDefault();buttons[k-1].click();}
   else if(e.key==="ArrowLeft"&&!back.disabled)back.click();};
  (buttons[0]||field).focus({preventScroll:true});
 }
 back.onclick=()=>{position--;renderStep();};
 renderStep();container.append(slot,nav);return true;
}
function tableEditor(session,card,container){
 const cells=card.cells||[],keys=new Set((card.focus?.cell_keys||[]).map(k=>k.join(":")));
 const values=new Map((card.choice?.cells||cells).map(c=>[c.row+":"+c.column,c.text]));
 let position=0;
 const shown=keys.size?cells.filter(c=>keys.has(c.row+":"+c.column)):cells;
 const slot=element("div",undefined,"review-cell");
 // Review one cell or clause at a time / Xác minh từng ô hoặc từng phần.
 function editor(){
  slot.replaceChildren();
  const c=shown[position];if(!c)return;
  slot.append(element("small",`Ô ${position+1}/${shown.length} · Hàng ${c.row+1}, cột ${c.column+1}`));
  if(c.box)slot.append(sourceCrop(session,card,[c.box]));
  const key=c.row+":"+c.column,original=values.get(key)||"";
  const parts=original.length>240?(original.match(/[^;.!?\n]+[;.!?\n]*\s*|[;.!?\n]+/g)||[original]):[original];
  const segments=parts.flatMap(p=>p.length>240?(p.match(/[\s\S]{1,160}(?:\s+|$)|\S+\s*/g)||[p]):[p]);
  let part=0;const field=element("textarea"),label=element("small"),confirm=element("button","Xác nhận và tiếp","primary");
  const render=()=>{field.value=segments[part].trim();label.textContent=`Phần ${part+1}/${segments.length}`;};
  field.setAttribute("aria-label",`Hàng ${c.row+1}, cột ${c.column+1}`);field.disabled=confirm.disabled=session.busy;
  const advance=()=>{const old=segments[part];segments[part]=(old.match(/^\s*/)?.[0]||"")+field.value+(old.trim()?old.match(/\s*$/)?.[0]||"":"");values.set(key,segments.join(""));if(++part<segments.length)render();else if(++position<shown.length)editor();else save();};
  confirm.onclick=advance;enterKeys(field,advance);
  render();slot.append(label,field,confirm);
 }
 const save=()=>saveReviewChoice(session,card,{cells:cells.map(c=>({row:c.row,column:c.column,text:values.get(c.row+":"+c.column)}))});
 editor();container.append(slot);
}
function fullTextEditor(session,card){
 const wrapper=element("div",undefined,"review-field"),id="reviewFullText"+card.index,label=element("label","Nguyên văn cả vùng"),custom=element("textarea");
 label.htmlFor=custom.id=id;custom.value=card.choice?.text??card.options?.[0]?.text??"";custom.disabled=session.busy;
 const apply=element("button","Lưu nội dung cả vùng","outline");apply.type="button";apply.disabled=session.busy||!custom.value.trim();
 custom.oninput=()=>apply.disabled=session.busy||!custom.value.trim();apply.onclick=()=>saveReviewChoice(session,card,{text:custom.value});
 enterKeys(custom,()=>{if(!apply.disabled)apply.click();});
 wrapper.append(label,custom,element("small","Enter: lưu và sang thẻ sau · Shift/Alt+Enter: xuống dòng","review-meta"),apply);return wrapper;
}
function choiceButton(session,variant,option,key,hint){
 // One large target per reading; key hint and memory badge sit outside the snippet.
 // Mỗi bản đọc là một nút lớn; phím tắt và nhãn ghi nhớ nằm ngoài đoạn chữ.
 const b=element("button",undefined,"review-choice");b.type="button";b.disabled=session.busy;
 const top=element("span",undefined,"review-choice-top");top.append(element("kbd",String(key)));
 if(hint)top.append(element("span",hint.count>1?`Đã chọn ${hint.count} lần`:"Đã chọn trước đây","review-badge"));
 if(devMode()&&option)top.append(element("small",`${sourceScore(option.score)}/100 · ${option.engine}`,"review-meta"));
 const snippet=element("span",undefined,"review-snippet");
 if(variant.before)snippet.append(document.createTextNode(variant.before+" "));
 snippet.append(element("strong",variant.text||"[không có chữ]"));
 if(variant.after)snippet.append(document.createTextNode(" "+variant.after));
 b.append(top,snippet);return b;
}
function focusedTextEditor(session,card,container){
 const focus=card.focus||{},options=card.options||[],hunks=focus.hunks||[];
 if(hunks.length&&focus.hunks_editable){
  const edits=hunks.map(()=>null),picked=hunks.map(()=>null);
  let position=0;const slot=element("div",undefined,"review-word");
  const nav=element("div",undefined,"review-actions"),back=element("button","Từ trước","outline"),next=element("button","Từ sau","outline");
  const apply=element("button","Lưu và sang thẻ sau","primary");back.type=next.type=apply.type="button";nav.append(back,next,apply);
  const refresh=()=>{apply.disabled=session.busy||edits.some(v=>v===null);};
  function renderWord(){
   const i=position,h=hunks[i],hint=h.suggestion;slot.replaceChildren();
   back.disabled=i===0||session.busy;next.disabled=i===hunks.length-1||session.busy;refresh();
   slot.append(element("small",`Vị trí ${i+1}/${hunks.length}`,"review-step"));
   if(h.boxes?.length)slot.append(sourceCrop(session,card,h.boxes));
   else slot.append(element("p","Chưa có ảnh từ chính xác. Mở cả vùng bên dưới để đối chiếu.","review-status warn"));
   const choices=element("div",undefined,"review-word-choices"),buttons=[];
   const field=element("div",undefined,"review-field"),label=element("label","Từ khác"),input=element("input"),id=`reviewWord${card.index}-${i}`;
   label.htmlFor=input.id=id;input.type="text";input.disabled=session.busy;input.autocomplete="off";
   input.setAttribute("aria-label",`Từ cần xác minh ${i+1}`);input.value=picked[i]===-1?edits[i]:"";
   const set=(text,index)=>{edits[i]=text;picked[i]=index;buttons.forEach((b,j)=>b.setAttribute("aria-pressed",String(j===index)));refresh();};
   // Both real readings stay visible / Luôn hiện cả hai bản đọc thật.
   for(const [j,v] of h.variants.entries()){
    const b=choiceButton(session,v,options[j],j+1,hint&&hint.text===v.text?hint:null);
    b.setAttribute("aria-pressed",String(picked[i]===j));b.onclick=()=>{set(v.text,j);advance();};buttons.push(b);choices.append(b);
   }
   input.oninput=()=>input.value.trim()?set(input.value,-1):set(null,null);
   input.onkeydown=e=>{if(e.key==="Enter"&&!e.isComposing&&input.value.trim()){e.preventDefault();set(input.value,-1);advance();}};
   field.append(label,input);slot.append(choices,field);
   // Keys 1/2 pick, arrows move between words / Phím 1/2 để chọn, mũi tên để chuyển từ.
   session.onKey=e=>{const k=Number(e.key);if(k>=1&&k<=buttons.length&&!buttons[k-1].disabled){e.preventDefault();buttons[k-1].click();}
    else if(e.key==="ArrowLeft"&&!back.disabled)back.click();else if(e.key==="ArrowRight"&&!next.disabled)next.click();};
   (buttons.find(b=>b.querySelector(".review-badge"))||buttons[picked[i]]||buttons[0])?.focus({preventScroll:true});
  }
  back.onclick=()=>{position--;renderWord();};next.onclick=()=>{position++;renderWord();};
  const advance=()=>{if(position<hunks.length-1){position++;renderWord();}else if(!edits.some(v=>v===null))apply.onclick();};
  apply.onclick=()=>{
   // Keep the exact whole reading if every word picks the same candidate. / Giữ nguyên bản đọc nếu mọi vị trí chọn cùng một phương án.
   const j=picked[0];
   const text=j>=0&&picked.every(v=>v===j)?options[j].text:hunks.map((h,i)=>h.fixed_before+(edits[i]?(h.prefix||"")+edits[i]+(h.suffix||""):"")+(h.fixed_after||"")).join("");
   // Per-word answers feed the verified-word memory / Từng từ đã chọn được lưu vào kho từ đã xác minh.
   if(text.trim())saveReviewChoice(session,card,{text,words:edits.map((t,i)=>({hunk:i,text:t}))});
  };
  renderWord();container.append(slot,nav);
  return true;
 }
 // Long regions go segment by segment / Vùng dài được duyệt theo từng đoạn ngắn.
 if(segmentEditor(session,card,container))return true;
 // Structural conflicts are never reduced to a guessed word. / Không tự cắt từ khi lỗi cấu trúc.
 const choices=element("div",undefined,"review-word-choices"),buttons=[];
 for(const [i,option] of options.entries()){
  const snippets=focus.options?.[i]||[];
  const b=choiceButton(session,{text:snippets.length?snippets.map(v=>v||"[không có chữ]").join(" … "):option.text},option,i+1,null);
  b.onclick=()=>saveReviewChoice(session,card,{text:option.text});buttons.push(b);choices.append(b);
 }
 session.onKey=e=>{const k=Number(e.key);if(k>=1&&k<=buttons.length&&!buttons[k-1].disabled){e.preventDefault();buttons[k-1].click();}};
 if(options.length)container.append(choices);
 return false;
}
function cardHeader(session,card,done,total){
 // Position, page and a thin progress bar only / Chỉ vị trí, trang và thanh tiến độ mảnh.
 const head=element("div",undefined,"review-head"),title=element("div",undefined,"review-title");
 title.append(element("strong",`Thẻ ${session.index+1}/${total}`),element("span",`Trang ${card.page}`,"review-meta"));
 if(devMode()&&(card.severity||card.code))title.append(element("span",[card.severity,card.code].filter(Boolean).join(" "),"review-code"));
 const bar=element("div",undefined,"review-progress"),fill=element("span");
 bar.setAttribute("role","progressbar");bar.setAttribute("aria-label",`Đã lưu ${done}/${total} vùng`);
 bar.setAttribute("aria-valuemin","0");bar.setAttribute("aria-valuemax",String(total));bar.setAttribute("aria-valuenow",String(done));
 fill.style.width=(total?done/total*100:0)+"%";bar.append(fill);
 head.append(title,bar);
 if(session.automatic)head.append(element("small",`Đã ẩn ${session.automatic} vùng tự động chọn.`,"review-meta"));
 return head;
}
function renderSourceCard(session){
 if(session!==reviewSession)return;
 const rows=$("sourceReviewRows"),done=session.cards.filter(c=>c.choice).length,total=session.cards.length;
 rows.replaceChildren();session.onKey=null;
 if(!total||session.finished){
  rows.append(element("p",session.message||"Không còn vùng cần xác minh; tiếp tục xử lý trong phiên hiện tại.","review-status ok"));
  if(session.automatic)rows.append(element("small",`Đã ẩn ${session.automatic} vùng tự động chọn.`,"review-meta"));
  return;
 }
 const card=session.cards[session.index],node=element("section",undefined,"review-card review-stack");
 node.append(cardHeader(session,card,done,total));
 if(card.structural_warning)node.append(element("p","Cần xác minh cấu trúc vùng hoặc ô bảng.","review-status warn"));
 if(card.choice)node.append(element("p","Đã lưu lựa chọn cho vùng này; có thể chọn lại.","review-status ok"));
 if(devMode()&&card.retry_status)node.append(element("small",`Đọc lại OCR: ${card.retry_status}`,"review-meta"));
 let localized=false;
 if(card.pendingDecision){
  const retry=element("button","Thử lưu lại","primary");retry.type="button";retry.disabled=session.busy;
  retry.onclick=()=>saveReviewChoice(session,card,card.pendingDecision);node.append(retry);
 }else if(card.cells?.length)tableEditor(session,card,node);
 else{
  // Without word positions the whole region image must be in view. / Không định vị được từ thì phải thấy ảnh cả vùng.
  const body=element("div",undefined,"review-body");localized=focusedTextEditor(session,card,body);
  if(!localized)node.append(sourceCrop(session,card));
  node.append(body);
 }
 // Rare actions stay behind one toggle / Thao tác ít dùng nằm sau một nút.
 if(!card.cells?.length&&!card.pendingDecision){
  node.append(disclosure("Xem cả vùng và sửa tay",()=>{
   const panel=element("div",undefined,"review-stack-tight");
   if(localized)panel.append(sourceCrop(session,card));
   panel.append(fullTextEditor(session,card));
   if(card.image_only){const image=element("button","Vùng không có chữ cần lập chỉ mục","outline");image.type="button";image.disabled=session.busy;image.onclick=()=>saveReviewChoice(session,card,{image_only:true});panel.append(image);}
   return panel;
  }));
 }
 const nav=element("div",undefined,"review-nav");
 for(const [label,delta] of [["Thẻ trước",-1],["Bỏ qua",1]]){const b=element("button",label,"outline");b.type="button";b.disabled=session.busy||(delta<0?session.index===0:session.index===total-1);b.onclick=()=>sourceNav(session,delta);nav.append(b);}
 const status=element("p",session.busy?"Đang lưu…":session.message||"","review-live");status.setAttribute("aria-live","polite");
 rows.append(node,nav,status);
}
async function openSourceReview(job){
 const dialog=$("sourceReview"),rows=$("sourceReviewRows");
 const session={version:job.id.slice(4),cards:[],index:0,busy:false,message:"",automatic:0};reviewSession=session;
 rows.replaceChildren(element("p","Đang đọc phiếu xác minh…","review-meta"));if(!dialog.open)dialog.showModal();
 $("closeSourceReview").onclick=()=>{dialog.close();};dialog.onclose=()=>{if(reviewSession===session)reviewSession=null;};dialog.oncancel=null;
 // Shortcuts never fire while typing / Phím tắt không chạy khi đang gõ.
 dialog.onkeydown=e=>{if(reviewSession&&!/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)&&!e.ctrlKey&&!e.metaKey&&!e.altKey)reviewSession.onKey?.(e);};
 try{const data=await sourceRequest(session,{action:"cards"});if(session!==reviewSession)return;
  // Cards resolved by rules or by verified-word memory are hidden / Ẩn vùng đã tự chọn bằng quy tắc hoặc kho từ đã xác minh.
  const all=data.cards||[],resolved=c=>c.choice?.auto_score!=null||c.choice?.memory!=null;
  session.automatic=all.filter(resolved).length;
  session.cards=all.filter(c=>!resolved(c));session.index=Math.max(0,session.cards.findIndex(c=>!c.choice));renderSourceCard(session);}
 catch(e){if(session===reviewSession)rows.replaceChildren(element("p",e.message,"review-status err"));}
}
