"""Shared immutable document and paragraph snapshots. / Ảnh chụp trạng thái tài liệu và đoạn văn bất biến dùng chung."""
from dataclasses import dataclass, field
from pathlib import Path
import sys
from .word_mapping import clean
APP_DIR = Path(sys.executable if getattr(sys, "frozen", False) else __file__).resolve().parent

@dataclass(frozen=True)
class Part:
    location: str
    text: str
    paragraph: int | None = None
    offset: int = 0
    page: int | None = None
    lines: tuple[tuple[int, int], ...] = ()
    filename: str | None = None
    filepath: str | None = None


@dataclass(frozen=True)
class Document:
    name: str
    identity: str
    parts: tuple[Part, ...]
    notes: tuple[str, ...] = ()
    caret_token: tuple[str, int] | None = field(default=None, compare=False)
    word_text: str | None = None
    word_sources: tuple[tuple[str, str], ...] = ()


def paragraphs(text):
    """Split main-story text into normalized paragraphs without renumbering blanks. / Tách nội dung chính thành đoạn chuẩn hóa, không đánh lại số đoạn trống."""
    return tuple(
        Part(f"Đoạn {number}", normalized, paragraph=number)
        for number, line in enumerate(text.split("\r"), 1)
        if (normalized := clean(line.replace("\x07", " ")))
    )




