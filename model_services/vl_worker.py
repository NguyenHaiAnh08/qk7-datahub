"""Isolate native OCR so deadlines release the model slot. / Tách OCR để trả lượt khi quá hạn."""
from multiprocessing import get_context
import time


def _serve(pipe, config, root):
    from Luong1_Nap_Tai_Lieu.vision import Vision
    from runtime_support.threads import configure
    # The isolated worker runs a single inference. / Tiến trình riêng chỉ chạy một tác vụ VL.
    configure(dict(config, cpu_model_slots=1, model_cpu_threads=min(4, int(config.get("model_cpu_threads",4)))))
    vision = Vision(config, root, shared=False)
    with pipe:
        while True:
            try:
                image = pipe.recv()
            except EOFError:
                return
            try:
                pipe.send((True, vision.read_vl(image)))
            except Exception as error:
                pipe.send((False, type(error).__name__))


class VLWorker:
    """Called under the VL lock, one model per service. / Dùng trong khóa VL, một model cho mỗi dịch vụ."""

    def __init__(self, config, root):
        self.config, self.root = config, root
        self.process = self.pipe = None

    def close(self):
        if self.process is None:
            return False
        self.pipe.close()
        if self.process.is_alive():
            self.process.terminate()
        self.process.join(timeout=2)
        if self.process.is_alive():
            self.process.kill()
            self.process.join()
        self.process.close()
        self.process = self.pipe = None
        return True

    def read(self, image, expires):
        if not self.process or not self.process.is_alive():
            self.close()
            ctx = get_context("spawn")
            parent, child = ctx.Pipe()
            proc = ctx.Process(target=_serve, args=(child, self.config, self.root), daemon=True)
            try:
                proc.start()
            except BaseException:
                parent.close()
                raise
            finally:
                child.close()
            self.process, self.pipe = proc, parent
        try:
            self.pipe.send(image)
            if not self.pipe.poll(max(0, expires-time.time()-.5)):
                raise TimeoutError("VL_INFERENCE_TIMEOUT")
            success, result = self.pipe.recv()
            if not success:
                raise RuntimeError("VL_FAILED: " + result)
            return result
        except BaseException:
            self.close()
            raise
