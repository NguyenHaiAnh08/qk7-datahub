"""Native Archify file/function trees without source bodies / Cây file/hàm, không chứa thân mã."""
from hashlib import sha256
from pathlib import PurePosixPath

from .inventory import source


def file_id(path):
    """Stable portable node identifier / Định danh node ổn định, dễ di chuyển."""
    return 'file_' + sha256(path.encode('utf-8')).hexdigest()[:16]


def symbol_id(path, line, column):
    """Distinguish functions on the same line / Phân biệt các hàm cùng dòng."""
    return f'{file_id(path)}_L{line}_C{column}'


def tree_spec(data, output, slug, title, files, *, wide=False):
    """Draw exact lexical containment / Vẽ đúng quan hệ chứa theo phạm vi định nghĩa."""
    nodes = [dict(id='module', label=title, sublabel=f'{len(files)} file / module',
                  sources=[source(data, files[0]['path'])])]
    for file in files:
        ident = file_id(file['path'])
        nodes.append(dict(id=ident, parent='module', label=PurePosixPath(file['path']).name,
                          sublabel=f'{len(file["symbols"])} định nghĩa', sources=[source(data, file['path'])]))
        by_position = {(s['line'], s['column']): s for s in file['symbols']}
        for symbol in file['symbols']:
            owner = by_position.get(tuple(symbol['parent'])) if symbol.get('parent') else None
            parent = symbol_id(file['path'], owner['line'], owner['column']) if owner else ident
            label = symbol['name'][len(owner['name']) + 1:] if owner else symbol['name']
            if label.startswith('<lambda@'):
                label = 'lambda'
            elif label.startswith('<callback@'):
                label = 'callback'
            kind = 'class' if symbol['kind'] in {'ClassDef', 'class_declaration'} else 'function'
            if symbol['kind'] in {'Lambda', 'arrow_function', 'function_expression', 'generator_function'}:
                kind = 'lambda / callback'
            nodes.append(dict(id=symbol_id(file['path'], symbol['line'], symbol['column']), parent=parent,
                              label=label, sublabel=f'{kind} · L{symbol["line"]}',
                              sources=[dict(path=file['path'], line=symbol['line'], end_line=symbol['end_line'])]))
    return dict(schema_version=1, diagram_type='tree',
            meta=dict(title=f'{title} · File, module và function', locale='en',
                      output=f'{output}/{slug}.html', quality_profile='showcase',
                      repository=data['repository'], legend=dict(mode='hidden')),
            layout=dict(direction='right', nodeW=200 if wide else 120,
                        nodeMaxW=240 if wide else 140, gapX=24, gapY=32), nodes=nodes,
            cards=[dict(dot='cyan', title='Cách đọc sơ đồ con', items=[
                'Mỗi nhánh là quan hệ chứa: nhóm → file/module → class/function → hàm lồng, lambda hoặc callback.',
                'Dùng nút ở nhánh để thu/bung; Finder để tìm file/hàm. Dẫn chiếu chỉ gồm tên file và số dòng, không nhúng thân mã.',
                'Nạp tài liệu bao gồm cả document_core và language_core. Dùng Back để quay về sơ đồ trước.',
            ])])


def test_family(path):
    """Split the measured slow test tree by ownership / Chia cây kiểm thử tải chậm theo trách nhiệm."""
    if path.startswith('tests/performance/'):
        return 'performance'
    if path.startswith(('tests/question_bank/', 'tests/rag_regression/')):
        return 'regression'
    name = PurePosixPath(path).name
    if name.endswith('.cjs') or any(part in name for part in ('browser', 'web', 'ui_', 'streaming', 'chat_')):
        return 'ui'
    if any(part in name for part in ('ingestion', 'ocr', 'writer', 'admission', 'resume', 'lexicon', 'review', 'region', 'progress', 'passages')):
        return 'ingestion'
    if any(part in name for part in ('answer', 'ask_', 'question', 'fact_', 'point_', 'grounded', 'focused')):
        return 'query'
    return 'runtime'


def test_diagrams(data, output, files):
    """A native diagram hub opens smaller native trees / Sơ đồ nhóm mở các cây Archify nhỏ hơn."""
    labels = {'ingestion':'Nạp / nguồn', 'query':'Hỏi đáp', 'runtime':'Runtime / core',
              'ui':'UI / browser', 'performance':'Hiệu năng', 'regression':'Regression'}
    specs, children = {}, []
    for key, label in labels.items():
        selected = [f for f in files if test_family(f['path']) == key]
        if not selected:
            continue
        slug = f'module-tests-{key}'
        specs[slug] = tree_spec(data, output, slug, label, selected)
        children.append(dict(id=key, type='backend', label=label, sublabel=f'{len(selected)} file',
                             href=f'{slug}.html?from=module-tests.html', sources=[source(data, selected[0]['path'])]))
    specs['module-tests'] = dict(schema_version=1, diagram_type='architecture',
        meta=dict(title='Bộ kiểm thử · Sơ đồ các nhóm file', locale='en', output=f'{output}/module-tests.html',
                  quality_profile='showcase', repository=data['repository'], parentHref='architecture.html'),
        layout=dict(mode='auto'),
        components=[dict(id='suite', type='backend', label='Bộ kiểm thử', sources=[dict(path='tests')],
                         href=children[0]['href']), *children],
        connections=[dict(id=f'contains-{n["id"]}', **{'from':'suite', 'to':n['id']}) for n in children],
        cards=[dict(dot='cyan', title='Mở nhóm kiểm thử', items=[
            'Mỗi node mở một sơ đồ con file/function. Quan hệ trên trang này là phân nhóm file, không phải thứ tự chạy test.',
        ])])
    return specs


def module_trees(data, output):
    """Build containment diagrams, not runtime call graphs / Dựng quan hệ chứa, không giả thành lời gọi."""
    specs = {}
    for key, title in data['groups'].items():
        groups = {key, 'document', 'language'} if key == 'ingest' else {key}
        files = [f for f in data['files'] if f['group'] in groups]
        if not files:
            continue
        if key == 'tests':
            specs.update(test_diagrams(data, output, files))
        else:
            slug = f'module-{key}'
            specs[slug] = tree_spec(data, output, slug, title, files, wide=key == 'delivery')
    return specs
