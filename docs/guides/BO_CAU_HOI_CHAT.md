# Bộ câu hỏi mẫu cho chat văn bản

Soạn từ 19 tệp trong `Downloads\fileDemo` (quyết định, thông tư, văn bản hợp nhất của Bộ Quốc phòng). Mỗi **đáp án** đi kèm nhiều **cách hỏi** khác nhau, vì người dùng không hỏi giống nhau.

Dùng để:
1. **Thử chat**: hỏi từng câu, xem có ra đúng đáp án không.
2. **Thêm câu mẫu**: cách hỏi chưa được nhận ra thì thêm vào nhóm tương ứng trong `backend/src/ai-intents.json` (xem phần A), không phải sửa mã.
3. **Bàn giao cho bộ phận AI**: danh sách câu hỏi thực tế kèm đáp án mong đợi.

Quy ước cột "Cách chat trả lời": **Trực tiếp** = lấy thẳng từ cơ sở dữ liệu, dưới 1 giây, không cần model. **Theo nghĩa** = chọn đoạn sát nghĩa bằng model nhúng (bge-m3), vài trăm mili giây. **AI** = cần model sinh chữ, chậm.

**Đo nhận ý hỏi** (chỉ bước phân nhóm ý, không gọi model sinh chữ, không ghi CSDL; cần Ollama có bge-m3). Chạy từ `backend/`: `node ../scripts/do-nhan-y.js [--ra <thư-mục>] [--chi-tiet]`. Lấy các "cách hỏi khác nhau" của Phần A cộng câu soạn tay, thêm bản không dấu, tách câu đã nằm trong `ai-intents.json` khỏi câu chưa nằm trong mẫu (số chính), rồi in độ đúng theo nhóm, các cặp nhầm, chênh lệch Top-1/Top-2 và bảng thử ngưỡng. Đo 22/12: câu chưa trong mẫu có dấu 92,8%, không dấu 74,0%.

**Chấm tự động** (thư mục chứa các tệp `questions*.json`, mỗi câu có các cụm `must` phải xuất hiện):

```cmd
:: Chỉ đường trả lời trực tiếp: đọc PDF trong thư mục, không cần model sinh chữ, không ghi CSDL (cần pdftotext và Ollama có bge-m3)
node scripts\cham-cau-hoi.js <thu-muc> [--kind=numeric] [--doc=D2] [--chi-tiet]

:: Qua chat thật (đăng nhập, gọi /api/ai/chat, gồm quyền, ngữ cảnh và AI). Tài liệu phải đã nằm trong hệ thống.
:: Tài khoản đặt bằng biến môi trường, không viết mật khẩu vào lệnh lưu lại.
set QK7_USER=...& set QK7_PASS=...
node scripts\cham-cau-hoi-http.js <thu-muc> [--url=https://127.0.0.1:8000] [--id=Q001] [--hoi-tiep] [--chi-tiet]
```

Kết quả mỗi câu: ĐÚNG (đủ mọi cụm `must`), SAI (trả lời nhưng thiếu cụm), AI (đường trực tiếp không trả lời được), LỖI. Câu `out_of_scope` đúng khi chat không khẳng định gì.

---

## Phần A. Câu hỏi chung cho mọi văn bản

Cột "Nhóm" là tên nhóm trong `ai-intents.json`.

### A1. Nhận diện văn bản

| Nhóm | Đáp án lấy từ | Cách hỏi khác nhau | Cách chat trả lời |
|---|---|---|---|
| `code` | Số hiệu đã đăng ký | Số hiệu của văn bản là gì? · Văn bản này số mấy? · Số công văn ghi trên đầu trang là bao nhiêu? · Ký hiệu văn bản có nghĩa là gì? · "QĐ-BQP" nghĩa là gì? · Chữ viết tắt trong số hiệu là gì? | Trực tiếp |
| `kind` | Ký hiệu loại trong số hiệu (QĐ, TT, NĐ…) | Văn bản này là loại gì? · Đây là quyết định hay thông tư? · Là nghị định hay thông tư? · Loại văn bản nào? | Trực tiếp |
| `agency` | Dòng "Ký bởi" của chữ ký số | Cơ quan nào ban hành? · Đơn vị ban hành là ai? · Tên cơ quan chủ quản ghi trên đầu văn bản? · Văn bản của bộ nào? | Trực tiếp |
| `place` | Dòng "Hà Nội, ngày…" dưới quốc hiệu | Ban hành tại đâu? · Địa danh ghi dưới quốc hiệu là gì? · Văn bản ra đời ở nơi nào? | Trực tiếp |
| `date` | Ngày ban hành đã đăng ký | Ban hành ngày nào? · Ký hôm nào? · Ngày tháng năm ghi dưới quốc hiệu? · Văn bản ra đời khi nào? · Thời điểm ban hành? | Trực tiếp |
| `signtime` | Dòng "Ngày ký" của chữ ký số | Ký số lúc mấy giờ? · Thời điểm ký điện tử? · Múi giờ của chữ ký số? · Chữ ký số ghi gì? | Trực tiếp |
| `signer` | Người ký đã đăng ký | Ai ký? · Người ký là ai? · Ai đặt bút ký? · Tên và quân hàm người ký? · Lãnh đạo nào ký ban hành? · Ai ký thay mặt Bộ trưởng? | Trực tiếp |
| `about` | Trích yếu đã đăng ký | Văn bản nói về gì? · Trích yếu là gì? · Tiêu đề văn bản? · Tên đầy đủ của văn bản? · Đây là văn bản gì? | Trực tiếp |
| `quochieu` | Đầu trang 1 | Quốc hiệu và tiêu ngữ ghi gì? · Tiêu ngữ của văn bản? | Trực tiếp |
| `pagecount` | Số trang đã đọc | Văn bản có bao nhiêu trang? · File có tổng cộng mấy trang? | Trực tiếp |

### A2. Bố cục

| Nhóm | Cách hỏi khác nhau | Cách chat trả lời |
|---|---|---|
| `all` | Văn bản gồm mấy điều? · Có bao nhiêu điều? · Tổng số điều? · Liệt kê các điều · Văn bản chia làm mấy điều? | Trực tiếp |
| `chuong` | Văn bản gồm mấy chương? · Liệt kê các chương · Các chương có tên là gì? · Chia thành bao nhiêu chương? · Chương nào quy định về điều khoản thi hành? | Trực tiếp |
| `cancu` | Văn bản căn cứ vào luật nào? · Căn cứ pháp lý là gì? · Viện dẫn bao nhiêu văn bản làm căn cứ? · Liệt kê các căn cứ · Cơ sở pháp lý để ban hành? | Trực tiếp |
| `table` | Bảng có bao nhiêu cột? · Kể tên các cột · Bảng có bao nhiêu dòng? · Bảng liệt kê bao nhiêu mục? | Trực tiếp |
| `phuluc` | Phụ lục nằm ở trang mấy? · Có kèm phụ lục không? · Tiêu đề phụ lục? · Có mẫu số nào kèm theo không? · Biểu mẫu đính kèm ở đâu? | Trực tiếp |
| `luu` | Mục lưu ghi gì? · Nơi lưu và số lưu? (nếu chữ đã đọc không có thì chat báo "chưa thấy", không bịa) | Trực tiếp |
| (tóm tắt) | Tóm tắt văn bản · Tóm tắt tài liệu này · Nội dung chính của văn bản? · Tổng quan văn bản? | Trực tiếp (theo bố cục). "AI tóm tắt chi tiết" → AI |
| (theo số Điều) | Điều 2 · Điều 2 của quyết định 6984 · khoản 2 Điều 3 · điều 1, 2, 3 · điều 2 đến 5 | Trực tiếp |

### A2b. Mục lớn La Mã, hỏi nối tiếp, theo người ký

Nhận bằng luật trong mã (`ai-sections.js`, `ai-followup.js`), không thêm qua `ai-intents.json`.

| Loại | Cách hỏi | Cách chat trả lời |
|---|---|---|
| Theo mục | Mục II là gì? · Phần V nói gì? · Có bao nhiêu mục lớn? · Các mục chính | Trực tiếp |
| Hỏi nối tiếp | (sau câu "… có mấy điều?") Vậy tài liệu XYZ thì sao? | Trực tiếp |
| Theo người ký | Tài liệu nào do ông A ký? · Do ông ấy ký · Xem thêm · Tiêu đề của từng tài liệu | Trực tiếp |

### A3. Nội dung quy phạm: lấy theo tên Điều

Văn bản thông tư và nghị định hầu hết có các Điều tên chuẩn. Chat lấy đúng Điều có tên đó, người hỏi không cần biết số Điều.

| Nhóm | Điều mang tên | Cách hỏi khác nhau |
|---|---|---|
| `phamvi` | Phạm vi điều chỉnh (đôi khi "Phạm vi áp dụng") | Phạm vi điều chỉnh là gì? · Văn bản quy định về vấn đề gì? · Thông tư này quy định những gì? · Nghị định này điều chỉnh nội dung nào? · Điều chỉnh lĩnh vực nào? |
| `doituong` | Đối tượng áp dụng | Áp dụng đối với ai? · Đối tượng áp dụng gồm những ai? · Những ai phải thực hiện? · Áp dụng cho cơ quan, đơn vị nào? · Ai thuộc diện điều chỉnh? |
| `giaithich` | Giải thích từ ngữ | Giải thích từ ngữ · Thuật ngữ được hiểu thế nào? · Định nghĩa các khái niệm · Khái niệm được định nghĩa ở đâu? |
| `nguyentac` | Nguyên tắc … | Nguyên tắc thực hiện là gì? · Có những nguyên tắc nào? · Phải tuân thủ nguyên tắc gì? |
| `hieuluc` | Hiệu lực thi hành | Có hiệu lực từ khi nào? · Hiệu lực thi hành tính từ ngày nào? · Bao giờ bắt đầu áp dụng? · Thay thế văn bản nào? · Văn bản nào hết hiệu lực? · Bãi bỏ quy định cũ nào? |
| `thihanh` | Trách nhiệm thi hành / Tổ chức thực hiện | Ai chịu trách nhiệm thi hành? · Đơn vị nào tổ chức thực hiện? · Ai phải thực hiện? · Trách nhiệm thi hành thuộc về ai? |
| `chuyentiep` | Điều khoản chuyển tiếp | Điều khoản chuyển tiếp quy định gì? · Hồ sơ đã tiếp nhận trước ngày có hiệu lực xử lý thế nào? · Quy định chuyển tiếp ra sao? |
| `kinhphi` | Kinh phí bảo đảm | Kinh phí lấy từ đâu? · Nguồn kinh phí bảo đảm? · Ngân sách nào bảo đảm? |
| `xuly` | Xử lý vi phạm | Xử lý vi phạm thế nào? · Vi phạm bị xử lý ra sao? |
| `khenthuong` | Khen thưởng | Khen thưởng được quy định thế nào? · Cá nhân có thành tích được khen thưởng ra sao? |

Văn bản ngắn không đặt tên Điều (ví dụ "Điều 2. Quyết định này có hiệu lực thi hành kể từ ngày ký") thì chat vẫn trả đúng Điều đó, nhờ so khớp theo nghĩa.

### A4. Câu hỏi nội dung cụ thể

Hỏi về chủ đề trong văn bản (chế độ nghỉ hưu, kinh phí, hồ sơ, bảo lưu…): chat chọn đoạn sát nghĩa nhất theo tên Điều và nội dung (**Theo nghĩa**). Khi tên Điều trùng ý hỏi ("Bộ Tổng Tham mưu có trách nhiệm gì?" → Điều "Bộ Tổng Tham mưu") thì chọn đúng Điều đó.

### A5. Câu nên để AI trả lời

So sánh hai văn bản · giải thích vì sao có quy định · phân tích tác động · soạn công văn · câu điền chỗ trống · câu đúng/sai cần suy luận · "văn bản nào có…" (tìm trên cả kho) · câu hỏi mà văn bản không có thông tin (chat nên nói rõ "không thấy trong chữ đã đọc").

---

## Phần B. Theo từng văn bản mẫu

Chỉ ghi những gì đọc được trong chữ của tệp. Ngày ký lấy từ dòng "Ngày ký" của chữ ký số. Các ngày hiệu lực trong chữ OCR thường bị nhoè (ví dụ "ngày /ị (3 tháng O^ năm 2027"), chat chỉ trích nguyên văn, không tự sửa.

### B1. QD6984BQP: Quyết định công bố thủ tục hành chính bị bãi bỏ (giáo dục quốc phòng và an ninh)

Quyết định số 6984/QĐ-BQP, ký 28-11-2026, người ký Thượng tướng Nguyễn Văn Hiền. 3 Điều và 1 Phụ lục (bảng 6 cột, 3 thủ tục).

| Đáp án | Cách hỏi khác nhau |
|---|---|
| Điều 1: công bố danh mục thủ tục hành chính bị bãi bỏ lĩnh vực giáo dục quốc phòng và an ninh (có Phụ lục) | Điều 1 quy định gì? · Quyết định này công bố nội dung gì? · Danh mục thủ tục bị bãi bỏ nằm ở đâu? |
| Điều 2: có hiệu lực kể từ ngày ký; bãi bỏ 03 thủ tục | Có hiệu lực từ khi nào? · Bãi bỏ bao nhiêu thủ tục? · Hiệu lực tính từ ngày nào? |
| Điều 3: Tổng Tham mưu trưởng, Thủ trưởng các cơ quan, đơn vị chịu trách nhiệm thi hành | Ai chịu trách nhiệm thi hành? · Đơn vị nào phải thực hiện? |
| 3 căn cứ (Nghị định 01/2022/NĐ-CP đã sửa bởi 03/2025/NĐ-CP; Quyết định 10/2025/QĐ-TTg; Nghị định 385/2026/NĐ-CP) và đề nghị của Tổng Tham mưu trưởng tại Tờ trình 7692/TTr-TM | Căn cứ vào văn bản nào? · Ai đề nghị ban hành? · Tờ trình số mấy? |
| Bảng Phụ lục 6 cột, 3 dòng: thành lập, tổ chức lại, giải thể trung tâm GDQP&AN (mã 1.013645, 1.013646, 1.013647) | Bảng có mấy cột? · Mã thủ tục giải thể trung tâm? · Thủ tục có mã 1.013645 tên gì? · Cơ quan nào thực hiện? |

### B2. QD6820BQP: Quyết định ban hành Danh mục hóa chất không được sử dụng trong sản phẩm, hàng hóa lưu thông trên thị trường thuộc phạm vi quản lý của Bộ Quốc phòng

Ký 23-11-2026, "KT. Bộ trưởng, Thứ trưởng". Căn cứ Luật Tổ chức Chính phủ 63/2025/QH15, Luật Hóa chất 69/2025/QH15, Luật Đầu tư 143/2025/QH15. 3 Điều.

| Đáp án | Cách hỏi khác nhau |
|---|---|
| Điều 1: ban hành kèm theo Danh mục hóa chất không được sử dụng trong sản phẩm, hàng hóa lưu thông | Quyết định ban hành danh mục gì? · Danh mục hóa chất áp dụng cho ai? · Điều 1 quy định gì? |
| Điều 2: có hiệu lực kể từ ngày ký | Hiệu lực từ khi nào? · Bao giờ có hiệu lực? |
| Điều 3: Binh chủng Hóa học chủ trì hướng dẫn, kiểm tra, đôn đốc; cơ quan có sản phẩm mới chứa hóa chất thì báo cáo để Binh chủng tổng hợp, trình Bộ trưởng bổ sung danh mục (Điều 7, Điều 9 Thông tư 13/2026/TT-BQP) | Đơn vị nào chủ trì hướng dẫn thực hiện? · Muốn bổ sung danh mục thì báo cáo ai? · Ai chịu trách nhiệm thi hành? |

### B3. QD5834BQP: Quyết định ban hành Quy trình xác minh tài sản, thu nhập trong Bộ Quốc phòng

Ký 16-10-2026. Căn cứ Luật Phòng, chống tham nhũng 36/2018/QH14 (sửa đổi bởi 59/2020/QH14, 81/2025/QH15, 132/2025/QH15) và Quyết định 56-QĐ/TW ngày 08/02/2022. 3 Điều (40 trang, kèm quy trình và các mẫu quyết định). Lưu ý: các mẫu kèm theo cũng có "Điều 1, 2, 3", chat ưu tiên phần chính.

| Đáp án | Cách hỏi khác nhau |
|---|---|
| Điều 1: ban hành 2 quy trình: (1) xác minh hằng năm theo hình thức lựa chọn ngẫu nhiên (điểm d khoản 1 Điều 41 Luật PCTN); (2) xác minh theo điểm a, b, c, đ khoản 1 Điều 41 | Quyết định ban hành quy trình gì? · Có mấy quy trình xác minh? · Xác minh ngẫu nhiên hằng năm theo quy định nào? |
| Điều 2: có hiệu lực kể từ ngày ký | Có hiệu lực từ khi nào? |
| Điều 3: Chánh Thanh tra Bộ Quốc phòng, Thủ trưởng cơ quan, đơn vị liên quan chịu trách nhiệm thi hành | Ai thi hành quyết định? · Cơ quan nào chịu trách nhiệm? |
| Mẫu quyết định phê duyệt kế hoạch xác minh; mẫu quyết định xác minh; thành lập Tổ xác minh | Có những mẫu quyết định nào? · Mẫu thành lập tổ xác minh ở đâu? |

### B4. TT126.2026BQP: Thông tư ban hành Danh mục sản phẩm mật mã dân sự có mức độ rủi ro cao

Ký 03-09-2026. Căn cứ Luật Cơ yếu 05/2011/QH13; Luật Chất lượng sản phẩm, hàng hóa 05/2007/QH12 (sửa đổi bởi 35/2018/QH14 và 78/2025/QH15). 7 Điều, có Phụ lục.

| Đáp án | Cách hỏi khác nhau |
|---|---|
| Điều 1, 2: phạm vi điều chỉnh, đối tượng áp dụng | Thông tư quy định về gì? · Áp dụng đối với ai? |
| Điều 3: danh mục và yêu cầu quản lý chất lượng tại Phụ lục; kết quả thử nghiệm do tổ chức thử nghiệm được Bộ trưởng chỉ định hoặc được thừa nhận | Danh mục sản phẩm mật mã dân sự rủi ro cao gồm những gì? · Ai được thử nghiệm? · Yêu cầu quản lý chất lượng ở đâu? |
| Điều 4: nguyên tắc quản lý sản phẩm mật mã dân sự có mức độ rủi ro cao | Nguyên tắc quản lý là gì? |
| Điều 5: chuyển tiếp: sản phẩm đã cấp phép, lưu thông có 24 tháng kể từ ngày thông tư có hiệu lực để đáp ứng yêu cầu | Sản phẩm đang lưu thông có thời hạn bao lâu để đáp ứng? · Quy định chuyển tiếp? · 24 tháng là gì? |
| Điều 6, 7: hiệu lực thi hành, tổ chức thực hiện (Trưởng ban Ban Cơ yếu Chính phủ, Thủ trưởng cơ quan, đơn vị…) | Có hiệu lực từ khi nào? · Ai tổ chức thực hiện? |

### B5. TT137.2026BQP: Thông tư quy định trình tự, thủ tục chứng nhận chất lượng an toàn kỹ thuật và bảo vệ môi trường xe cơ giới, xe máy chuyên dùng, phụ tùng xe cơ giới (thuộc phạm vi quản lý của Bộ Quốc phòng)

Ký 22-09-2026. Căn cứ Luật Trật tự, an toàn giao thông đường bộ 36/2024/QH15 (sửa đổi bởi 118/2025/QH15). 22 Điều, 4 chương.

| Đáp án | Cách hỏi khác nhau |
|---|---|
| Điều 1, 2: phạm vi, đối tượng (cơ quan, đơn vị, doanh nghiệp, tổ chức, cá nhân liên quan đến chứng nhận) | Thông tư điều chỉnh gì? · Ai phải thực hiện? |
| Điều 3: giải thích từ ngữ ("Xe cơ giới gồm xe ô tô…") | Xe cơ giới là gì? · Giải thích từ ngữ |
| Điều 6, 7, 9, 11: hồ sơ đề nghị (thẩm định thiết kế; nhập khẩu; sản xuất, lắp ráp) | Hồ sơ đề nghị chứng nhận gồm gì? · Hồ sơ nhập khẩu xe cơ giới gồm những giấy tờ nào? |
| Điều 17, 18, 19: trách nhiệm Bộ Tổng Tham mưu; Tổng cục Hậu cần - Kỹ thuật; đơn vị mua sắm, đặt hàng, cơ sở sản xuất | Bộ Tổng Tham mưu có trách nhiệm gì? · Tổng cục Hậu cần - Kỹ thuật làm gì? · Đơn vị mua sắm chịu trách nhiệm gì? |
| Điều 20, 21, 22: hiệu lực, chuyển tiếp (xe máy chuyên dùng… đã thông quan trước ngày có hiệu lực), trách nhiệm thi hành | Hiệu lực khi nào? · Xe đã thông quan trước ngày hiệu lực xử lý thế nào? · Ai thi hành? |

### B6. TT159.2026BQP: Thông tư quy định danh mục các ngành khoa học và công nghệ trong lĩnh vực Công nghiệp quốc phòng

Ký 20-10-2026. Căn cứ Luật Khoa học, công nghệ và đổi mới sáng tạo 93/2025/QH15; Luật Công nghiệp quốc phòng, an ninh và động viên công nghiệp 38/2024/QH15 (sửa đổi bởi 119/2025/QH15). 6 Điều, có Phụ lục.

| Đáp án | Cách hỏi khác nhau |
|---|---|
| Điều 3: dùng để phân bổ nguồn lực, hoạch định chiến lược, chính sách; theo dõi, đánh giá; xét duyệt chức danh chuyên gia, nhà khoa học đầu ngành, tổng công trình sư; không thay thế Bảng phân loại của Bộ KH&CN | Danh mục dùng để làm gì? · Có thay thế bảng phân loại của Bộ Khoa học và Công nghệ không? · Dùng xét chức danh nào? |
| Điều 4: mã cấp 1: 02 lĩnh vực (mã 1–2); cấp 2: 10 ngành; cấp 3: 51 chuyên ngành; cấp 4: 384 phân ngành | Danh mục có mấy cấp mã? · Có bao nhiêu ngành? · Mấy chuyên ngành, phân ngành? |
| Điều 5: hiệu lực; vướng mắc phản ánh về Bộ Quốc phòng | Hiệu lực khi nào? · Gặp vướng mắc thì báo ai? |

### B7. TT166.2026BQP: Thông tư hướng dẫn quản lý thu, chi bảo hiểm xã hội, bảo hiểm thất nghiệp, bảo hiểm y tế trong Bộ Quốc phòng

Ký 20-10-2026. Căn cứ Luật BHXH 41/2024/QH15, Luật Việc làm 74/2025/QH15, Luật An toàn, vệ sinh lao động… 19 Điều, 4 chương: I Quy định chung; II Lập, chấp hành dự toán thu, chi; III Kế toán, quyết toán và công khai tài chính; IV Tổ chức thực hiện.

| Đáp án | Cách hỏi khác nhau |
|---|---|
| Điều 3: mức đóng, phương thức đóng, trách nhiệm đóng, truy thu | Mức đóng bảo hiểm xã hội quy định thế nào? · Trách nhiệm đóng của ai? · Truy thu thực hiện ra sao? |
| Điều 4, 5, 6: lập, phân bổ, điều chỉnh dự toán thu, chi | Lập dự toán thu chi thế nào? · Ai phân bổ dự toán? · Điều chỉnh dự toán khi nào? |
| Điều 7, 8: cấp kinh phí; chi trả các chế độ BHXH (ốm đau, thai sản…) | Chi trả chế độ ốm đau thai sản thế nào? · Cấp kinh phí chi BHXH ra sao? |
| Điều 11, 12: báo cáo hằng quý; trích chuyển dữ liệu và quyết toán chi khám chữa bệnh BHYT tại cơ sở quân y | Báo cáo hằng quý gồm gì? · Quyết toán chi khám chữa bệnh BHYT? |
| Điều 14, 15: quyết toán; công khai tài chính | Quyết toán thu chi BHXH thế nào? · Công khai tài chính thực hiện ra sao? |
| Điều 17: xử lý vi phạm về thu, chi | Xử lý vi phạm thu chi bảo hiểm thế nào? |
| Điều 18: hiệu lực từ ngày 15 tháng ? năm 2026 (chữ nhoè), áp dụng từ 01/10/2026; Thông tư 37/2017/TT-BQP hết hiệu lực | Hiệu lực khi nào? · Áp dụng từ ngày nào? · Thay thế thông tư nào? |

### B8. TT177.2026BQP: Thông tư quy định về giao dịch điện tử thuộc lĩnh vực bảo hiểm xã hội trong Bộ Quốc phòng

Ký 04-11-2026. 15 Điều, 127 trang kèm Phụ lục (các Mục hồ sơ).

| Đáp án | Cách hỏi khác nhau |
|---|---|
| Điều 4: nguyên tắc thực hiện giao dịch điện tử | Nguyên tắc giao dịch điện tử BHXH? |
| Điều 5: Sổ BHXH bản điện tử do BHXH Quân đội tạo lập, có thông tin như sổ bản giấy | Sổ BHXH điện tử là gì? · Ai tạo lập sổ điện tử? |
| Điều 6, 7: điều chỉnh thông tin tham gia; bảo lưu thời gian đóng, di chuyển sổ | Điều chỉnh thông tin tham gia BHXH thế nào? · Bảo lưu thời gian đóng BHXH? · Di chuyển sổ BHXH? |
| Điều 8, 9, 10, 11: thời hạn giải quyết chế độ ốm đau, thai sản, dưỡng sức; tai nạn lao động, hưu trí, BHXH một lần, tử tuất; chuyển hưởng; hủy quyết định hưởng | Thời hạn giải quyết chế độ hưu trí? · Hồ sơ chế độ tử tuất? · Hủy quyết định hưởng khi nào? |
| Điều 12: BHXH Quân đội không cấp sổ bản giấy (trừ khi người lao động yêu cầu) | Còn cấp sổ BHXH bản giấy không? |
| Điều 14: hiệu lực; Thông tư 136/2020/TT-BQP hết hiệu lực; thành phần hồ sơ đã cấp trước đó vẫn có giá trị | Thay thế thông tư nào? · Hồ sơ cấp trước ngày hiệu lực còn dùng được không? |
| Điều 15: Tổng Tham mưu trưởng, Chủ nhiệm Tổng cục Chính trị, chỉ huy… chịu trách nhiệm thi hành | Ai thi hành? |

### B9. TT181.2026BQP: Thông tư quy định quản lý nhiệm vụ khoa học, công nghệ và đổi mới sáng tạo trong Bộ Quốc phòng

Căn cứ Luật KH,CN&ĐMST 93/2025/QH15, Nghị định 267/2025/NĐ-CP. 21 Điều, 4 chương, 135 trang kèm phụ lục mẫu biểu.

| Đáp án | Cách hỏi khác nhau |
|---|---|
| Điều 3: giải thích từ ngữ (ví dụ "cụm nhiệm vụ" là tập hợp từ hai nhiệm vụ trở lên) | Cụm nhiệm vụ là gì? · Giải thích từ ngữ |
| Điều 5: điều kiện tham gia đặt hàng (theo Điều 5 Nghị định 267/2025/NĐ-CP) | Ai đủ điều kiện đặt hàng nhiệm vụ? |
| Điều 6: mã số nhiệm vụ cấu trúc xxx.yyy.zz | Mã số nhiệm vụ có cấu trúc thế nào? · Quy tắc đánh mã nhiệm vụ? |
| Điều 7, 8: quản trị rủi ro; nguyên tắc quản lý | Quản trị rủi ro thực hiện thế nào? |
| Điều 9–12: kế hoạch đặt hàng; đăng ký; xét đặt hàng; thẩm định kinh phí, phê duyệt | Quy trình đặt hàng nhiệm vụ? · Ai thẩm định kinh phí? |
| Điều 13–18: ký hợp đồng; đánh giá trong kỳ, cuối kỳ; công nhận kết quả; đánh giá tác động; chấm dứt, thanh lý | Đánh giá cuối kỳ gồm gì? · Khi nào chấm dứt nhiệm vụ? · Thanh lý hợp đồng thế nào? |
| Điều 19, 20, 21: hiệu lực; chuyển tiếp (đề xuất nhiệm vụ đã nộp); tổ chức thực hiện | Đề xuất đã nộp trước ngày hiệu lực xử lý ra sao? |

### B10. TT216.2026BQP: Thông tư quy định quản lý, sử dụng thiết bị phát tín hiệu của xe quân sự được quyền ưu tiên

Ký 04-12-2026. Căn cứ Luật Trật tự, an toàn giao thông đường bộ 36/2024/QH15; Nghị định 151/2024/NĐ-CP. 17 Điều, 5 chương.

| Đáp án | Cách hỏi khác nhau |
|---|---|
| Điều 3: giải thích: xe quân sự đi làm nhiệm vụ khẩn cấp; xe quân sự được quyền ưu tiên (không bị hạn chế tốc độ, đi không phụ thuộc tín hiệu đèn, đi ngược chiều…) | Xe quân sự được quyền ưu tiên là xe nào? · Xe làm nhiệm vụ khẩn cấp gồm loại nào? · Được đi ngược chiều không? |
| Điều 4, 5: nguyên tắc; đối tượng và xe quân sự được lắp thiết bị | Xe nào được lắp thiết bị phát tín hiệu ưu tiên? |
| Điều 6, 7: tín hiệu và yêu cầu kỹ thuật; lắp đặt | Yêu cầu kỹ thuật của thiết bị? · Lắp đặt thế nào? |
| Điều 8, 9: cấp mới, cấp đổi, thu hồi giấy phép; giấy phép (hồ sơ có văn bản đề nghị theo Mẫu số 02 Phụ lục II) | Hồ sơ cấp giấy phép gồm gì? · Cấp đổi khi giấy phép hỏng, mất, hết hạn? · Mẫu đề nghị là mẫu nào? |
| Điều 10–14: trách nhiệm Bộ Tổng Tham mưu; Tổng cục Hậu cần - Kỹ thuật; Cục Tài chính; các cơ quan, đơn vị; lực lượng Kiểm soát quân sự | Bộ Tổng Tham mưu có trách nhiệm gì? · Ai kiểm tra xe quân sự toàn quân? |
| Điều 15: khen thưởng và xử lý vi phạm (gây thiệt hại phải bồi thường) | Vi phạm thì xử lý thế nào? · Có phải bồi thường không? |
| Điều 16: hiệu lực; thay thế Thông tư 167/2018/TT-BQP | Thay thế thông tư nào? · Hiệu lực từ khi nào? |

### B11. VBHN54.2026ND-BQP: Văn bản hợp nhất Nghị định chế độ, chính sách đối với sĩ quan thôi phục vụ tại ngũ; hy sinh, từ trần; chuyển sang quân nhân chuyên nghiệp hoặc công chức quốc phòng

Ký 17-09-2026. Hợp nhất từ Nghị định 21/2009/NĐ-CP. 12 Điều (số Điều lặp lại ở phần sửa đổi).

| Đáp án | Cách hỏi khác nhau |
|---|---|
| Điều 1: phạm vi, đối tượng: sĩ quan nghỉ hưu, chuyển ngành, phục viên, nghỉ theo chế độ bệnh binh | Nghị định áp dụng đối với ai? · Quy định chế độ cho đối tượng nào? |
| Điều 2: chế độ đối với sĩ quan nghỉ hưu | Sĩ quan nghỉ hưu được hưởng chế độ gì? |
| Điều 3, 4: chuyển ngành (cơ quan hưởng lương ngân sách; doanh nghiệp không hưởng lương ngân sách, bảo lưu thời gian đóng BHXH) | Sĩ quan chuyển ngành được hưởng gì? · Chuyển sang doanh nghiệp có bảo lưu BHXH không? |
| Điều 5, 6: phục viên; nghỉ theo chế độ bệnh binh | Sĩ quan phục viên có chế độ gì? · Nghỉ bệnh binh hưởng thế nào? |
| Điều 7, 8: hy sinh, từ trần; chuyển sang quân nhân chuyên nghiệp hoặc công chức quốc phòng | Thân nhân sĩ quan hy sinh được hưởng gì? |
| Điều 9, 10, 11, 12: trợ cấp một lần; tiền lương và thời gian công tác tính hưởng; kinh phí (ngân sách nhà nước); xử lý vi phạm (cắt giảm hoặc hủy bỏ quyền lợi nếu hồ sơ sai lệch, giả mạo) | Trợ cấp một lần cho ai? · Tính lương để hưởng chế độ thế nào? · Hồ sơ giả mạo bị xử lý gì? |

### B12. VBHN56.2026ND-BQP: Văn bản hợp nhất Nghị định biện pháp thi hành chế độ, chính sách đối với quân nhân chuyên nghiệp, công nhân và viên chức quốc phòng chuyển ngành, thôi việc

Ký 17-09-2026. Hợp nhất từ Nghị định 19/2022/NĐ-CP ngày 22/02/2022. 6 Điều chính (Điều 6 hiệu lực từ 15/4/2022), kèm điều khoản chuyển tiếp (Điều 11) và trách nhiệm thi hành (Điều 12) của nghị định sửa đổi.

| Đáp án | Cách hỏi khác nhau |
|---|---|
| Điều 1: phạm vi điều chỉnh và đối tượng áp dụng | Nghị định điều chỉnh gì, áp dụng ai? |
| Điều 2, 3: chế độ cho quân nhân chuyên nghiệp, công nhân, viên chức quốc phòng chuyển ngành; thôi việc | Công nhân viên chức quốc phòng thôi việc được hưởng gì? |
| Điều 4, 5: tiền lương, thời gian công tác tính hưởng; kinh phí bảo đảm | Kinh phí lấy từ đâu? · Tiền lương tính trợ cấp là lương nào? |
| Điều 6: hiệu lực từ ngày 15/4/2022 | Hiệu lực từ ngày nào? |
| Điều 11: chuyển tiếp: hồ sơ đã tiếp nhận trước ngày 01/9/2026 mà cấp có thẩm quyền chưa ban hành quyết định | Hồ sơ nghỉ hưu trước hạn đã nộp trước 01/9/2026 xử lý thế nào? |

### B13. VBHN62.2026TT-BQP: Văn bản hợp nhất Thông tư hướng dẫn Nghị định 151/2016/NĐ-CP về chế độ, chính sách đối với quân nhân chuyên nghiệp, công nhân và viên chức quốc phòng

Ký 17-11-2026. Hợp nhất từ Thông tư 162/2017/TT-BQP ngày 10/7/2017. 

| Đáp án | Cách hỏi khác nhau |
|---|---|
| Điều 4: điều kiện nghỉ hưu và chế độ khi nghỉ hưu | Quân nhân chuyên nghiệp nghỉ hưu khi nào? · Điều kiện nghỉ hưu? |
| Điều 5: điều kiện và chế độ trợ cấp một lần do nghỉ hưu trước hạn tuổi | Nghỉ hưu trước hạn tuổi được trợ cấp gì? |
| Điều 6, 7: phục viên; hy sinh, từ trần | Phục viên được hưởng gì? · Hy sinh, từ trần thì thân nhân hưởng gì? |
| Điều 8, 9: điều kiện, mức quy đổi và cách tính quy đổi thời gian công tác; trợ cấp một lần do quy đổi (mỗi năm tăng thêm…) | Quy đổi thời gian công tác tính thế nào? · Mức quy đổi? |
| Điều 11, 12, 13: kinh phí; hồ sơ và thẩm quyền giải quyết; trách nhiệm cơ quan, đơn vị (Tổng cục Chính trị chỉ đạo Cục Chính sách - Xã hội…) | Hồ sơ giải quyết chế độ gồm gì? · Ai có thẩm quyền giải quyết? |

### B14. VBHN63.2026TT-BQP: Văn bản hợp nhất Thông tư hướng dẫn Nghị định 21/2009/NĐ-CP (sĩ quan)

Ký 17-11-2026. 12 Điều chính; Điều 12 hiệu lực từ 06/5/2025; Điều 19 chuyển tiếp, Điều 20 trách nhiệm thi hành (của thông tư sửa đổi).

| Đáp án | Cách hỏi khác nhau |
|---|---|
| Điều 4, 5, 6, 7: chế độ đối với sĩ quan nghỉ hưu; chuyển ngành; phục viên; hy sinh, từ trần | Sĩ quan chuyển ngành được hưởng chế độ gì? · Sĩ quan phục viên có gì? |
| Điều 8: quy đổi thời gian để tính trợ cấp một lần | Quy đổi thời gian thế nào? |
| Điều 9, 10, 11: kinh phí; phương thức giải quyết chế độ; trách nhiệm cơ quan, đơn vị | Phương thức giải quyết chế độ? · Kinh phí lấy từ đâu? |
| Điều 12: hiệu lực từ 06/5/2025 | Hiệu lực từ khi nào? |

### B15. VBHN65.2026ND-BQP: Văn bản hợp nhất Nghị định về Quy chế khu vực biên giới đất liền nước Cộng hòa xã hội chủ nghĩa Việt Nam

Ký 25-11-2026. Hợp nhất từ Nghị định 34/2014/NĐ-CP ngày 29/4/2014. 24 Điều, 3 chương. Có Điều "(được bãi bỏ)" (Điều 10, Điều 16).

| Đáp án | Cách hỏi khác nhau |
|---|---|
| Điều 3: khu vực biên giới đất liền là xã, phường có một phần địa giới trùng đường biên giới; vành đai biên giới rộng nơi hẹp nhất 100 m, rộng nhất không quá 1.000 m | Khu vực biên giới đất liền là gì? · Vành đai biên giới rộng bao nhiêu? · Giải thích từ ngữ |
| Điều 4: hành vi bị nghiêm cấm (làm hư hỏng mốc quốc giới, cư trú, khai thác trái phép, vượt biên giới làm ruộng, bắn súng qua biên giới…) | Những hành vi nào bị cấm? · Có được chôn cất qua biên giới không? · Bắn súng qua biên giới có được không? |
| Điều 5–9: cư trú; đi vào; hoạt động người, phương tiện; xây dựng dự án; biển báo | Cư trú ở khu vực biên giới cần điều kiện gì? · Vào khu vực biên giới phải làm gì? |
| Điều 11, 12: quản lý hoạt động trong vành đai biên giới; vùng cấm | Trong vành đai biên giới được làm gì? |
| Điều 13–21: trách nhiệm Bộ Quốc phòng; Bộ Công an; Bộ Ngoại giao; Bộ Tài chính; Bộ Công Thương; các bộ, ngành; UBND các cấp; cơ quan, tổ chức khác | Bộ Công an có trách nhiệm gì? · Bộ Ngoại giao làm gì? · UBND cấp nào chịu trách nhiệm? |
| Điều 22: hiệu lực từ 15/6/2014; thay thế Nghị định 34/2000/NĐ-CP ngày 18/8/2000 | Thay thế nghị định nào? · Hiệu lực từ khi nào? |
| Điều 10, 16: được bãi bỏ | Điều nào đã bị bãi bỏ? · Điều 10 còn hiệu lực không? |

---

## Phần B2. Đọc cả tài liệu (thử trên 6256/QĐ-BQP)

Hỏi kèm số hiệu ở câu đầu, các câu sau hỏi nối tiếp.

| Câu hỏi | Đáp án theo văn bản |
|---|---|
| ai ký quyết định này, chức vụ gì ? | Trung tướng Trần Minh Đức, Chủ nhiệm Tổng cục Hậu cần - Kỹ thuật |
| lý do thu hồi là gì ? | Người hành nghề tự đề nghị thu hồi |
| những ai công tác ở Bệnh viện quân y 105 ? | 3 người |
| số giấy phép của Nguyễn Văn Biên và lý do thu hồi là gì ? | QY180100; cá nhân tự đề nghị thu hồi |
| ai ký quyết định này và có mấy điều ? | Trần Minh Đức; 5 Điều |
| mức tiền phạt trong 6256/QĐ-BQP là bao nhiêu ? | Văn bản không có |

---

## Phần C. Văn bản chưa có chữ để chat trả lời

| Tệp | Tình trạng | Cần làm |
|---|---|---|
| QD5041BQP (23 trang, ký bởi Bộ Quốc phòng 22-09-2026) | Bản quét, chưa có lớp chữ | Đưa qua OCR |
| TSQS5997QHNT (4 trang, Bộ Tổng Tham mưu 23-09-2026) | Bản quét, chưa có lớp chữ | Đưa qua OCR |
| TT135.2026BQP (120 trang) | Bản quét, chưa có lớp chữ | Đưa qua OCR |
| TT205.2026BQP (398 trang, quy trình và định mức xác định danh tính hài cốt liệt sĩ còn thiếu thông tin) | Có lớp chữ nhưng **mất dấu tiếng Việt** ("Quy djnh quy trinh va djnh mire…") | OCR lại để chat tìm được theo nghĩa |

---

## Phần D. Lưu ý khi dùng bộ câu hỏi

- **Chữ nhoè do OCR**: ngày hiệu lực, số hiệu có thể sai ký tự. Chat trích nguyên văn, không sửa. Muốn hiển thị đúng thì xem ảnh gốc.
- **Điều lặp số trong văn bản hợp nhất và mẫu biểu**: chat ưu tiên phần chính (dãy Điều tăng dần từ Điều 1) và báo "còn xuất hiện ở trang…".
- **Cấp mật**: mọi câu trả lời kiểm cấp mật ở backend; văn bản cấp 3 trở lên cần vân tay.
- **Thêm cách hỏi mới**: thêm câu vào nhóm đúng trong `backend/src/ai-intents.json`, khởi động lại backend. Câu chat không trả lời được xem bằng `node scripts/xem-nhat-ky-chat.js --loc khong-tra-loi` (nhật ký chat ghi mọi câu hỏi và câu trả lời).

## Bộ câu hỏi theo kho văn bản (`scripts/bo-cau-hoi/kho/`)

Chạy bằng `node ..\scripts\do-chat-ai.js kho` từ thư mục `backend/`; `--bo <tên tệp>` chọn một bộ, `--tiep` chạy tiếp lượt đang dở.

| Tệp | Nội dung |
|---|---|
| `tu-dong-0-loc.json`, `tu-dong-1-loc.json` | Câu tổng hợp sinh bằng model, đã lọc (bản chưa lọc ở `goc/`) |
| `hay-hoi.json` | Câu người dùng hay hỏi về một văn bản |
| `kiem-1.json`, `kiem-2.json` | Cách nói khác, để kiểm tra sau khi sửa |
| `cau-kho.json` | Bộ câu khó |
| `test-tay.md` | Câu để thử trực tiếp trên khung chat |

Công cụ tạo và phân tích: `tao-bo-cau-tu-dong.js`, `tao-bo-hay-hoi.js`, `loc-bo-cau.js`, `phan-tich-kho.js`. Đáp án sinh tự động có câu sai, nên đọc tay trước khi kết luận chat sai. Muốn chạy model trên Kaggle hoặc Colab xem `scripts/kaggle/` (chỉ dùng với tài liệu không mật).

## Bộ đo chat AI (đọc cây điều khoản và năm ranh giới)

`scripts/do-chat-ai.js` (chạy từ thư mục `backend/`, chỉ đọc CSDL) dùng chính các tệp `scripts/bo-cau-hoi/questions-da-cach-noi-*.json` (203 câu dương, có "neo" là đoạn chữ phải nằm trong câu trả lời) và `cau-am-tinh.json` (36 câu âm tính, phải bị từ chối):

```cmd
node ..\scripts\do-chat-ai.js quyen       :: phân quyền, không gọi model, vài giây
node ..\scripts\do-chat-ai.js ranhgioi    :: thẩm quyền + chỉ dẫn cài trong tài liệu, không gọi model
node ..\scripts\do-chat-ai.js dung --moi 4 :: độ đúng, lấy mẫu cứ 4 câu 1 (gọi model, khoảng 20 giây/câu trên CPU)
node ..\scripts\do-chat-ai.js am           :: câu âm tính phải từ chối
node ..\scripts\do-chat-ai.js so-sanh cu.json moi.json
```

Ollama phải có model (`qwen2.5:3b`, `bge-m3`); bộ đo tự dừng nếu thiếu. `scripts/do-fact-check.js` chạy lại các luật kiểm câu trả lời trên kết quả đã thu (`dung --trace 1`) mà không gọi model; `scripts/do-reranker-onnx.py` đo reranker int8.
