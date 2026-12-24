"""Check snapshot fidelity, semantics and commit updates / Kiểm snapshot, ý nghĩa và cập nhật commit."""
import json
from pathlib import Path
import subprocess
import sys

import pytest

from tools.architecture import inventory
from tools.architecture import update
from tools.architecture.install_hook import install
from tools.architecture.views import candidates
from tools.architecture.hierarchy import module_trees, file_id, symbol_id
from tools.architecture.home import write_index


def command(root, *args):
    """Isolate Git operations in temporary repos / Chỉ thao tác Git trong repo tạm."""
    return subprocess.check_output(['git', '-C', str(root), *args], stderr=subprocess.STDOUT).decode().strip()


@pytest.fixture
def repository(tmp_path):
    command(tmp_path, 'init')
    command(tmp_path, 'config', 'user.name', 'Architecture test')
    command(tmp_path, 'config', 'user.email', 'architecture@example.invalid')
    (tmp_path / 'main.py').write_text('def main():\n    return 1\n', encoding='utf-8')
    command(tmp_path, 'add', 'main.py')
    command(tmp_path, 'commit', '-m', 'initial')
    return tmp_path


def test_snapshot_reads_commit_and_not_dirty_worktree(repository):
    first = inventory.snapshot(repository)
    (repository / 'main.py').write_text('def dirty():\n    return 9\n', encoding='utf-8')
    (repository / 'untracked.py').write_text('def untracked(): pass\n', encoding='utf-8')
    assert inventory.snapshot(repository) == first
    assert first['files'][0]['symbols'][0]['name'] == 'main'
    assert first['local_repository'] == repository.as_uri()
    assert first['synthetic_repository_url']


def test_exclusions_apply_to_entire_subtrees():
    for name in ('mini_bench/a.py', 'OCR2docx/a.py', 'nested/OCR2docx/a.py', 'x/__pycache__/a.py',
                 'diagrams/index.html', 'diagrams/home.js', '.archify/current/analysis.json',
                 'docs/architecture/legacy.html', '.archify/old/diagrams/architecture.html',
                 '.archify/old/home.js'):
        assert not inventory.included(name)
    assert inventory.included('Luong1_Nap_Tai_Lieu/ocr2docx_adapter.py')
    assert inventory.included('document_core/ocr_recognition.py')
    assert not inventory.included('data/index.sqlite3')


def test_python_nested_functions_lambdas_and_calls():
    symbols, imports, calls = inventory.python_symbols(
        'from .helper import go\nclass A:\n def run(self):\n  def inner(): return go()\n  return lambda: inner()\n')
    assert [s['name'] for s in symbols[:3]] == ['A', 'A.run', 'A.run.inner']
    assert symbols[3]['name'].startswith('A.run.<lambda@')
    assert imports[0]['module'] == '.helper'
    assert any(c['caller'] == 'A.run.inner' and c['target'] == 'go' for c in calls)


def test_javascript_named_arrows_methods_and_callbacks():
    symbols, _, calls = inventory.javascript_symbols(
        'const f=(x)=>x; class A { run(){ list.map(x=>f(x)); } }')
    assert {'f', 'A', 'A.run'} <= {s['name'] for s in symbols}
    assert any('<callback@' in s['name'] for s in symbols)
    assert any(c['target'] == 'f' for c in calls)
    with pytest.raises(ValueError, match='parse error'):
        inventory.javascript_symbols('function broken( {')


def test_missing_semantic_anchor_fails(repository):
    data = inventory.snapshot(repository)
    with pytest.raises(ValueError, match='Missing workflow anchor'):
        inventory.source(data, 'main.py', 'renamed')


def test_native_tree_preserves_nested_functions_without_embedding_source():
    code = 'class A { run(){ const f=x=>"PRIVATE_BODY_MARKER"; const g=()=>f(1); } }'
    symbols, imports, calls = inventory.javascript_symbols(code)
    file = dict(path='web/sample.js', group='web', lines=1, sha256='abc',
                symbols=symbols, imports=imports, calls=calls, text=code)
    data = dict(repository={'url':'https://local.invalid/test.git', 'revision':'a'*40},
                files=[file], groups={'web':'Giao diện'})
    spec = module_trees(data, '.archify/test')['module-web']
    nodes = {n['id']: n for n in spec['nodes']}
    assert spec['diagram_type'] == 'tree'
    assert len(nodes) == len(symbols) + 2
    assert nodes[file_id(file['path'])]['parent'] == 'module'
    for s in symbols:
        node = nodes[symbol_id(file['path'], s['line'], s['column'])]
        assert node['parent'] in nodes
        if s['name'] == 'A.run':
            assert nodes[node['parent']]['label'] == 'A'
    assert 'PRIVATE_BODY_MARKER' not in json.dumps(spec)
    assert 'inventory.json' not in json.dumps(spec)


def test_new_commit_flags_review_and_refreshes_symbols(repository):
    baseline = inventory.snapshot(repository)['revision']
    (repository / 'main.py').write_text('def changed():\n    return 2\n', encoding='utf-8')
    command(repository, 'add', 'main.py')
    command(repository, 'commit', '-m', 'change')
    current = inventory.snapshot(repository)
    assert current['revision'] != baseline
    assert current['files'][0]['symbols'][0]['name'] == 'changed'
    assert update.review_status(repository, current, baseline) == dict(
        required=True, reviewed_revision=baseline, changed_paths=['main.py'])


def test_project_workflows_have_valid_current_anchors():
    root = Path(__file__).resolve().parents[1]
    data = inventory.snapshot(root)
    specs = candidates(data, '.archify/test')
    assert {'architecture', 'workflow', 'workflow-routing', 'module-ingest', 'module-query'} <= specs.keys()
    files = {f['path']: f for f in data['files']}
    assert not any(p.startswith(('mini_bench/', 'OCR2docx/')) for p in files)
    covered = set()
    for spec in specs.values():
        if spec['diagram_type'] == 'tree':
            ids = {n['id'] for n in spec['nodes']}
            assert len(ids) == len(spec['nodes'])
            assert all(n.get('parent') in ids for n in spec['nodes'] if 'parent' in n)
        for node in spec.get('components', spec.get('nodes', [])):
            for ref in node['sources']:
                covered.add(ref['path'])
                if ref['path'] not in files:
                    assert ref == {'path': 'tests'}
                elif files[ref['path']]['lines']:
                    assert 1 <= ref['line'] <= ref['end_line'] <= files[ref['path']]['lines']
                else:
                    assert ref == {'path': ref['path']}
            if spec['diagram_type'] != 'tree':
                assert 'href' in node and 'drilldowns' not in node
                assert node['href'].split('?')[0].removesuffix('.html') in specs
    assert files.keys() <= covered
    cleanup = next(n for n in specs['workflow-ingest']['nodes'] if n['label'] == 'Dọn passage khi xóa')
    assert {ref['path'] for ref in cleanup['sources']} == {
        'Luong1_Nap_Tai_Lieu/passage_builder.py', 'app_server/app_documents.py'}
    assert cleanup['href'].startswith('module-ingest.html')


def test_output_contains_only_diagrams_and_keeps_analysis_private(repository, monkeypatch):
    baseline = inventory.snapshot(repository)['revision']
    monkeypatch.setattr(update, 'candidates', lambda *args: {
        'architecture': dict(diagram_type='architecture', meta=dict(title='Sample architecture'))})

    def delivered(root, cli, spec, candidate, output, evidence):
        output.write_text('<svg><text>Diagram only</text></svg>', encoding='utf-8')
        return dict(ok=True)

    monkeypatch.setattr(update, 'finalize', delivered)
    target, _ = update.build(repository, dict(output_root='diagrams', reviewed_revision=baseline), Path('archify.mjs'))
    assert target == repository/'diagrams'
    assert (repository/'.archify/current/analysis.json').exists()
    assert {f.name for f in target.iterdir()} == {'architecture.html', 'index.html', 'home.css', 'home.js'}
    assert not any('inventory' in f.name or 'source' in f.name for f in target.iterdir())
    index = (target/'index.html').read_text(encoding='utf-8')
    assert 'analysis.json' not in index and 'inventory.json' not in index


def test_home_has_local_assets_navigation_and_escaped_titles(tmp_path):
    data = dict(revision='b'*40, files=[dict(symbols=[{},{}])])
    specs = {
        'architecture': dict(meta=dict(title='Architecture'),components=[]),
        'workflow': dict(meta=dict(title='Workflow'),mainPath=[]),
        'module-example': dict(meta=dict(title='<script>secret()</script> · File'),nodes=[]),
    }
    write_index(data,specs,tmp_path,dict(required=False))
    html = (tmp_path/'index.html').read_text(encoding='utf-8')
    assert '<script>secret()</script>' not in html
    assert '&lt;script&gt;secret()&lt;/script&gt;' in html
    assert 'architecture.html?from=index.html' in html and 'workflow.html?from=index.html' in html
    assert 'module-example.html?from=index.html' in html
    assert 'id="search"' in html and 'id="theme"' in html and 'id="empty"' in html
    assert 'https://' not in html and 'analysis.json' not in html and 'inventory.json' not in html
    assert (tmp_path/'home.css').exists() and (tmp_path/'home.js').exists()


def test_home_controls_without_network():
    subprocess.run(['node',str(Path(__file__).with_name('architecture_home.cjs'))],check=True)


def test_home_refresh_keeps_diagram_bytes_and_publishes_home(repository):
    baseline = inventory.snapshot(repository)
    public = repository/'diagrams'
    private = repository/'.archify/current'
    public.mkdir(parents=True);private.mkdir(parents=True)
    (public/'architecture.html').write_bytes(b'verified diagram bytes')
    spec = dict(meta=dict(title='Architecture'),components=[])
    update.save(private/'architecture.json',spec)
    update.save(private/'analysis.json',baseline)
    update.save(private/'status.json',dict(path=public.relative_to(repository).as_posix(),
        verified=True,diagrams=['architecture'],semantic_review=dict(required=False)))
    update.refresh_home(repository,dict(output_root='diagrams'))
    assert (public/'architecture.html').read_bytes()==b'verified diagram bytes'
    assert (public/'index.html').exists()
    assert (public/'home.css').exists()


def test_failed_delivery_keeps_previous_latest(repository, monkeypatch):
    baseline = inventory.snapshot(repository)['revision']
    settings = dict(output_root='diagrams', reviewed_revision=baseline)
    output = repository / 'diagrams'
    output.mkdir(parents=True)
    (output / 'index.html').write_text('previous verified snapshot', encoding='utf-8')
    monkeypatch.setattr(update, 'candidates', lambda *args: {'diagram': {'diagram_type': 'architecture'}})

    def fail(root, cli, spec, candidate, target, evidence):
        target.write_bytes(b'partial update')
        (output / 'index.html').write_bytes(b'incomplete')
        raise RuntimeError('gate failed')

    monkeypatch.setattr(update, 'finalize', fail)
    with pytest.raises(RuntimeError, match='gate failed'):
        update.build(repository, settings, Path('archify.mjs'))
    assert (output / 'index.html').read_text(encoding='utf-8') == 'previous verified snapshot'
    assert not (output / 'diagram.html').exists()


def test_publication_only_in_local_diagrams(repository):
    settings = json.loads(update.SETTINGS.read_text(encoding='utf-8'))
    assert update.locations(repository, settings) == (repository/'diagrams', repository/'.archify/current')
    for target in (repository/'data', repository/'.archify/legacy', repository.parent/'diagrams'):
        with pytest.raises(ValueError):
            update.locations(repository, settings, target)
    with pytest.raises(ValueError):
        update.locations(repository, dict(output_root='.archify/legacy'))


def test_missing_baseline_requires_review_in_imported_branch(repository):
    data = inventory.snapshot(repository)
    status = update.review_status(repository, data, 'f'*40)
    assert status['required'] and status['baseline_unavailable']
    assert status['changed_paths'] == ['main.py']


def test_preview_preserves_verified_files(repository):
    baseline = inventory.snapshot(repository)['revision']
    settings = dict(output_root='diagrams', reviewed_revision=baseline)
    public, private = update.locations(repository, settings)
    private.mkdir(parents=True)
    (private/'status.json').write_bytes(b'previous')
    preview, status = update.build(repository, settings, None, inventory_only=True)
    assert not status['verified'] and not public.exists()
    assert preview == repository/'.archify/analysis.json'
    assert 'text' not in json.loads(preview.read_text(encoding='utf-8'))['files'][0]
    assert (private/'status.json').read_bytes() == b'previous'


def test_pruning_keeps_only_managed_current_files(repository):
    public, private = update.locations(repository, dict(output_root='diagrams'))
    public.mkdir()
    private.mkdir(parents=True)
    for name in ('old.html', 'old.delivery.json', 'current.html', 'notes.txt'):
        (public/name).touch()
    (private/'old.json').touch()
    (private/'r-old-1').mkdir()
    (private/'r-current-2').mkdir()
    receipt = private/'r-current-2/current.finalize.json'
    receipt.touch()
    update.prune_previous(public, private, {'diagrams':['old','current']}, {'current':{}},
                          {'current':{'evidence':{'receipt':str(receipt)}}})
    assert {p.name for p in public.iterdir()} == {'current.html', 'notes.txt'}
    assert list(private.iterdir()) == [receipt.parent]
    with pytest.raises(ValueError):
        update.prune_previous(public, private, {'diagrams':['../outside']}, {}, {})


def test_docs_only_commit_reuses_one_verified_version(repository, monkeypatch):
    baseline = inventory.snapshot(repository)['revision']
    settings = dict(output_root='diagrams', reviewed_revision=baseline)
    calls = []
    monkeypatch.setattr(update, 'candidates', lambda *args: {
        'architecture': dict(diagram_type='architecture', meta=dict(title='Architecture'))})

    def delivered(root, cli, spec, candidate, output, evidence):
        calls.append(output)
        output.write_bytes(b'verified native diagram')
        evidence.mkdir(parents=True)
        receipt = dict(ok=True, specification=dict(sha256=update.sha256(candidate.read_bytes()).hexdigest()),
                       artifact=dict(sha256=update.sha256(output.read_bytes()).hexdigest()),
                       gates={gate:'pass' for gate in ('validate','deliver','check','browser-check')})
        update.save(evidence/'command.stdout.json',receipt)
        return receipt

    monkeypatch.setattr(update, 'finalize', delivered)
    # Keep the fake receipt folder in this isolated renderer test / Giữ receipt giả trong phép thử renderer cô lập.
    monkeypatch.setattr(update, 'prune_previous', lambda *args: None)
    public, first = update.build(repository,settings,Path('archify.mjs'))
    (repository/'README.md').write_text('Documentation only',encoding='utf-8')
    command(repository,'add','README.md');command(repository,'commit','-m','docs')
    again, second = update.build(repository,settings,Path('archify.mjs'))
    assert public == again == repository/'diagrams'
    assert len(calls) == 1 and first['revision'] == second['revision']
    assert [p.name for p in (repository/'.archify').iterdir() if p.is_dir()] == ['current']


def test_hook_runs_after_commit_and_preserves_previous_hook(repository):
    hooks = repository / '.git/hooks'
    original = '#!/bin/sh\nprintf old > old-hook-ran\nexit 0\n'
    (hooks / 'post-commit').write_text(original, encoding='utf-8')
    package = repository / 'tools/architecture'
    package.mkdir(parents=True)
    # A stub proves hook invocation without running Archify / Stub kiểm hook, không chạy renderer.
    (package / 'update.py').write_text(
        'from pathlib import Path\nimport subprocess\n'
        'Path("generated-head").write_text(subprocess.check_output(["git","rev-parse","HEAD"]).decode())\n', encoding='utf-8')
    target = install(repository, sys.executable)
    assert install(repository, sys.executable) == target
    assert (hooks / 'post-commit.before-architecture').read_text(encoding='utf-8') == original
    command(repository, 'add', 'tools')
    result = command(repository, 'commit', '-m', 'hook integration')
    assert (repository / 'old-hook-ran').exists(), result
    assert (repository / 'old-hook-ran').read_text() == 'old'
    assert (repository / 'generated-head').read_text().strip() == command(repository, 'rev-parse', 'HEAD')


def test_hook_respects_configured_hooks_path(repository):
    command(repository, 'config', 'core.hooksPath', '.custom-hooks')
    assert install(repository).parent == repository / '.custom-hooks'


def test_non_shell_hook_is_preserved(repository):
    target = repository / '.git/hooks/post-commit'
    original = b'#!/usr/bin/python\nprint("existing")\n'
    target.write_bytes(original)
    with pytest.raises(ValueError, match='non-shell'):
        install(repository)
    assert target.read_bytes() == original
