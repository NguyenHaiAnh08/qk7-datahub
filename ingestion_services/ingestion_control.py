"""Control signals shared by ingestion persistence and orchestration. / Tín hiệu điều khiển dùng chung giữa lưu trữ và điều phối nạp."""


class ReadingPaused(Exception):
    """Paused documents can resume from their checkpoints. / Tài liệu được tạm dừng, có thể tiếp tục từ checkpoint."""
