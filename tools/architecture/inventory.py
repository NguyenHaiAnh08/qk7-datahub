"""Read Git snapshots without importing application code / Đọc Git, không nạp ứng dụng."""
import ast
from hashlib import sha256
from pathlib import Path
import re
import subprocess

CODE = {'.py', '.js', '.cjs', '.html', '.css', '.iss', '.ps1', '.spec', '.sh'}
EXCLUDED = {'mini_bench', 'ocr2docx', '.venv', '__pycache__', '.archify', 'diagrams'}
GROUPS = {
    'shell': 'Ứng dụng và HTTP', 'ingest': 'Nạp tài liệu',
    'query': 'Truy vấn và bằng chứng', 'document': 'Đọc trang và OCR',
    'language': 'Rà soát tiếng Việt', 'models': 'Dịch vụ model',
    'storage': 'Lưu trữ và cache', 'runtime': 'Điều phối và tài nguyên',
    'web': 'Giao diện trình duyệt', 'delivery': 'Đóng gói và cài đặt',
    'tests': 'Kiểm thử', 'tooling': 'Công cụ tài liệu', 'other': 'Module bổ sung',
}


def git(root, *args):
    """Run Git with explicit arguments / Gọi Git bằng danh sách tham số."""
    return subprocess.check_output(['git', '-C', str(root), *args])


def included(path):
    """Select first-party sources and manifests / Chọn mã dự án và khai báo phụ thuộc."""
    p = Path(path)
    if any(part.lower() in EXCLUDED for part in p.parts):
        return False
    if path.startswith('docs/architecture/') and p.suffix.lower() == '.html':
        return False  # Legacy generated pages / Trang sơ đồ cũ.
    return p.suffix.lower() in CODE or p.name.startswith('requirements') or path in {
        'config.json', 'Luong1_Nap_Tai_Lieu/config.json',
    }


def group(path):
    """Map ownership; keep unknown modules visible / Chia theo trách nhiệm, giữ module mới."""
    first, name = path.split('/')[0], Path(path).name
    folders = {'Luong1_Nap_Tai_Lieu': 'ingest', 'Luong2_Truy_Van': 'query',
               'document_core': 'document', 'language_core': 'language',
               'runtime_support': 'runtime', 'web': 'web', 'tests': 'tests',
               'installer': 'delivery', 'pyinstaller': 'delivery', 'tools': 'tooling',
               # Module packages after regrouping. / Các gói module sau khi gom thư mục.
               'app_server': 'shell', 'dev_mode': 'shell', 'model_services': 'models', 'ingestion_services': 'runtime',
               'storage': 'storage', 'packaging': 'delivery', 'update_service': 'delivery', 'requirements': 'runtime'}
    if first in folders:
        return folders[first]
    if name.startswith('app'):
        return 'shell'
    if name.startswith(('database_', 'rag_cache', 'vector_store', 'feedback_store')):
        return 'storage'
    if name.startswith(('model_', 'llama_', 'dev_models', 'gguf_')):
        return 'models'
    return 'runtime' if '/' not in path else 'other'


def python_symbols(text):
    """Collect nested definitions, lambdas, imports and calls / Lấy hàm lồng, lambda, import, lời gọi."""
    tree = ast.parse(text)
    symbols, imports, calls = [], [], []

    def walk(node, scope='', parent=None):
        """Visit lexical scopes recursively / Duyệt đệ quy phạm vi định nghĩa."""
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
            name = getattr(node, 'name', f'<lambda@{node.lineno}:{node.col_offset}>')
            qualified = f'{scope}.{name}' if scope else name
            signature = name
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda)):
                signature += '(' + ast.unparse(node.args) + ')'
            symbols.append(dict(name=qualified, signature=signature,
                                kind=type(node).__name__, line=node.lineno, column=node.col_offset, parent=parent,
                                end_line=node.end_lineno,
                                doc=ast.get_docstring(node) if not isinstance(node, ast.Lambda) else None))
            scope = qualified
            parent = (node.lineno, node.col_offset)
        if isinstance(node, ast.Import):
            imports.extend(dict(module=n.name, line=node.lineno) for n in node.names)
        if isinstance(node, ast.ImportFrom):
            imports.append(dict(module='.' * node.level + (node.module or ''),
                                names=[n.name for n in node.names], line=node.lineno))
        if isinstance(node, ast.Call):
            calls.append(dict(caller=scope or '<module>', target=ast.unparse(node.func), line=node.lineno))
        for child in ast.iter_child_nodes(node):
            walk(child, scope, parent)

    walk(tree)
    return symbols, imports, calls


def javascript_symbols(text):
    """Parse real JS syntax, including callbacks / Phân tích cú pháp JS gồm callback."""
    from tree_sitter import Language, Parser
    import tree_sitter_javascript
    raw = text.encode('utf-8')
    tree = Parser(Language(tree_sitter_javascript.language())).parse(raw)
    if tree.root_node.has_error:
        raise ValueError('JavaScript parse error')
    symbols, calls = [], []
    kinds = {'function_declaration', 'generator_function_declaration', 'function_expression',
             'generator_function', 'arrow_function', 'method_definition', 'class_declaration'}

    def value(node):
        """Read a UTF-8 syntax span / Đọc vùng cú pháp UTF-8."""
        return raw[node.start_byte:node.end_byte].decode('utf-8') if node else ''

    def walk(node, scope='', parent=None):
        """Retain callback ownership / Giữ phạm vi sở hữu callback."""
        if node.type in kinds:
            name = value(node.child_by_field_name('name'))
            syntax_parent = node.parent
            if not name and syntax_parent and syntax_parent.type in {'variable_declarator', 'assignment_expression', 'pair'}:
                name = value(syntax_parent.child_by_field_name('name') or syntax_parent.child_by_field_name('left')
                             or syntax_parent.child_by_field_name('key'))
            name = name or f'<callback@{node.start_point.row + 1}:{node.start_point.column}>'
            qualified = f'{scope}.{name}' if scope else name
            params = node.child_by_field_name('parameters') or node.child_by_field_name('parameter')
            symbols.append(dict(name=qualified, signature=name + value(params), kind=node.type,
                                line=node.start_point.row + 1, column=node.start_point.column, parent=parent,
                                end_line=node.end_point.row + 1, doc=None))
            scope = qualified
            parent = (node.start_point.row + 1, node.start_point.column)
        if node.type == 'call_expression':
            calls.append(dict(caller=scope or '<module>', target=value(node.child_by_field_name('function')),
                              line=node.start_point.row + 1))
        for child in node.named_children:
            walk(child, scope, parent)

    walk(tree.root_node)
    imports = [dict(module=m.group(1), line=text.count('\n', 0, m.start()) + 1)
               for m in re.finditer(r'''require\(['"]([^'"]+)['"]\)''', text)]
    return symbols, imports, calls


def snapshot(root, revision='HEAD'):
    """Read immutable committed blobs in one batch / Đọc blob đã commit trong một lượt."""
    revision = git(root, 'rev-parse', '--verify', revision + '^{commit}').decode().strip()
    entries = git(root, 'ls-tree', '-rz', revision).split(b'\0')
    selected = []
    for entry in entries:
        if not entry:
            continue
        header, raw_path = entry.split(b'\t', 1)
        mode, kind, oid = header.split()
        path = raw_path.decode('utf-8')
        if kind == b'blob' and mode != b'120000' and included(path):
            selected.append((path, oid.decode()))
    batch = b'' if not selected else subprocess.check_output(
        ['git', '-C', str(root), 'cat-file', '--batch'],
        input=''.join(oid + '\n' for _, oid in selected).encode())
    files, offset = [], 0
    for path, oid in selected:
        end = batch.index(b'\n', offset)
        size = int(batch[offset:end].split()[-1])
        blob = batch[end + 1:end + 1 + size]
        offset = end + 2 + size
        text = blob.decode('utf-8-sig')
        symbols, imports, calls = [], [], []
        if path.endswith('.py'):
            symbols, imports, calls = python_symbols(text)
        elif Path(path).suffix in {'.js', '.cjs'}:
            symbols, imports, calls = javascript_symbols(text)
        files.append(dict(path=path, group=group(path), sha256=sha256(blob).hexdigest(),
                          lines=len(text.splitlines()), symbols=symbols, imports=imports, calls=calls, text=text))
    # Local identity is truthful even without a remote / Định danh cục bộ khi không có remote.
    remote = subprocess.run(['git', '-C', str(root), 'remote', 'get-url', 'origin'],
                            capture_output=True, text=True)
    url = remote.stdout.strip() if remote.returncode == 0 else f'https://local.invalid/{root.name}.git'
    url = re.sub(r'(?<=://)[^/@]+@', '', url)
    return dict(revision=revision, local_repository=root.resolve().as_uri(),
                synthetic_repository_url=remote.returncode != 0,
                repository=dict(url=url, revision=revision, link_mode='local-only'),
                files=files, groups=GROUPS)


def source(data, path, symbol=None):
    """Resolve citations after every commit / Cập nhật dòng dẫn chiếu sau mỗi commit."""
    file = next(f for f in data['files'] if f['path'] == path)
    if symbol:
        definition = next((s for s in file['symbols'] if s['name'] == symbol), None)
        if definition is None:
            raise ValueError(f'Missing workflow anchor: {path}:{symbol}')
        return dict(path=path, line=definition['line'], end_line=definition['end_line'])
    return dict(path=path, line=1, end_line=file['lines']) if file['lines'] else dict(path=path)
