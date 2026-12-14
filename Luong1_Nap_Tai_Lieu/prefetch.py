"""Prefetch the next batch while the encoder processes the current one. / Chuẩn bị lô tiếp theo trong khi encoder đang làm việc với lô hiện tại."""
from concurrent.futures import ThreadPoolExecutor


def prefetch(source):
    """Keep at most one pending batch and propagate producer errors for checkpoint resume. / Một lô chờ tối đa; truyền lỗi producer về worker để tiếp tục từ checkpoint."""
    # Use a distinct sentinel to separate end-of-stream from source values. / Dấu kết thúc riêng giúp phân biệt hết dữ liệu với bất kỳ giá trị nào do nguồn trả về.
    end = object()
    with ThreadPoolExecutor(max_workers=1) as producer:
        future = producer.submit(next, source, end)
        # result() waits for the prepared batch and propagates producer errors. / result() chờ lô đang chuẩn bị và chuyển lỗi từ luồng đọc về nơi tiêu thụ.
        while (batch := future.result()) is not end:
            future = producer.submit(next, source, end)
            # Submit the next read before yielding the current batch to the encoder. / Lượt đọc kế tiếp đã được gửi trước khi trao lô hiện tại cho encoder.
            yield batch
