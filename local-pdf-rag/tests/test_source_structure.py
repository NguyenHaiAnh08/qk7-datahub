"""Check application source size and comments. / Kiểm tra kích thước và chú thích của mã nguồn ứng dụng."""
import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_application_source_limits():
    """Count every line, including comments, in application and test sources. / Đếm mọi dòng, kể cả chú thích, trong mã ứng dụng và kiểm thử."""
    files = list(ROOT.glob("*.py")) + list(ROOT.glob("start*.*"))
    for folder in ("web", "ocr_worker", "tests"):
        files.extend(p for p in (ROOT / folder).rglob("*")
                     if p.suffix in {".py", ".js", ".css", ".html"})
    for p in files:
        text = p.read_text(encoding="utf-8-sig")
        assert len(text.splitlines()) <= 500, p.relative_to(ROOT)
        if p.suffix == ".py" and p.parent.name != "tests":
            tree = ast.parse(text)
            assert ast.get_docstring(tree), p
            for fn in ast.walk(tree):
                if isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    assert ast.get_docstring(fn), (p.name, fn.name)
