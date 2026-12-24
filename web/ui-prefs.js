"use strict";
// Interface preferences: theme, Dev mode and pane split. The server keeps them in settings.json.
// Tùy chọn giao diện: sáng/tối, Dev mode và tỉ lệ khung. Máy chủ lưu trong settings.json.
// Loaded without defer in <head> so the theme is set before the first paint.
// Nạp không defer trong <head> để chế độ tối được áp trước lần vẽ đầu tiên.
const uiPrefs=(()=>{
 const root=document.documentElement;
 const local={theme:"rag-theme",dev:"ragDevMode",pane_split:"ragPaneSplit"};
 const attributes={theme:"prefTheme",dev:"prefDev",pane_split:"prefPaneSplit"};
 // LAN readers keep choices in their own browser only. / Người đọc qua LAN chỉ lưu ở trình duyệt của họ.
 const readOnly=root.hasAttribute("data-readonly");
 let queue=Promise.resolve();
 function get(key){
  const saved=root.dataset[attributes[key]];
  if(saved!==undefined)return saved;
  try{return localStorage.getItem(local[key]);}catch(error){return null;}
 }
 // One retry: the file may be open for reading at that moment. / Thử lại một lần: tệp có thể đang được đọc.
 async function post(body){
  for(let attempt=0;attempt<2;attempt++){
   if(attempt)await new Promise(done=>setTimeout(done,250));
   try{
    const response=await fetch("/api/settings/ui",{method:"POST",headers:{"X-RAG":"1","Content-Type":"application/json"},body});
    if(response.ok)return true;
   }catch(error){}
  }
  return false;
 }
 function set(key,value){
  root.dataset[attributes[key]]=String(value);
  try{localStorage.setItem(local[key],String(value));}catch(error){}
  if(readOnly)return queue;
  // Send in order so the last choice wins. / Gửi theo thứ tự để lựa chọn cuối cùng được giữ.
  queue=queue.then(async()=>{
   const saved=await post(JSON.stringify({[key]:value}));
   const status=document.getElementById("prefsStatus");
   if(status)status.textContent=saved?"":"Không lưu được tùy chọn. Hãy thử lại.";
  });
  return queue;
 }
 const theme=get("theme");
 root.dataset.theme=theme==="dark"||theme==="light"?theme:matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";
 return {get,set};
})();
if(typeof module!=="undefined")module.exports=uiPrefs;
