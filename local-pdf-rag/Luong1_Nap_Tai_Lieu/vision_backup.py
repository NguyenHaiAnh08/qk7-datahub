"""Read content and compare normalized coordinates for source evidence. / Đọc nội dung và đối chiếu theo tọa độ chuẩn hóa để lưu bằng chứng."""

import json
import os
import re
import subprocess
from functools import cached_property
from pathlib import Path

import pymupdf

# Extract dates, rates and decimals to compare readings of the same region. / Tách các chuỗi số như ngày, tỷ lệ và số thập phân để so hai bản đọc của cùng vùng.
NUMBER = re.compile(r"(?<!\w)\d+(?:[.,/:-]\d+)*(?:\s?%)?")


def box(rect, width, height):
    """Normalize to page ratios to fuse native PDF and OCR image regions. / Đổi tọa độ sang tỷ lệ trang để hợp nhất PDF và ảnh OCR."""
    return [value / scale for value, scale in zip(rect, (width, height) * 2)]


def region(text, bounds, engine, confidence=1.0, **extra):
    """Normalize regions into a shared reader structure. / Chuẩn hóa dữ liệu vùng để các bộ đọc dùng chung một cấu trúc."""
    return dict(text=text, box=list(bounds), engine=engine, score=confidence, **extra)


def overlap(left, right):
    """Measure overlap over the smaller region to match lines with text groups. / Đo phần diện tích giao trên vùng nhỏ hơn để ghép dòng với cụm chữ."""
    x0, y0, x1, y1 = left
    a0, b0, a1, b1 = right
    # Divide by the smaller area, so a fully contained line has coverage one. / Mẫu số là diện tích vùng nhỏ hơn nên một dòng nằm trọn trong khối lớn có độ phủ bằng 1.
    area = min((x1-x0)*(y1-y0), (a1-a0)*(b1-b0))
    return max(0, min(x1,a1)-max(x0,a0))*max(0,min(y1,b1)-max(y0,b0))/max(area, 1e-9)


class Vision:
    """Load readers lazily so reliable PDFs use the lightweight path. / Khởi tạo bộ đọc khi cần để trang PDF tốt đi theo đường xử lý nhẹ."""

    def __init__(self, config, models):
        """Reuse one reader configuration and recognizers across pages. / Giữ một bộ cấu hình và tái sử dụng bộ nhận dạng giữa các trang."""
        self.config = config
        self.models = models
        from .layout import Layout

        self.layout = Layout(models, config)

    @cached_property
    def paddle(self):
        """Load both local OCRv6 checkpoints and retain input-image coordinates. / Nạp hai checkpoint OCRv6 tại chỗ và giữ hệ tọa độ ảnh đầu vào."""
        from paddleocr import PaddleOCR

        # Detection locates text and recognition reads it; both use local weights. / det tìm vị trí chữ, rec đọc chữ ở vị trí đó. Cả hai lấy trọng số trong kho model.
        det, rec = [self.models / self.config[key] for key in ("det", "rec")]
        for path in (det, rec):
            if not path.is_dir():
                raise FileNotFoundError(path)
        return PaddleOCR(
            text_detection_model_name="PP-OCRv6_medium_det",
            text_recognition_model_name="PP-OCRv6_medium_rec",
            text_detection_model_dir=str(det), text_recognition_model_dir=str(rec),
            use_doc_orientation_classify=False, use_doc_unwarping=False,
            use_textline_orientation=False, device=self.config["paddle_device"],
            enable_mkldnn=False,
        )

    def tesseract(self, image, width, height):
        """Use TSV text, coordinates and confidence for each line. / Dùng TSV để lấy chữ, tọa độ và độ tin cậy cho từng dòng."""
        import csv
        import io

        args = [self.config["tesseract"], str(image), "stdout", "-l", "vie+eng",
                "--tessdata-dir", str(self.models / self.config["tessdata"]), "tsv"]
        raw = subprocess.check_output(args, timeout=180, encoding="utf-8")
        lines = {}
        for row in csv.DictReader(io.StringIO(raw), delimiter="\t", quoting=csv.QUOTE_NONE):
            # TSV level 5 contains words; block, paragraph and line keys group evidence regions. / TSV cấp 5 là từng từ. Khóa khối, đoạn và dòng gom các từ thành một vùng bằng chứng.
            if row["level"] == "5" and row["text"].strip():
                key = tuple(row[k] for k in ("block_num", "par_num", "line_num"))
                lines.setdefault(key, []).append(row)
        result = []
        for words in lines.values():
            left = [int(w["left"]) for w in words]
            top = [int(w["top"]) for w in words]
            # Union word boxes into a line box; average confidence is scaled by 100. / Ghép hộp bao các từ thành hộp của cả dòng. Điểm dòng là trung bình độ tin cậy chia 100.
            right = [x + int(w["width"]) for x, w in zip(left, words)]
            bottom = [y + int(w["height"]) for y, w in zip(top, words)]
            result.append(region(" ".join(w["text"] for w in words),
                                 box((min(left), min(top), max(right), max(bottom)), width, height),
                                 "tesseract", sum(float(w["conf"]) for w in words)/len(words)/100))
        return result

    def reread(self, image, width, height):
        """Use OCRv6 detection/recognition lines to supplement weak Tesseract regions. / Lấy các dòng det → rec từ OCRv6 để bổ sung vùng Tesseract đọc yếu."""
        result = []
        for prediction in self.paddle.predict(str(image)):
            data = prediction.json["res"]
            # Pair text, boxes and scores at matching indexes in Paddle result arrays. / Ghép văn bản, hộp và điểm ở cùng vị trí trong ba mảng kết quả của Paddle.
            for text, bounds, score in zip(data["rec_texts"], data["rec_boxes"], data["rec_scores"]):
                result.append(region(text, box(bounds, width, height), "paddle", float(score)))
        return result

    @cached_property
    def paddle_vl(self):
        """Initialize PaddleOCR-VL from two local inference folders. / Khởi tạo PaddleOCR-VL bằng hai thư mục inference cục bộ."""
        from paddleocr import PaddleOCRVL

        layout = self.models / self.config["vl_layout"]
        recognition = self.models / self.config["vl_rec"]
        for path in (layout, recognition):
            if not path.is_dir():
                raise FileNotFoundError(path)
        return PaddleOCRVL(
            pipeline_version=self.config["vl_version"],
            layout_detection_model_dir=str(layout), vl_rec_model_dir=str(recognition),
            use_doc_orientation_classify=False, use_doc_unwarping=False,
            device=self.config["paddle_device"],
            enable_mkldnn=False,
        )

    def read_vl(self, image):
        """Read weak regions and normalize result boxes to crop coordinates. / Đọc vùng yếu và chuyển bbox của kết quả về tỷ lệ ảnh cắt."""
        from PIL import Image

        with Image.open(image) as raster:
            width, height = raster.size
        result = []
        for prediction in self.paddle_vl.predict(str(image)):
            # Each block retains its content label and relative coordinates in the VL input. / Mỗi khối giữ nhãn loại nội dung cùng tọa độ tương đối trong ảnh gửi cho VL.
            for block in prediction.json["res"]["parsing_res_list"]:
                result.append(region(block["block_content"],
                                     box(block["block_bbox"], width, height), "paddle_vl",
                                     .8, kind=block["block_label"]))
        return result

    def external(self, engine, image):
        """Use a local JSON runner to load checkpoints with their proper runtime. / Gọi runner cục bộ có hợp đồng JSON để dùng checkpoint theo đúng runtime."""
        command = self.config["runners"].get(engine)
        if not command:
            if engine == "oxr":
                from .special import table_read
                return table_read(image, self.config["oxr_port"])
            if engine == "paddle_vl":
                return self.read_vl(image)
            raise RuntimeError(f"Thiếu runners.{engine} trong config.json")
        # Substitute runner arguments and parse stdout regions. / Thay biến trong từng đối số của runner và đọc danh sách regions từ stdout.
        values = {"image": str(image), "models": str(self.models)}
        output = subprocess.check_output([arg.format_map(values) for arg in command],
                                         encoding="utf-8", timeout=600, env=os.environ.copy())
        result = json.loads(output)["regions"]
        for item in result:
            bounds = item["box"]
            # Require positive-area boxes with all four coordinates in the 0–1 range. / Runner phải trả hộp có diện tích dương với cả bốn tọa độ nằm trong khoảng 0–1.
            if len(bounds) != 4 or not (0 <= bounds[0] < bounds[2] <= 1 and
                                        0 <= bounds[1] < bounds[3] <= 1):
                raise ValueError(f"Tọa độ không hợp lệ từ {engine}")
            item.update(engine=engine, score=float(item.get("score", 0.8)))
        return result

    def extract(self, page, folder, page_no):
        """Process pages, save page images and retain conflicting readings. / Xử lý trang, lưu ảnh gốc theo trang và ghi lại các cách đọc xung đột."""
        width, height = page.rect.width, page.rect.height
        # Sơ đồ 01 · Bước 3 · Kiểm tra lớp chữ và bố cục bằng PyMuPDF.
        # Xét chữ, ảnh, dấu hiệu nhiều cột và bảng trước khi chọn bộ đọc.
        native = []
        images = []
        for item in page.get_image_info():
            bounds = box(pymupdf.Rect(item["bbox"]) * page.rotation_matrix, width, height)
            # Only images covering over 2% of a page trigger OCR consideration. / Chỉ coi ảnh chiếm hơn 2% diện tích trang là tín hiệu cần xét OCR.
            if (bounds[2]-bounds[0])*(bounds[3]-bounds[1]) > 0.02:
                images.append(bounds)
        # Read native PDF text and coordinates without embedding pixel data in text dictionaries. / Đọc chữ và tọa độ từ lớp PDF, bỏ dữ liệu điểm ảnh khỏi từ điển văn bản.
        flags = pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES
        for block in page.get_text("dict", flags=flags)["blocks"]:
            for line in block["lines"]:
                text = "".join(span["text"] for span in line["spans"])
                if text.strip():
                    rect = pymupdf.Rect(line["bbox"]) * page.rotation_matrix
                    native.append(region(text, box(rect, width, height), "pdf"))

        # Chỉ xem chữ đủ tốt khi tỷ lệ ký tự lỗi thấp và có nội dung đọc được.
        # Sơ đồ 01 · Bước 3 · Lớp chữ đạt.
        # Giữ nguyên văn và tọa độ của các dòng PDF vượt bộ lọc chất lượng.
        valid = [r for r in native if quality(r["text"])]
        # Nearly aligned, horizontally separated lines suggest a multi-column layout. / Hai dòng gần ngang hàng và cách nhau theo chiều ngang gợi ý bố cục nhiều cột.
        columns = any(a["box"][2] + .035 < b["box"][0] and
                      abs(a["box"][1] - b["box"][1]) < .012
                      for a in valid[:300] for b in valid[:300])
        table = bool(page.find_tables().tables)
        tables_suspect = table or not valid
        reviews = []
        if not native and not images and not table and not page.get_drawings():
            return [], []
        if images or len(valid) != len(native) or not valid or columns or table:
            # Cap rendering at 3× zoom and a 3,000-pixel longest edge. / Giới hạn độ phóng đại ở 3 lần và cạnh dài ảnh kết xuất ở 3.000 pixel.
            zoom = min(3, 3000 / max(width, height))
            pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
            image = folder / f"{page_no}.png"
            pix.save(image)
            if images or len(valid) != len(native) or not valid:
                try:
                    # Sơ đồ 01 · Bước 3 · Scan chữ thông thường.
                    # Thử Tesseract vie+eng; PP-OCRv6 medium det/rec đọc lại khi lỗi hoặc kết quả yếu.
                    scan = self.tesseract(image, pix.width, pix.height)
                except (FileNotFoundError, subprocess.SubprocessError):
                    scan = self.reread(image, pix.width, pix.height)
                # Compare against OCRv6 when lines are missing or confidence falls below 0.75. / Khi thiếu dòng hoặc gặp điểm dưới 0,75, đối chiếu với lượt đọc OCRv6.
                if not scan or any(r["score"] < .75 for r in scan):
                    merge(scan, self.reread(image, pix.width, pix.height), reviews)
                if not scan or any(r["score"] < .55 for r in scan):
                    # Dưới 0,55 thì cắt vùng đọc lại bằng VL. Nếu rỗng, dùng toàn trang.
                    # Sơ đồ 01 · Bước 4 · Ảnh nghiêng, cong hoặc mờ.
                    # Nhánh PaddleOCR-VL chọn vùng theo điểm OCR dưới 0,55 hoặc kết quả rỗng.
                    weak = [r for r in scan if r["score"] < .55] or [
                        region("", [0, 0, 1, 1], "scan")]
                    for item in weak:
                        merge(scan, self.crop_read("paddle_vl", page, folder, page_no, item["box"]), reviews)
                merge(valid, scan, reviews)
            # Sơ đồ 01 · Bước 3 · Bố cục nhiều cột hoặc bảng.
            # Mặc định dùng Docling Heron và TableFormer FAST để lấy thứ tự vùng và ô bảng.
            if columns or tables_suspect:
                layout = (self.external("docling", image) if "docling" in self.config["runners"]
                          else self.layout.read(image))
                merge(valid, [r for r in layout if r.get("kind") != "table"], reviews)
                valid.extend(r for r in layout if r.get("kind") == "table")
                # Với trang nhiều cột, ưu tiên runner Ovis, sau đó đến dịch vụ Ovis rồi thứ tự Docling.
                # Sơ đồ 01 · Bước 4 · Trang sai thứ tự đọc.
                # Dấu hiệu nhiều cột kích hoạt OvisOCR2 khi đã cấu hình runner hoặc cổng dịch vụ.
                if columns and "ovis" in self.config["runners"]:
                    ordered = self.external("ovis", image)
                    merge(ordered, valid, reviews)
                    valid = ordered
                elif columns and self.config.get("ovis_port"):
                    from .special import ordered
                    valid = ordered(image, valid, self.config["ovis_port"])
                elif columns:
                    merge(layout, valid, reviews)
                    valid = layout
                if table or any(r.get("kind") in {"table", "formula"} for r in layout):
                    targets = [r for r in layout if r.get("kind") in {"table", "formula"}]
                    # Use the full page for table rereading when no target box is available. / Nếu PDF báo có bảng nhưng thiếu hộp đích, dùng toàn trang làm vùng đọc lại.
                    if table and not targets:
                        targets = [region("", [0, 0, 1, 1], "pdf")]
                    for target in targets:
                        # Sơ đồ 01 · Bước 4 · Bảng hoặc công thức còn lỗi.
                        # Khi có OXR, gửi vùng bảng/công thức được phát hiện để đọc lại.
                        if "oxr" in self.config["runners"] or self.config.get("oxr_port"):
                            merge(valid, self.crop_read("oxr", page, folder, page_no, target["box"]), reviews)
        # Use top-to-bottom, left-to-right order only for single-column pages. / Chỉ sắp từ trên xuống, trái sang phải ở nhánh không phát hiện nhiều cột.
        if not columns:
            valid.sort(key=lambda r: (round(r["box"][1], 3), r["box"][0]))
        for item in valid:
            if item["score"] < .55 and not item.get("pending"):
                item["pending"] = True
                reviews.append(dict(box=item["box"], readings=[item], status="PENDING"))
        # Save disputed-region crops and attach their filenames to review cards. / Ghi ảnh từng vùng tranh chấp và lưu tên ảnh trong phiếu để người duyệt đối chiếu.
        for index, review in enumerate(reviews):
            review["image"] = self.crop(page, folder / f"{page_no}-review-{index}.png", review["box"]).name
        # Sơ đồ 01 · Bước 4–6 · Vùng đạt đi tiếp đến chuẩn hóa.
        # Vùng chờ duyệt đi kèm các cách đọc và ảnh cắt để đối chiếu.
        return valid, reviews

    def crop(self, page, path, bounds):
        """Save crops so reviewers see the exact disputed numeric region. / Lưu ảnh cắt để người duyệt xem đúng vùng có số liệu khác nhau."""
        width, height = page.rect.width, page.rect.height
        # Scale to page dimensions and clip before rendering a crop. / Nhân tỷ lệ với kích thước trang và lấy phần giao trước khi kết xuất ảnh cắt.
        clip = pymupdf.Rect([v*s for v, s in zip(bounds, (width, height)*2)]) & page.rect
        if clip.is_empty:
            raise ValueError("Vùng ảnh cắt nằm ngoài trang")
        zoom = min(3, 3000 / max(clip.width, clip.height))
        page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), clip=clip).save(path)
        return path

    def crop_read(self, engine, page, folder, number, bounds):
        """Project crop coordinates back to page space for shared fusion. / Quy đổi tọa độ từ ảnh cắt về trang để dùng cùng bộ hợp nhất."""
        import tempfile

        with tempfile.TemporaryDirectory(dir=folder) as temp:
            path = self.crop(page, Path(temp) / f"{number}.png", bounds)
            output = self.external(engine, path)
        # Map crop boxes by adding the crop origin to scaled crop coordinates. / Chiếu hộp trên ảnh cắt về trang bằng gốc vùng cắt cộng tỷ lệ nhân kích thước vùng.
        x0, y0, x1, y1 = bounds
        for item in output:
            item["box"] = [origin + span*value for origin, span, value in
                           zip((x0,y0,x0,y0), (x1-x0,y1-y0)*2, item["box"])]
        return output


def quality(text):
    """Reject noise-only strings and identify common font-mapping errors. / Loại chuỗi chỉ có nhiễu và nhận diện lỗi ánh xạ font phổ biến."""
    return any(c.isalnum() for c in text) and text.count("\ufffd") / max(1, len(text)) < .025


# Sơ đồ 01 · Bước 4 · Hợp nhất và kiểm tra kết quả theo vùng.
# Dựa vào độ phủ giữa các hộp để thêm vùng mới hoặc chọn bản đọc có điểm cao hơn.
def merge(items, candidates, reviews):
    """Merge duplicate regions and retain conflicting numeric readings. / Hợp nhất vùng trùng và lưu các cách đọc số có mâu thuẫn."""
    for candidate in candidates:
        if not candidate["text"].strip():
            continue
        # Coverage of 0.65 creates a merge candidate; skip ambiguous multiple matches. / Độ phủ từ 0,65 tạo ứng viên ghép. Có nhiều vùng khớp thì bỏ qua ứng viên này.
        matches = [item for item in items if overlap(item["box"], candidate["box"]) >= .65]
        if not matches:
            items.append(candidate)
            continue
        if len(matches) == 1:
            item = matches[0]
            first = NUMBER.findall(item["text"])
            second = NUMBER.findall(candidate["text"])
            # Compare numbers only above 0.85 coverage and retain both readings on conflict. / Chỉ so chuỗi số khi độ phủ đạt 0,85. Khác số thì giữ cả hai cách đọc để duyệt.
            comparable = overlap(item["box"], candidate["box"]) >= .85
            # Sơ đồ 01 · Bước 5 · Đối chiếu cùng trường, cùng vùng ảnh.
            # Hai vùng đủ trùng nhưng khác chuỗi số sẽ tạo phiếu PENDING giữ cả hai cách đọc.
            if comparable and first != second and (first or second):
                reviews.append(dict(box=item["box"], readings=[item, candidate], status="PENDING"))
                item["pending"] = candidate["pending"] = True
            if candidate["score"] > item["score"]:
                items[items.index(item)] = candidate
