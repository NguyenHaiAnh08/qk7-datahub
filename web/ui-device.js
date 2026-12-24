"use strict";
// Device tier (Light / Pro / Pro Max): first-run notice and the Settings section.
// The server owns detection and storage; this file only shows the result and sends the user's choice.
// Mức cấu hình thiết bị (Light / Pro / Pro Max): thông báo lần đầu và mục trong Cài đặt.
// Máy chủ nhận diện và lưu; tệp này chỉ hiển thị kết quả và gửi lựa chọn của người dùng.
const DeviceTier=(()=>{
 // Product tiers, lowest first. "light" here is the product tier, not the internal profile `light`.
 // Mức sản phẩm, từ thấp lên cao. "light" ở đây là mức sản phẩm, không phải hồ sơ nội bộ `light`.
 const ORDER=["light","pro","pro_max"];
 const LABEL={light:"Light",pro:"Pro",pro_max:"Pro Max"};
 const MEANING={
  light:"Máy chạy bằng CPU, không dùng GPU. Mọi tính năng vẫn dùng được, nhưng tác vụ có thể lâu hơn khoảng 50%.",
  pro:"Máy dùng GPU NVIDIA để nạp tài liệu và trả lời ở tốc độ chuẩn.",
  pro_max:"Máy có GPU và bộ nhớ lớn, xử lý được nhiều việc song song hơn ở tốc độ chuẩn."
 };
 const MINIMUM="CPU 6 nhân / 8 luồng, RAM 16 GB";
 // Server codes in plain Vietnamese. below_minimum, above_detected and manual_not_effective are handled separately.
 // Mã của máy chủ viết thành lời. below_minimum, above_detected, manual_not_effective xử lý riêng.
 const WARNINGS={
  gpu_below_4gb:"GPU NVIDIA dưới 4 GB VRAM nên không được dùng.",
  multiple_gpus:"Máy có nhiều GPU NVIDIA."
 };
 const REASONS={
  gpu_probe_timeout:"kiểm tra GPU quá thời gian chờ",
  gpu_driver_error:"lỗi driver GPU",
  settings_unreadable:"không đọc được tệp cài đặt",
  settings_write_failed:"không ghi được tệp cài đặt"
 };

 // Accept "pro_max", "Pro Max", "pro-max"; anything else is unknown.
 // Nhận "pro_max", "Pro Max", "pro-max"; giá trị khác coi như không xác định.
 function tierId(value){
  if(typeof value!=="string")return null;
  const id=value.trim().toLowerCase().replace(/[\s-]+/g,"_");
  return ORDER.includes(id)?id:null;
 }
 function number(value){
  const n=Number(value);
  return Number.isFinite(n)&&n>0?n:null;
 }
 function gb(value){
  return value.toLocaleString("vi-VN",{maximumFractionDigits:1})+" GB";
 }
 function text(value){return typeof value==="string"?value.trim():"";}
 function reasonText(code){
  if(!code)return "";
  return REASONS[code]||(code.startsWith("detect_error")?"lỗi khi nhận diện":code);
 }
 // {physical_cores, logical_cpus, ram_gb, vram_mib} of a tier as one phrase. / Ngưỡng của một mức viết thành một cụm.
 function minimumText(value){
  if(!value||typeof value!=="object")return text(value);
  const cores=number(value.physical_cores), threads=number(value.logical_cpus);
  const ram=number(value.ram_gb), vram=number(value.vram_mib);
  return [vram&&"GPU NVIDIA "+gb(vram/1024)+" VRAM",cores&&threads&&"CPU "+cores+" nhân / "+threads+" luồng",
   ram&&"RAM "+gb(ram)].filter(Boolean).join(", ");
 }

 // Unknown codes are ignored rather than shown raw. / Mã lạ thì bỏ qua, không hiện chữ kỹ thuật.
 function readWarnings(list){
  const codes=new Set((Array.isArray(list)?list:[]).map(text));
  return {
   belowMinimum:codes.has("below_minimum"),
   aboveDetected:codes.has("above_detected"),
   messages:Object.keys(WARNINGS).filter(code=>codes.has(code)).map(code=>WARNINGS[code])
  };
 }

 // Map the approved GET /api/settings/device payload to one shape; a renamed field touches only this function.
 // Chuyển dữ liệu GET /api/settings/device đã duyệt về một dạng; đổi tên trường chỉ phải sửa hàm này.
 function normalize(raw){
  const data=raw&&typeof raw==="object"?raw:{};
  const specs=data.specs&&typeof data.specs==="object"?data.specs:{};
  const labels={...LABEL}, minimum={light:MINIMUM};
  for(const tier of Array.isArray(data.tiers)?data.tiers:[]){
   const id=tierId(tier&&tier.id);
   if(id&&text(tier.label))labels[id]=text(tier.label);
   const need=id&&minimumText(tier.minimum);
   if(need)minimum[id]=need;
  }
  const degraded=data.status==="degraded";
  const detected=degraded?"light":tierId(data.detected_tier)||"light";
  const manual=tierId(data.manual_tier);
  const source=["env","manual","auto"].includes(data.source)?data.source:(manual?"manual":"auto");
  const warnings=readWarnings(data.warnings);
  const tier=tierId(data.tier)||manual||detected;
  return {
   tier, detected, manual, source, labels, minimum, degraded,
   reason:reasonText(text(data.reason)),
   cores:number(specs.physical_cores), threads:number(specs.logical_cpus), ramGb:number(specs.ram_gb),
   gpus:(Array.isArray(specs.gpus)?specs.gpus:[])
    .filter(gpu=>gpu&&typeof gpu==="object")
    .map(gpu=>({name:text(gpu.name)||"GPU NVIDIA",vramGb:number(gpu.vram_mib)&&number(gpu.vram_mib)/1024})),
   belowMinimum:warnings.belowMinimum,
   aboveDetected:warnings.aboveDetected||(source==="manual"&&above(manual,detected)),
   messages:warnings.messages,
   // The server remembers whether the notice was seen: the desktop window forgets browser storage between runs.
   // Máy chủ nhớ đã xem thông báo chưa: cửa sổ desktop không giữ bộ nhớ trình duyệt giữa các lần mở.
   noticePending:data.notice_pending===true
  };
 }

 // One line per component, in plain Vietnamese. / Mỗi thành phần một dòng, viết dễ hiểu.
 function specLines(device){
  const gpus=device.gpus.map(gpu=>"GPU: "+gpu.name+(gpu.vramGb?" · "+gb(gpu.vramGb)+" VRAM":""));
  return ["CPU: "+(device.cores&&device.threads?device.cores+" nhân / "+device.threads+" luồng":"không đọc được"),
   "RAM: "+(device.ramGb?gb(device.ramGb):"không đọc được"),
   ...(gpus.length?gpus:["GPU: không có GPU NVIDIA dùng được"])];
 }
 function above(tier,detected){
  return ORDER.indexOf(tierId(tier))>ORDER.indexOf(tierId(detected));
 }
 function title(device){return "Máy của bạn: mức "+device.labels[device.detected];}
 // Warnings in order of importance; each is one sentence. / Cảnh báo theo mức quan trọng; mỗi cảnh báo một câu.
 function notes(device,withChoice){
  const list=[];
  if(device.degraded)list.push("Không nhận diện được phần cứng"+(device.reason?" ("+device.reason+")":"")
   +". Ứng dụng tạm dùng mức "+device.labels.light+".");
  if(device.belowMinimum)list.push("Máy dưới cấu hình tối thiểu ("+device.minimum.light
   +"). Ứng dụng vẫn chạy ở mức "+device.labels.light+" nhưng có thể rất chậm hoặc thiếu bộ nhớ.");
  if(withChoice&&device.aboveDetected&&device.source==="manual"&&device.manual)list.push("Mức "+device.labels[device.manual]
   +" cao hơn mức máy đạt ("+device.labels[device.detected]+"). Ứng dụng có thể thiếu bộ nhớ, chậm hẳn hoặc dừng giữa chừng.");
  return [...list,...device.messages];
 }
 function sourceText(device){
  const label=device.labels;
  if(device.source==="env")return "Đang dùng mức "+label[device.tier]+" do biến môi trường RAG_PROFILE đặt; lựa chọn trong Cài đặt chưa có hiệu lực.";
  if(device.source==="manual"&&device.manual)return "Đang dùng mức "+label[device.manual]+" (chọn tay). Máy tự nhận diện: "+label[device.detected]+".";
  return "Đang dùng mức "+label[device.tier]+(device.degraded?" (tạm thời, chưa nhận diện được).":" (tự nhận diện).");
 }
 return {ORDER,LABEL,MEANING,minimumText,tierId,normalize,specLines,above,title,notes,sourceText};
})();

if(typeof module!=="undefined")module.exports=DeviceTier;

if(typeof document!=="undefined")(()=>{
 const API="/api/settings/device";
 // Same headers as the other Settings POSTs. / Cùng header với các POST Cài đặt khác.
 const post={method:"POST",headers:{"X-RAG":"1","Content-Type":"application/json"}};
 const box=$("deviceSettings"), summary=$("deviceSummary"), specs=$("deviceSpecs"), pick=$("deviceTier");
 const redetect=$("redetectDevice"), status=$("deviceStatus"), risk=$("deviceRisk");
 const notice=$("deviceNotice");
 const readOnly=document.documentElement.hasAttribute("data-readonly");
 let device=null;

 function fillSpecs(list,current){
  list.replaceChildren(...DeviceTier.specLines(current).map(line=>element("li",line)));
 }
 function showNotes(node,lines){node.textContent=lines.join(" ");node.hidden=!lines.length;}
 function render(current){
  device=current;
  box.hidden=false;
  summary.textContent="· "+current.labels[current.tier];
  fillSpecs(specs,current);
  const auto=new Option("Tự động · "+current.labels[current.detected],"");
  pick.replaceChildren(auto,...DeviceTier.ORDER.map(id=>new Option(current.labels[id],id)));
  pick.value=current.manual||"";
  pick.disabled=redetect.disabled=false;
  showNotes(risk,DeviceTier.notes(current,true));
  status.textContent=DeviceTier.sourceText(current);
 }
 async function request(path,options){
  return DeviceTier.normalize(await api(path,options));
 }
 async function load(){
  try{render(await request(API));}
  catch(error){
   // Hide the section when the server has no device API yet. / Ẩn mục khi máy chủ chưa có API device.
   box.hidden=true;
   return null;
  }
  return device;
 }
 async function change(path,body,done){
  pick.disabled=redetect.disabled=true;
  status.textContent=body.manual_tier===undefined?"Đang nhận diện lại phần cứng…":"Đang lưu…";
  try{
   render(await request(path,{...post,body:JSON.stringify(body)}));
   status.textContent=done(device)+" Áp dụng từ câu hỏi tiếp theo.";
  }catch(error){
   if(device)render(device);
   status.textContent=error.message;
  }
 }

 // null returns to auto-detection. / null là quay về tự nhận diện.
 pick.onchange=()=>change(API,{manual_tier:pick.value||null},DeviceTier.sourceText);
 // Re-run detection; the manual choice is kept. / Nhận diện lại; giữ nguyên mức chọn tay.
 redetect.onclick=()=>{
  const before=device&&device.detected;
  change(API+"/redetect",{},current=>before&&before!==current.detected
   ?"Mức nhận diện đổi từ "+current.labels[before]+" sang "+current.labels[current.detected]+"."
   :"Đã nhận diện lại: mức "+current.labels[current.detected]+".");
 };
 openSettings.addEventListener("click",load);

 // First run after install or after a hardware change: the server sets notice_pending.
 // Lần đầu sau khi cài hoặc sau khi đổi phần cứng: máy chủ bật notice_pending.
 function showNotice(current){
  $("deviceNoticeTitle").textContent=DeviceTier.title(current);
  fillSpecs($("deviceNoticeSpecs"),current);
  $("deviceNoticeMeaning").textContent=DeviceTier.MEANING[current.detected];
  showNotes($("deviceNoticeWarning"),DeviceTier.notes(current,false));
  notice.showModal();
 }
 notice.addEventListener("close",()=>{
  // Acknowledge on any close (button or Esc) so the notice is shown only once.
  // Ghi nhận khi đóng bằng mọi cách (nút hoặc Esc) để thông báo chỉ hiện một lần.
  api(API+"/notice",{...post,body:"{}"}).catch(()=>{});
  if(notice.returnValue==="settings"){
   openSettings.click();
   box.open=true;
   pick.focus();
  }
 });
 if(!readOnly)load().then(current=>{if(current&&current.noticePending)showNotice(current);});
})();
