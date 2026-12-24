"use strict";
// Merge overlapping Gantt intervals / Gộp khoảng Gantt chồng nhau, không cộng trùng lượt model lồng nhau.
const mainStages=[
 ["intake","Tiếp nhận / xếp hàng",["Tiếp nhận và xếp hàng"]],
 ["cpu","Trích xuất CPU / OCR",["CPU extraction"]],
 ["extract","Phân tích trang / AI bổ trợ",["Phân tích trang"]],
 ["review","Lắp ghép / rà soát",["Sentence assembly and review"]],
 ["embed-wait","Chờ lượt embedding",["Embedding queue wait"]],
 ["passage","Ghép passage",["Passage assembly"]],
 ["embed","Embedding",["Tạo embedding"]],
 ["passage-store","Ghi passage",["Passage checkpoint"]],
 ["index","Ghi checkpoint / chỉ mục",["Extraction checkpoint A","Ghi checkpoint trang"]],
 ["publish","Kiểm tra / công bố",["Kiểm tra chỉ mục và công bố"]]
];
function mergeTimelineIntervals(intervals){
 const merged=[];
 for(const [start,end] of intervals.filter(([a,b])=>Number.isFinite(a)&&Number.isFinite(b)&&b>=a).sort((a,b)=>a[0]-b[0])){
  const last=merged[merged.length-1];
  if(last&&start<=last[1])last[1]=Math.max(last[1],end);
  else merged.push([start,end]);
 }
 return merged;
}
function timelineGroups(runs,now=Date.now()/1000){
 return mainStages.map(([id,label,labels])=>{
  const spans=labels.flatMap(name=>runs[name]||[]);
  const intervals=mergeTimelineIntervals(spans.filter(s=>Number.isFinite(s.started_at)).map(s=>[s.started_at,s.status==="running"?now:s.started_at+Math.max(0,Number(s.seconds)||0)]));
  return {id,label,intervals,seconds:intervals.reduce((sum,[a,b])=>sum+b-a,0),active:spans.some(s=>s.status==="running")};
 }).filter(g=>g.intervals.length);
}
function timelineDiagnostics(job){
 const root=element("section",undefined,"dev-progress"),groups=timelineGroups(job.runs||{});
 if(!groups.length)return root;
 const intervals=groups.flatMap(g=>g.intervals),first=Math.min(...intervals.map(a=>a[0])),last=Math.max(...intervals.map(a=>a[1])),range=Math.max(.001,last-first);
 const details=element("details");details.open=true;details.append(element("summary","Timeline so sánh công đoạn chính"));
 details.append(element("p",`Khoảng quan sát: ${range.toFixed(2)} s · các công đoạn có thể chồng lấn`));
 const maxTime=Math.max(.001,...groups.map(g=>g.seconds));
 for(const group of groups){
  const title=element("div",`${group.label} · ${group.seconds.toFixed(2)} s${group.active?" · đang chạy":""}`,"progress-location");details.append(title);
  const track=element("div",undefined,"timeline-track");track.style.height="16px";track.style.margin="3px 0 8px";
  for(const [a,b] of group.intervals){
   const bar=element("div",undefined,"timeline-bar");bar.style.left=((a-first)/range*100)+"%";bar.style.width=Math.max(.2,(b-a)/range*100)+"%";
   bar.title=`${(a-first).toFixed(2)} – ${(b-first).toFixed(2)} s`;track.append(bar);
  }
  details.append(track);
  const compare=element("progress");compare.max=maxTime;compare.value=group.seconds;compare.title="Thời gian hoạt động hợp nhất, so với công đoạn dài nhất";compare.style.width="100%";details.append(compare);
 }
 details.append(element("small","Mỗi hàng là một công đoạn chính. Các khoảng chạy chồng lấn trong cùng nhóm được hợp nhất; không cộng microbatch, V5 hoặc OCR con lần nữa. Không cộng các hàng để tính tổng thời gian."));
 root.append(details);return root;
}
if(typeof module!=="undefined")module.exports={mergeTimelineIntervals,timelineGroups};
