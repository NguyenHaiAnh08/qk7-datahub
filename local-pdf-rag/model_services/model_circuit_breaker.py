"""Thread-safe per-backend circuit breaker with one half-open probe. / Circuit breaker an toàn đa luồng, chỉ một lượt thử ở trạng thái nửa mở."""
from threading import Lock
import time


class CircuitBreaker:
    def __init__(self,threshold=2,cooldown=60,clock=time.monotonic):
        """Configure the failure threshold and retry cooldown. / Thiết lập ngưỡng lỗi và thời gian chờ thử lại."""
        self.threshold=max(1,int(threshold));self.cooldown=max(0,float(cooldown))
        self.clock=clock;self.lock=Lock();self.failures=0;self.until=None;self.probing=False

    def enter(self):
        """Decide whether the next inference attempt may run. / Quyết định có cho chạy lượt suy luận tiếp theo."""
        with self.lock:
            if self.until is None:return
            if self.clock()<self.until or self.probing:raise RuntimeError('MODEL_CIRCUIT_OPEN')
            self.probing=True

    def success(self):
        """Clear the failure state after successful inference. / Xóa trạng thái lỗi sau suy luận thành công."""
        with self.lock:
            self.failures=0;self.until=None;self.probing=False

    def failure(self):
        """Record a failure and start the cooldown when needed. / Ghi nhận lỗi và bắt đầu thời gian chờ khi cần."""
        with self.lock:
            self.failures+=1
            if self.probing or self.failures>=self.threshold:self.until=self.clock()+self.cooldown
            self.probing=False

    def abandon(self):
        """Admission failure is not evidence that the model itself failed. / Không được coi lỗi nhận lượt là model tự lỗi."""
        with self.lock:self.probing=False

    def state(self):
        """Report the current circuit state. / Báo trạng thái circuit hiện tại."""
        with self.lock:
            if self.until is None:return 'CLOSED'
            return 'OPEN' if self.clock()<self.until else 'HALF_OPEN'
