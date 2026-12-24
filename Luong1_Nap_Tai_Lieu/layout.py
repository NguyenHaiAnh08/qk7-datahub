"""Adapt Docling regions while retaining TableFormer rows and columns. / Nối Docling với định dạng vùng chung, giữ hàng và cột từ TableFormer."""

from functools import cached_property
import json
from pathlib import Path


def words_file(image):
    """Words already read from this page image, saved beside it. / Các từ đã đọc từ ảnh trang này, lưu cạnh ảnh."""
    return Path(f"{image}.words.json")


def page_words_pipeline():
    """Docling pipeline whose OCR step uses our own words. / Pipeline Docling có bước OCR dùng chính các từ ta đã đọc.

    Docling runs Tesseract orientation detection and turns the page whatever its confidence, so upright scans came back
    upside down and disputed every good line. Our words are upright already, and a second OCR of the page is saved.
    Docling chạy dò hướng trang của Tesseract và xoay ảnh bất kể độ tin cậy, nên bản quét thẳng bị đọc lộn ngược rồi tranh
    chấp với mọi dòng đúng. Từ của ta đã đúng hướng, và bớt được một lượt OCR thứ hai cho trang."""
    import pandas
    from docling.models.stages.ocr.tesseract_ocr_cli_model import TesseractOcrCliModel
    from docling.pipeline.standard_pdf_pipeline import StandardPdfPipeline
    from docling_core.types.doc import BoundingBox, CoordOrigin
    from docling_core.types.doc.page import BoundingRectangle, TextCell

    class PageWords(TesseractOcrCliModel):
        """Give Docling the known words, or read without turning the page. / Trao cho Docling các từ đã biết, hoặc đọc mà không xoay trang."""

        def _perform_osd(self, ifilename):
            """Never turn the page here; ingestion decides that with a proof. / Không xoay trang ở đây; luồng nạp tự quyết khi có căn cứ."""
            return pandas.DataFrame({"key": ["Orientation in degrees"], "value": ["0"]})

        def __call__(self, conv_res, page_batch):
            """Fill page cells from the saved words. / Điền chữ cho trang từ các từ đã lưu."""
            saved = words_file(conv_res.input.file)
            if not saved.is_file():
                yield from super().__call__(conv_res, page_batch)
                return
            known = json.loads(saved.read_text(encoding="utf-8"))
            for page in page_batch:
                cells = []
                for index, (text, (x0, y0, x1, y1), score) in enumerate(known):
                    bounds = BoundingBox(l=x0*page.size.width, t=y0*page.size.height, r=x1*page.size.width,
                                         b=y1*page.size.height, coord_origin=CoordOrigin.TOPLEFT)
                    cells.append(TextCell(index=index, text=text, orig=text, from_ocr=True, confidence=score,
                                          rect=BoundingRectangle.from_bounding_box(bounds)))
                self.post_process_cells(cells, page, conv_res)
                yield page

    class PageWordsPipeline(StandardPdfPipeline):
        """Standard pipeline with that OCR step. / Pipeline chuẩn với bước OCR đó."""

        def _make_ocr_model(self, art_path):
            """Same options, our reader. / Cùng tùy chọn, bộ đọc của ta."""
            options = self.pipeline_options
            return PageWords(enabled=options.do_ocr, artifacts_path=art_path, options=options.ocr_options,
                             accelerator_options=options.accelerator_options)

    return PageWordsPipeline


class Layout:
    """Reuse Heron and TableFormer across complex pages. / Dùng lại Heron và TableFormer giữa các trang có bố cục phức tạp."""

    def __init__(self, models, config):
        """Keep local checkpoint paths and Docling offline OCR settings. / Giữ đường dẫn checkpoint và cấu hình OCR offline của Docling."""
        self.models = models
        self.config = config

    # Create the converter lazily on first layout read and reuse it across pages. / Chỉ dựng bộ chuyển đổi ở lần đọc bố cục đầu tiên rồi dùng lại cho các trang sau.
    @cached_property
    def converter(self):
        """Initialize the image/PDF pipeline with default Heron and FAST TableFormer. / Khởi tạo pipeline ảnh/PDF với Heron mặc định và TableFormer FAST."""
        from docling.datamodel.base_models import InputFormat
        from docling.datamodel.pipeline_options import (
            PdfPipelineOptions, TableFormerMode, TesseractCliOcrOptions,
        )
        from docling.document_converter import DocumentConverter, ImageFormatOption

        artifacts = self.models / self.config["docling_artifacts"]
        if not artifacts.is_dir():
            raise FileNotFoundError(artifacts)
        options = PdfPipelineOptions(artifacts_path=artifacts, enable_remote_services=False)
        options.do_ocr = True
        # Run the configured Tesseract executable with local vie/eng data. / Docling gọi Tesseract bằng executable đã cấu hình và dùng dữ liệu vie, eng tại chỗ.
        selection = self.config.get("dev_models", {})
        if selection.get("layout") == "heron-onnx":
            from docling.datamodel.object_detection_engine_options import OnnxRuntimeObjectDetectionEngineOptions

            options.layout_options.engine_options = OnnxRuntimeObjectDetectionEngineOptions()
        scan = selection.get("scan")
        languages = scan.split("+") if scan in {"vie", "eng", "vie+eng"} else ["vie"]  # Default OCR is Vietnamese. / OCR mặc định là tiếng Việt.
        options.ocr_options = TesseractCliOcrOptions(
            lang=languages, tesseract_cmd=self.config["tesseract"],
            path=str(self.models / self.config["tessdata"]), force_full_page_ocr=True,
        )
        mode = selection.get("tables")
        options.do_table_structure = mode in (None, "auto", "FAST", "ACCURATE")
        options.table_structure_options.mode = TableFormerMode.ACCURATE if mode == "ACCURATE" else TableFormerMode.FAST
        return DocumentConverter(allowed_formats=[InputFormat.IMAGE], format_options={
            InputFormat.IMAGE: ImageFormatOption(pipeline_cls=page_words_pipeline(), pipeline_options=options),
        })

    def read(self, image):
        """Read Docling order and preserve available cell coordinates. / Đọc thứ tự Docling và lưu cả tọa độ từng ô khi có dữ liệu."""
        from storage.source_records import box, region

        doc = self.converter.convert(image).document
        result = []
        for item, _ in doc.iterate_items():
            provenance = getattr(item, "prov", None)
            # Skip items without page information because their evidence cannot be located. / Bỏ mục thiếu thông tin trang vì không xác định được vị trí bằng chứng.
            if not provenance:
                continue
            page = doc.pages[provenance[0].page_no]
            width, height = page.size.width, page.size.height
            # Convert coordinates to the top-left origin before page-size normalization. / Đổi gốc tọa độ về góc trên trái trước khi chia cho kích thước trang.
            bounds = provenance[0].bbox.to_top_left_origin(height).as_tuple()
            label = item.label.value
            if label == "table":
                cells = []
                for cell in item.data.table_cells:
                    cell_box = cell.bbox
                    # Keep start and end indexes for cells spanning rows or columns. / Giữ cả chỉ số đầu và cuối để biểu diễn ô kéo dài qua nhiều hàng hoặc cột.
                    cells.append(dict(text=cell.text, row=cell.start_row_offset_idx,
                                      column=cell.start_col_offset_idx,
                                      row_end=cell.end_row_offset_idx,
                                      column_end=cell.end_col_offset_idx,
                                      box=box(cell_box.to_top_left_origin(height).as_tuple(),
                                              width, height) if cell_box else None))
                # Use Markdown for search and structured cells for source comparison. / Markdown phục vụ tìm kiếm, còn cells giữ cấu trúc và vị trí để đối chiếu.
                result.append(region(item.export_to_markdown(doc=doc), box(bounds, width, height),
                                     "docling", .85, kind=label, cells=cells))
            elif text := getattr(item, "text", ""):
                result.append(region(text, box(bounds, width, height), "docling", .8, kind=label))
        return result
