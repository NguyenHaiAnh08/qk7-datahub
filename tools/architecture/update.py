"""Generate and verify a committed documentation snapshot / Sinh và kiểm tài liệu theo commit."""
import argparse
from datetime import datetime
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

from .inventory import git, snapshot
from .home import write_index
from .views import candidates
from .publication import locations, rollback_on_failure, generator_signature, prune_previous

ROOT = Path(__file__).resolve().parents[2]
SETTINGS = ROOT / 'docs/architecture/settings.json'


def save(path, value):
    """Write UTF-8 JSON / Ghi JSON UTF-8."""
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def review_status(root, data, reviewed):
    """Flag source changes instead of inventing semantics / Báo thay đổi mã, không tự đoán ý nghĩa."""
    try:
        previous = snapshot(root, reviewed)
    except subprocess.CalledProcessError:
        # Imported branches may not contain the original history / Nhánh nhập lại có thể thiếu lịch sử gốc.
        return dict(required=True, reviewed_revision=reviewed,
                    changed_paths=[f['path'] for f in data['files']], baseline_unavailable=True)
    before = {f['path']: f['sha256'] for f in previous['files']}
    after = {f['path']: f['sha256'] for f in data['files']}
    paths = sorted(p for p in before.keys() | after.keys() if before.get(p) != after.get(p))
    return dict(required=bool(paths), reviewed_revision=reviewed, changed_paths=paths)


def archify_cli(explicit=None):
    """Discover the installed skill; never install silently / Tìm skill đã cài, không tự cài."""
    path = Path(explicit or os.getenv('ARCHIFY_CLI') or
                Path.home() / '.agents/skills/archify/bin/archify.mjs')
    if not path.is_file():
        raise FileNotFoundError(f'Archify CLI missing; set ARCHIFY_CLI or --archify: {path}')
    if not shutil.which('node'):
        raise FileNotFoundError('Node.js missing from PATH')
    return path.resolve()


def finalize(root, cli, spec, candidate, output, evidence):
    """Run the full native delivery gates / Chạy đầy đủ cổng bàn giao Archify."""
    result = subprocess.run(['node', str(cli), 'finalize', spec['diagram_type'], str(candidate),
                             str(output), '--repo-root', str(root), '--quality', 'showcase',
                             '--out-dir', str(evidence), '--json'], cwd=root,
                            capture_output=True, text=True, encoding='utf-8')
    evidence.mkdir(parents=True, exist_ok=True)
    (evidence / 'command.stdout.json').write_text(result.stdout, encoding='utf-8')
    (evidence / 'command.stderr.txt').write_text(result.stderr, encoding='utf-8')
    if result.returncode:
        raise RuntimeError(f'Archify failed for {output.name}: {result.stdout[:1600]} {result.stderr[:600]}')
    receipt = json.loads(result.stdout)
    if not receipt.get('ok') or receipt.get('repositoryReferences', {}).get('status') != 'verified':
        raise RuntimeError(f'Unverified repository evidence: {output.name}')
    return receipt


def refresh_home(root, settings):
    """Refresh navigation without rerendering verified diagrams / Sửa trang chủ, không dựng lại sơ đồ đã kiểm."""
    public, private = locations(root, settings)
    latest = json.loads((private / 'status.json').read_text(encoding='utf-8'))
    if not latest['verified']:
        raise ValueError('Latest diagram snapshot has not passed its gates')
    data = json.loads((private / 'analysis.json').read_text(encoding='utf-8'))
    specs = {slug: json.loads((private / f'{slug}.json').read_text(encoding='utf-8')) for slug in latest['diagrams']}
    write_index(data, specs, public, latest['semantic_review'])
    return public, latest


def verified_receipt(candidate, output, private, slug):
    """Reuse only byte-identical completed gates during repair / Chỉ tái dùng kết quả đạt có byte khớp khi sửa."""
    if not output.is_file() or not candidate.is_file():
        return None
    for receipt_path in sorted(private.glob(f'r-{slug}-*/command.stdout.json'),
                               key=lambda p: p.stat().st_mtime, reverse=True):
        receipt = json.loads(receipt_path.read_text(encoding='utf-8'))
        if (receipt.get('ok') and receipt.get('specification', {}).get('sha256') == sha256(candidate.read_bytes()).hexdigest()
                and receipt.get('artifact', {}).get('sha256') == sha256(output.read_bytes()).hexdigest()
                and all(receipt.get('gates', {}).get(g) == 'pass' for g in ('validate', 'deliver', 'check', 'browser-check'))):
            return receipt
    return None


def build(root, settings, cli, *, out=None, inventory_only=False, resume=False):
    """Publish latest only after every gate passes / Chỉ chuyển bản mới khi mọi cổng đạt."""
    public, private = locations(root, settings, out)
    if inventory_only:
        # A preview must leave the verified set intact / Không ghi đè bằng chứng đã kiểm khi chỉ phân tích.
        data = snapshot(root)
        private.parent.mkdir(exist_ok=True)
        preview = private.parent / 'analysis.json'
        save_analysis(preview, data)
        return preview, dict(revision=data['revision'], verified=False,
                             semantic_review=review_status(root, data, settings['reviewed_revision']))
    with rollback_on_failure(root, public, private):
        return build_current(root, settings, cli, public, private)


def save_analysis(path, data):
    """Keep source bodies out of reports / Không ghi thân mã nguồn vào báo cáo."""
    save(path, {**data, 'files': [{k:v for k,v in f.items() if k != 'text'} for f in data['files']]})


def build_current(root, settings, cli, public, private):
    """Replace the current version, without dated archives / Thay bản hiện hành, không tạo kho phiên bản theo ngày."""
    data = snapshot(root)
    review = review_status(root, data, settings['reviewed_revision'])
    previous = json.loads((private / 'status.json').read_text(encoding='utf-8')) if (private / 'status.json').exists() else {}
    signature = generator_signature()
    if (previous.get('verified') and previous.get('semantic_review') == review
            and previous.get('generator_signature') == signature):
        old = json.loads((private / 'analysis.json').read_text(encoding='utf-8'))
        old_files = {f['path']: f['sha256'] for f in old['files']}
        new_files = {f['path']: f['sha256'] for f in data['files']}
        # A docs-only commit keeps the verified source pin / Commit chỉ đổi tài liệu giữ nguyên mốc mã đã kiểm.
        if old_files == new_files and previous.get('path') == public.relative_to(root).as_posix() and all(
                verified_receipt(private / f'{s}.json', public / f'{s}.html', private, s) for s in previous['diagrams']):
            return refresh_home(root, settings)
    stamp = datetime.now().strftime('%Y%m%d-%H%M%S-%f')
    public.mkdir(parents=True, exist_ok=True)
    private.mkdir(parents=True, exist_ok=True)
    specs = candidates(data, public.relative_to(root.resolve()).as_posix())
    # Analysis stays outside the deliverable directory / Phân tích nằm ngoài thư mục sơ đồ bàn giao.
    save_analysis(private / 'analysis.json', data)
    for slug, spec in specs.items():
        save(private / f'{slug}.json', spec)
    receipts = render_diagrams(root, cli, public, private, specs, data, stamp)
    status = dict(revision=data['revision'], generated_at=stamp, path=public.relative_to(root).as_posix(),
                  generator_signature=signature,
                  verified=True, semantic_review=review,
                  diagrams=list(specs), file_count=len(data['files']),
                  symbol_count=sum(len(f['symbols']) for f in data['files']),
                  update_notices=[r['update'] for r in receipts.values() if r.get('update', {}).get('noticeRequired')])
    write_index(data, specs, public, review)
    prune_previous(public, private, previous, specs, receipts)
    save(private / 'status.json', status)
    (private.parent / 'analysis.json').unlink(missing_ok=True)
    return public, status


def render_diagrams(root, cli, public, private, specs, data, stamp):
    """Verify each native diagram / Kiểm từng sơ đồ Archify."""
    receipts = {}
    evidence_root = root
    if data['synthetic_repository_url']:
        # A separate local clone satisfies Archify origin checks / Clone riêng đáp ứng origin, không sửa repo thật.
        evidence_root = private / 'source-evidence'
        if not evidence_root.exists():
            subprocess.run(['git', 'clone', '--shared', '--no-checkout', str(root), str(evidence_root)],
                           check=True, capture_output=True)
            subprocess.run(['git', '-C', str(evidence_root), 'remote', 'set-url', 'origin', data['repository']['url']],
                           check=True, capture_output=True)
    for slug, spec in specs.items():
        cached = verified_receipt(private / f'{slug}.json', public / f'{slug}.html', private, slug)
        if cached:
            receipts[slug] = cached
            print(f'Archify: {slug} (verified, unchanged)', flush=True)
            continue
        print(f'Archify: {slug}', flush=True)
        receipts[slug] = finalize(evidence_root, cli, spec, private / f'{slug}.json',
                                  public / f'{slug}.html', private / f'r-{slug}-{stamp[-6:]}')
    return receipts


def main():
    """CLI entry; no application services are started / Lệnh chạy, không khởi động ứng dụng."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archify', help='Installed archify.mjs path')
    parser.add_argument('--out', type=Path, help='Only the local diagrams/ directory is accepted')
    parser.add_argument('--inventory-only', action='store_true', help='Generate inputs only; never publish latest')
    parser.add_argument('--home-only', action='store_true', help='Refresh the latest snapshot home only')
    parser.add_argument('--resume', action='store_true', help='Compatibility flag. Verified diagrams are reused automatically')
    parser.add_argument('--accept-workflows', action='store_true', help='Record HEAD after manually reviewing workflow semantics')
    args = parser.parse_args()
    settings = json.loads(SETTINGS.read_text(encoding='utf-8'))
    if args.accept_workflows:
        # Explicit acknowledgement records the reviewed baseline / Ghi mốc đã rà khi được yêu cầu rõ.
        settings['reviewed_revision'] = git(ROOT, 'rev-parse', 'HEAD').decode().strip()
        save(SETTINGS, settings)
    cache = ROOT / '.archify'
    cache.mkdir(exist_ok=True)
    lock = cache / '.update.lock'
    try:
        descriptor = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        parser.exit(1, f'Architecture update already running or interrupted: {lock}\n')
    try:
        with os.fdopen(descriptor, 'w') as handle:
            handle.write(str(os.getpid()))
        if args.home_only:
            target, status = refresh_home(ROOT, settings)
        else:
            cli = None if args.inventory_only else archify_cli(args.archify)
            target, status = build(ROOT, settings, cli, out=args.out, inventory_only=args.inventory_only, resume=args.resume)
        save(cache / 'last-update.json', dict(ok=True, output=str(target), **status))
        print(str(target if args.inventory_only else target / 'index.html'))
        if status['semantic_review']['required']:
            print('Workflow semantic review required; see status.json', file=sys.stderr)
    except Exception as error:
        save(cache / 'last-update.json', dict(ok=False, error=str(error)))
        print(str(error), file=sys.stderr)
        return 1
    finally:
        lock.unlink()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
