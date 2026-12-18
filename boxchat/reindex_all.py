"""
reindex_all.py - ĐÃ NGỪNG DÙNG.

Bản cũ quét thẳng thư mục uploads rồi tự gán cấp mật theo tên tệp hoặc theo thứ tự,
nên tài liệu mật có thể vào kho AI với cấp thấp hơn trong CSDL.

Nạp lại kho: gọi POST /api/ai/sync-all trên backend (quyền AI_SYNC).
Backend gửi danh sách tài liệu kèm cấp mật lấy từ CSDL.
"""

import sys

if __name__ == "__main__":
    sys.exit("reindex_all.py đã ngừng dùng. Hãy gọi POST /api/ai/sync-all trên backend.")
