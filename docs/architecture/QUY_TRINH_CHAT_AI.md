# Quy trình chat AI: từ câu hỏi đến câu trả lời

Mô tả theo mã ngày 2026-12-25: `backend/src/ai-routes.js` (route `POST /api/ai/chat`) và `backend/src/ai-clause.js`.

## Nguyên tắc chung

1. **Kiểm quyền trước, trả lời sau.** Cấp mật và xác thực được kiểm ở backend.
2. **Đường chắc chắn trước, model sau.** Câu nào lấy được thẳng từ cơ sở dữ liệu thì không gọi model.
3. **Model chỉ được dùng các đoạn đã đưa**, và đường đọc theo câu còn kiểm lại từng dòng.
4. Gặp đường nào trả lời được thì **dừng ở đó**, các đường sau không chạy.

## Sơ đồ tổng thể

```mermaid
flowchart TD
    A["Người dùng gõ câu hỏi<br/>khung chat chung hoặc trong một văn bản"] --> B["B1. Kiểm quyền AI_QUERY và cấp mật hiệu lực"]
    B --> C["B2. Chuẩn hoá câu hỏi<br/>khôi phục dấu, mở viết tắt, sửa số hiệu gõ nhầm"]
    C --> D{"B3. Nhờ AI phê duyệt, ký, xoá...?"}
    D -- Có --> D1["Trả lời: AI chỉ tra cứu và giải thích"]
    D -- Không --> E{"B4. Hỏi đích danh văn bản chưa mở khoá?"}
    E -- Có --> E1["Báo cần quét vân tay hoặc PIN"]
    E -- Không --> F{"B5. Câu nhiều vế?"}
    F -- Có --> F1["Tách từng vế, mỗi vế chạy lại quy trình, rồi ghép"]
    F -- Không --> G{"B6. Lấy được thẳng từ cơ sở dữ liệu?"}
    G -- Có --> G1["Trả lời từ SQL, không gọi model"]
    G -- Không --> H{"B7. Hỏi số tiền mà văn bản không có số tiền nào?"}
    H -- Đúng --> H1["Nói rõ văn bản không nêu"]
    H -- Không --> I{"B8. Hỏi Điều, ngày, người ký,<br/>tổng quan, tra từ khoá?"}
    I -- Có --> I1["Trích nguyên văn từ cơ sở dữ liệu<br/>câu hỏi tổng quan thì model đọc cả văn bản"]
    I -- Không --> J{"B9. Đọc theo câu có mã"}
    J -- Trả lời được --> J1["Đáp thẳng, hoặc model tóm tắt đã kiểm, hoặc nguyên văn"]
    J -- Không --> M{"B10. Đọc cả văn bản ngắn, hoặc hiểu theo nghĩa?"}
    M -- Được --> M1["Model đọc toàn văn, hoặc trích đoạn sát nghĩa"]
    M -- Không --> K{"B11. Boxchat cổng 8001 trả lời được?"}
    K -- Có --> K1["Tìm đoạn + model, backend kiểm lại quyền trích dẫn"]
    K -- Không --> L["B12. SQL dự phòng<br/>tìm theo từ khoá, vẫn lọc cấp mật"]
    D1 & E1 & F1 & G1 & H1 & I1 & J1 & M1 & K1 & L --> Z["Gửi về trình duyệt<br/>câu trả lời + trích dẫn số trang"]
```

## Chi tiết từng bước

| Bước | Việc làm | Tệp chính | Gọi model? |
|---|---|---|---|
| B1 | Kiểm quyền `AI_QUERY`. Chat chung mặc định chỉ tìm cấp 1-2; quét vân tay mở cấp 3, vân tay và PIN mở cấp 4-5. Ghi nhật ký. | `ai-guard.js` | Không |
| B2 | Khôi phục dấu cho câu gõ không dấu; "TT 137" thành "Thông tư 137"; sửa dấu gạch sai trong số hiệu. | `ai-khoi-phuc-dau.js`, `doc-code.js` | Không |
| B3 | Chặn việc ngoài thẩm quyền của AI. | `ai-boundary.js` | Không |
| B4 | Báo cần mở khoá khi người hỏi đủ quyền nhưng chưa xác thực. | `ai-messages.js` | Không |
| B5 | Tách câu 2-3 ý, trả lời từng ý rồi ghép. | `ai-tach-ve.js` | Tuỳ từng ý |
| B6 | Đếm Điều/khoản, Điều không tồn tại, liệt kê theo người ký, đếm và liệt kê tài liệu. | `ai-tra-cuu.js`, `ai-followup.js`, `ai-chat-helpers.js` | Hầu như không |
| B7 | Hỏi mức tiền, lệ phí trong văn bản không có số tiền nào thì nói rõ là không nêu. | `ai-clause.js` | Không |
| B8 | "Điều N", ngày ban hành, người ký; hỏi "nói về gì", "điểm quan trọng" thì model đọc cả văn bản; văn bản không có trong kho thì trích chỗ văn bản khác nhắc tới; chưa rõ "văn bản này" thì hỏi lại; tra tên, từ khoá; hiểu theo nghĩa khi tìm thấy chắc chắn. | `ai-article.js`, `ai-tra-cuu.js`, `ai-semantic.js` | Chỉ khi đọc cả văn bản |
| B9 | Xem sơ đồ riêng bên dưới. | `ai-clause.js`, `ai-dap-thang.js` | Tuỳ nhánh |
| B10 | Đọc cả văn bản ngắn; không được thì chọn đoạn sát nghĩa nhất. | `ai-whole-doc.js`, `ai-semantic.js` | Có thể |
| B11 | Gửi sang boxchat: tìm từ khoá + vectơ, model viết câu trả lời, không được thì trích nguyên văn. Backend kiểm lại quyền của mọi đoạn đã dùng. | `ai-routes.js`, `boxchat/core/agent_tutor.py` | Có |
| B12 | Khi AI tắt hoặc lỗi: tìm theo từ khoá trong SQL, giữ đúng văn bản đang nói tới. | `ai-routes.js` | Không |

## Bên trong B9: đọc theo câu có mã

```mermaid
flowchart TD
    A["Xác định đúng một văn bản<br/>theo số hiệu, tên, lượt hỏi trước hoặc văn bản đang mở"] --> B{"Hỏi đúng Điều / khoản / điểm?"}
    B -- Có --> B1["Trả nguyên văn nút đó trong cây điều khoản"]
    B -- Không --> C{"Văn bản không hề có thông tin được hỏi?"}
    C -- Đúng --> C1["Nói rõ văn bản không nêu"]
    C -- Không --> D{"Tên một Điều nằm trọn trong câu hỏi?"}
    D -- Có --> D1["Trả nguyên Điều đó"]
    D -- Không --> E{"Ai / cơ quan nào / ngày nào,<br/>có câu trùng lời hỏi?"}
    E -- Có --> E1["Đáp thẳng phần còn thiếu, không gọi model"]
    E -- Không --> F["Chọn câu ứng viên: từ khoá + vectơ"]
    F --> G["Xếp hạng lại, lấy thêm ý con và câu dẫn chiếu"]
    G --> H["Model trả lời, mỗi dòng phải ghi mã câu nguồn"]
    H --> I{"Bộ kiểm: mã đúng? số có trong nguồn?<br/>không đảo phủ định? đúng chủ thể?"}
    I -- Còn dòng đạt --> I1["Câu trả lời tóm tắt + số trang"]
    I -- Không dòng nào đạt --> I2["Trích nguyên văn các câu sát nhất"]
    I -- Model nói không có --> I3["Chuyển sang đường khác"]
```

## Câu trả lời trả về gồm gì

- Lời chào theo chức vụ người hỏi.
- Nội dung, kèm số trang và vị trí Điều/khoản.
- Ghi chú "AI tóm tắt…, đối chiếu bản gốc" khi có model viết.
- Lưu ý chất lượng đọc trang (ở đường đọc theo câu).
- Thẻ trích dẫn để mở đúng trang; tài liệu cấp 3 trở lên đòi xác thực.
- Trường `retrieval_mode` cho biết đường nào đã trả lời.

## Thời gian tham khảo

Đo trên máy dev (CPU, model 3B), 700 câu, lấy trung vị:

| Đường | Giây |
|---|---|
| Lấy thẳng từ SQL, trích Điều, tra cứu | dưới 2 |
| Đọc theo câu, boxchat (có model) | 25 đến 50 |
| Đọc cả văn bản | khoảng 85 |
| Câu nhiều vế | khoảng 100 |

## Điểm yếu đã biết

- Câu liệt kê theo **cơ quan ban hành** ("những tài liệu của Bộ Quốc phòng") chưa có đường lấy từ cơ sở dữ liệu, rơi sang boxchat và trả danh sách thiếu.
- Bộ kiểm chỉ xét câu trả lời có khớp nguồn, chưa xét có đúng điều được hỏi.
