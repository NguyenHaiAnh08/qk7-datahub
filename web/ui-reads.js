"use strict";
// What ingestion actually read, page by page, shown in the preview pane instead of the PDF.
// Chữ đã đọc theo từng trang, hiện ở khung xem tài liệu thay cho PDF.
// Document text reaches the DOM only as text nodes, never as HTML.
// Chữ từ tài liệu chỉ vào DOM dưới dạng nút văn bản, không bao giờ là HTML.
const readKinds={text:"Lớp chữ của tệp",ocr:"Đọc bằng OCR",mixed:"Lớp chữ và OCR",blank:"Trang trắng",unread:"Chưa đọc"};
const readNotes={blank:"Trang trắng: không có chữ để đọc.",unread:"Trang này chưa được đọc."};
let reading=null, readRequest=0;

// Swap the pane's toolbar between the PDF and the text view. / Đổi thanh công cụ giữa PDF và bản chữ.
function setReading(on){
 $("readTools").hidden=!on;
 $("pdfTools").hidden=on;
 $("pdfViewport").classList.toggle("reading",on);
 if(!on)reading=null;
}

async function openReads(version){
 const token=++previewRequest;
 if($("pdfPreview").hidden)restoreIntake=!$("intake").hidden;
 setIntake(false);
 $("workspace").classList.add("preview-open");
 $("pdfPreview").hidden=false;
 preview?.observer.disconnect();
 preview=null;
 setReading(true);
 reading=null;
 $("readPage").value=1;$("readCount").textContent="";$("readKind").textContent="";
 $("readPrev").disabled=$("readNext").disabled=true;
 $("pdfTitle").textContent="Nội dung đã đọc";
 pdfDocument.replaceChildren();
 pdfDocument.style.width="";
 $("pdfStatus").textContent="Đang mở nội dung đã đọc…";
 try{
  const info=await api("/api/reads/"+version+"/pages");
  if(token!==previewRequest)return;
  $("pdfTitle").textContent="Nội dung đã đọc · "+info.name;
  if(!info.page_count){$("pdfStatus").textContent="Tài liệu chưa có trang nào được đọc.";return;}
  reading={version,info,token};
  $("readPage").max=info.page_count;
  $("readCount").textContent="/ "+info.page_count;
  await showReadPage(1);
 }catch(error){if(token===previewRequest)$("pdfStatus").textContent=error.message;}
}

async function showReadPage(number){
 if(!reading)return;
 const {version,info,token}=reading;
 const page=Math.min(info.page_count,Math.max(1,Math.trunc(number)||1));
 const request=++readRequest;
 const stale=()=>request!==readRequest||token!==previewRequest;
 const note=(text)=>pdfDocument.replaceChildren(element("p",text,"read-note"));
 // A page missing from the list has not been read. / Trang không có trong danh sách là chưa đọc.
 let kind=info.pages.find(item=>item.page===page)?.kind||"unread";
 $("readPage").value=page;
 $("readPrev").disabled=page===1;
 $("readNext").disabled=page===info.page_count;
 $("readKind").textContent=readKinds[kind]||kind;
 pdfViewport.scrollTop=0;
 $("pdfStatus").textContent="";
 if(readNotes[kind]){note(readNotes[kind]);return;}
 note("Đang tải trang "+page+"…");
 try{
  const value=await api("/api/reads/"+version+"/pages/"+page);
  if(stale())return;
  kind=value.kind||kind;
  $("readKind").textContent=readKinds[kind]||kind;
  if(readNotes[kind])note(readNotes[kind]);
  else if(!value.markdown?.trim())note("Trang này không có chữ đọc được.");
  else renderReadText(pdfDocument,value.markdown);
 }catch(error){if(!stale())note(error.message);}
}

// Only headings and pipe tables are laid out; all other text stays exactly as read, so that list marks
// and underscores are not rewritten.
// Chỉ dựng tiêu đề và bảng dạng |; chữ còn lại giữ nguyên như đã đọc, không đổi dấu đầu mục hay gạch dưới.
function renderReadText(container,markdown){
 const body=element("article",undefined,"read-text");
 let lines=[], table=false;
 function flush(){
  if(table){
   const grid=element("table");
   for(const line of lines){
    if(/^[\s|:-]+$/.test(line))continue;
    const row=element("tr");
    // A pipe inside a cell arrives escaped as \|. / Dấu | nằm trong ô được gửi dạng \|.
    for(const cell of line.trim().replace(/^\||(?<!\\)\|$/g,"").split(/(?<!\\)\|/))row.append(element("td",cell.replaceAll("\\|","|").trim()));
    grid.append(row);
   }
   body.append(grid);
  }else if(lines.join("").trim())body.append(element("p",lines.join("\n").replace(/^\n+|\n+$/g,"")));
  lines=[];table=false;
 }
 for(const line of markdown.replace(/\r/g,"").split("\n")){
  const heading=line.match(/^(#{1,6})\s+(.+)/);
  if(heading){flush();body.append(element("h"+Math.min(6,heading[1].length+2),heading[2]));continue;}
  const isTable=line.trim().startsWith("|");
  // A blank line or a change of block kind ends the block. / Dòng trống hoặc đổi loại khối thì kết thúc khối.
  if(!line.trim()||isTable!==table)flush();
  table=isTable;
  lines.push(line);
 }
 flush();
 container.replaceChildren(body);
}

$("readPrev").onclick=()=>showReadPage(Number($("readPage").value)-1);
$("readNext").onclick=()=>showReadPage(Number($("readPage").value)+1);
$("readPage").onchange=()=>showReadPage(Number($("readPage").value));
