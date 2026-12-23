# Ghi chú lỗi chat AI (đo ngày 23/12/2026, bộ 32 câu 6984 + 6820, model qwen2.5:3b)

Bộ câu này nhỏ (hai văn bản có trên máy dev). Chạy: `cd backend && node ../scripts/do-chat-ai.js dung --trace 1 --bank ../scripts/bo-cau-hoi/dev-6984-6820 --out kq.json`
rồi `node ../scripts/do-ty-le-nguyen-van.js kq.json --chi-tiet`. Khi có đủ 9 văn bản chỉ cần bỏ `--bank` (bộ 203 câu).
"Đúng theo neo" là thước đo thô: nguyên văn dán sẵn câu nguồn nên dễ chứa neo, không có nghĩa trả lời hay hơn.

## Số liệu trước/sau khi ép định dạng (AI_STRUCTURED_FORMAT)
| | Cách cũ | Ép định dạng |
|---|---|---|
| Câu lùi về nguyên văn | 17/32 (53%) | 12/32 (38%) |
| Dòng model viết bị bỏ | 29/42 (69%) | 17/37 (46%) |
| Lý do `khong-ma` | 11 | 1 |
| Đúng theo neo, tổng | 25/32 | 27/32 (trong dao động, chưa kết luận được) |
| Thời gian một câu | 11,7 giây | 11,7 giây |
Quyết định: giữ, mặc định bật (tắt bằng `AI_STRUCTURED_FORMAT=0`). **Chưa chốt** cho đến khi đo lại trên 60-100 câu hoặc bộ 203 câu.

## 1. Model 3B "đầu hàng" khi gặp schema
Lần chạy đầu (schema cho phép mảng rỗng), 17/30 câu model trả `{"lines": []}`. Đã chặn bằng `minItems: 1` và coi kết quả rỗng là hỏng (lùi về cách hỏi thường).
Nhưng tỷ lệ 17/30 đáng hiểu: có thể 3B không hiểu schema, hoặc không hiểu câu hỏi, hoặc thấy nguồn không có đáp án. Chưa phân biệt được.
Dùng làm dữ liệu khi cân nhắc nâng 7B: cần chạy lại với 7B và đếm cùng chỉ số này.

## 2. Hai câu sai ý (không chặn việc giữ ép định dạng)

### 2a. "Thủ tục hành chính số 1 bị bãi bỏ là thủ tục gì?" (6984) — neo: "thành lập trung tâm giáo dục quốc phòng"
- Model viết: "Thủ tục hành chính số 1 bị bãi bỏ là thủ tục hành chính số 1 tại Quyết định số 2153/QĐ-BQP ngày 19 tháng 5 năm 2025…" [S8][S17][S27]
- Nguồn được chọn: S8, S12, S15, S17, S23, S27. **Không có S28** (hàng 1 của bảng: "Thủ tục thành lập trung tâm giáo dục quốc phòng và an ninh").
- Đáp án đúng nằm ở S28. S27 chỉ là hàng tiêu đề cột.
- Kết luận sơ bộ: **lỗi nguồn truy xuất** (hàng bảng không được chọn vì không chứa chữ của câu hỏi). Model chỉ diễn đạt lại nguồn sai. Nâng model không sửa được.

### 2b. "Cơ quan nào thực hiện các thủ tục bị bãi bỏ trong Quyết định 6984?" — neo: "Cục Dân quân tự vệ"
- Model viết: "…là Tổng Tham mưu trưởng, Thủ trưởng các cơ quan" [S27]
- Nguồn được chọn: S8, S15, S17, S23, S25, S27. **Không có S28-S30** (các hàng bảng có "Cục Dân quân tự vệ/Bộ Tổng Tham mưu").
- Cụm "Tổng Tham mưu trưởng, Thủ trưởng…" không có trong bất kỳ nguồn nào được đưa (nó nằm ở S13/S18), tức model **bịa từ kiến thức/ngữ cảnh khác** rồi gắn mã S27 (hàng tiêu đề có chữ "Cơ quan thực hiện").
- Kết luận sơ bộ: hai lỗi chồng nhau: (1) nguồn thiếu các hàng bảng; (2) model nói ngoài nguồn và **verifyAnswer cho qua** (false accept: dòng này chỉ cần trùng đủ chữ với tiêu đề cột + câu hỏi). Cần xem luật `lech-nghia`/`fact` có kiểm được cụm lạ không.

## Việc kế tiếp (đề xuất)
- Truy xuất bảng: khi chọn một hàng bảng thì kéo cả hàng tiêu đề, và ngược lại khi chọn hàng tiêu đề thì kéo vài hàng dữ liệu đầu (tương tự `expandLeads`).
- Soi luật bỏ dòng `sai-vai-tro` (4/17 dòng còn bị bỏ, có ca oan: "Binh chủng Hóa học chịu trách nhiệm chủ trì").
- Đổi nguồn nhánh lùi sang các câu model đã trích (nay ids có cấu trúc nên dễ làm).
- Đo lại trên 60-100 câu trước khi chốt ép định dạng.
