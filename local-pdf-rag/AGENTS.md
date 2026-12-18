# Kiểm tra sau chỉnh sửa

Chỉ sửa những phần và dòng cần thiết để thực hiện yêu cầu.

Sau mỗi nhóm chỉnh sửa, rà lại cấu trúc mã, các tham chiếu và luồng xử lý bị ảnh hưởng. Với thay đổi giao diện, kiểm tra trực tiếp hành vi và bố cục trên trình duyệt ở kích thước phù hợp. 

Ưu tiên reused code, module hóa, nhóm các file code tương đồng vào những folder phù hợp, mỗi file chỉ tối đa 500 dòng và comment cụ thể vào từng phần (comment ngắn gọn dễ hiểu bằng song ngữ tiếng Anh và tiếng Việt). Thực hiện cho đến khi hoàn thành, không giới hạn thời gian. Nếu quá trình thực hiện sửa chữa cần thêm các file hay nội dung nào hãy hỏi tôi bổ sung, không ngắt quy trình thực hiện.

Phải kiểm nghiệm kết quả vượt qua các file tests trước khi bàn giao. Sửa lỗi phát hiện được và kiểm tra lại. Ghi rõ những phần chưa xác minh.

Token Efficiency Rules:

- Be concise and avoid unnecessary explanations.
- Do not repeat information already established.
- Do not restate my entire request.
- Only show relevant code changes.
- Avoid generating unnecessary documentation.
- Summarize findings before expanding.
- Ask before performing large implementations.
- Prioritize actionable answers over lengthy explanations.

Inspect only the files relevant to this task.

Start with:

1. Project structure
2. Relevant source files
3. Dependencies directly related to the task

Do not read unrelated files.

Implement the requested change.
Report only:

- Files modified
- Key changes
- Tests performed
- Remaining issues