"use strict";
// Dev mode: model choice per pipeline stage, saved for the next tasks.
// Dev mode: chọn model cho từng công đoạn, lưu cho các tác vụ tiếp theo.
const pipelineSettings=$("pipelineModelSettings"), pipelineModels=$("pipelineModels"),
 pipelineModelStatus=$("pipelineModelStatus");
const modelHeaders={"X-RAG":"1","X-RAG-Dev":"1","Content-Type":"application/json"};
async function loadPipelineModels(){
 pipelineModels.replaceChildren();
 pipelineModelStatus.textContent="Đang đọc cấu hình công đoạn…";
 try{
  const result=await api("/api/dev/pipeline-models",{headers:modelHeaders});
  for(const [stage,info] of Object.entries(result.stages)){
   const label=element("label",info.label,"pipeline-model");
   const select=element("select");
   for(const item of info.options)select.add(new Option(item.label,item.id));
   if(!info.options.some(option=>option.id===info.selected)){
    const unavailable=new Option(info.selected+" · chưa khả dụng",info.selected);
    unavailable.disabled=true;
    select.add(unavailable);
   }
   select.value=info.selected;
   select.id="pipelineModel-"+stage;
   const locked=stage==="embedding" && result.embedding_locked;
   select.disabled=locked;
   if(locked){
    const hint=element("small","Kho đang có tài liệu. Chọn embedding khác khi dùng kho trống.");
    hint.id="embeddingLock";
    select.setAttribute("aria-describedby",hint.id);
    label.append(select,hint);
   }else label.append(select);
   select.onchange=async()=>{
    select.disabled=true;
    try{
     const saved=await api("/api/dev/pipeline-models",{method:"POST",headers:modelHeaders,
      body:JSON.stringify({stage,value:select.value})});
     info.selected=saved.selected;
     pipelineModelStatus.textContent="Đã lưu cho các tác vụ tiếp theo.";
    }catch(error){
     select.value=info.selected;
     pipelineModelStatus.textContent=error.message;
    }finally{select.disabled=false;}
   };
   pipelineModels.append(label);
  }
  pipelineModelStatus.textContent="";
 }catch(error){pipelineModelStatus.textContent=error.message;}
}
pipelineSettings.ontoggle=()=>{if(pipelineSettings.open && dev.checked)loadPipelineModels();};
