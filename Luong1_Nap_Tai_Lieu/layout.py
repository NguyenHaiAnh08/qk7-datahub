"""Adapt Docling regions while retaining TableFormer rows and columns. / Nối Docling với định dạng vùng chung, giữ hàng và cột từ TableFormer."""

from functools import cached_property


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
            InputFormat.IMAGE: ImageFormatOption(pipeline_options=options),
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
