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

ROOT = Path(__file__).resolve().parents[2]
SETTINGS = ROOT / 'docs/architecture/settings.json'


def save(path, value):
    """Write UTF-8 JSON / Ghi JSON UTF-8."""
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def review_status(root, data, reviewed):
    """Flag source changes instead of inventing semantics / Báo thay đổi mã, không tự đoán ý nghĩa."""
    previous = snapshot(root, reviewed)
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
        raise RuntimeError(f'Archify failed for {output.name}; see {evidence / "command.stdout.json"}')
    receipt = json.loads(result.stdout)
    if not receipt.get('ok') or receipt.get('repositoryReferences', {}).get('status') != 'verified':
        raise RuntimeError(f'Unverified repository evidence: {output.name}')
    return receipt


def publish_home_link(output_root, public):
    """Always enter through the designed home / Luôn mở vào trang chủ đã thiết kế."""
    href = public.relative_to(output_root.resolve()).as_posix() + '/index.html'
    pending = output_root / 'index.pending.html'
    pending.write_text(f'<!doctype html><html lang="vi"><meta charset="utf-8"><meta http-equiv="refresh" content="0; url={href}"><title>Kiến trúc mới nhất</title><a href="{href}">Mở trang chủ sơ đồ</a></html>', encoding='utf-8')
    pending.replace(output_root / 'index.html')


def refresh_home(root, settings):
    """Refresh navigation without rerendering verified diagrams / Sửa trang chủ, không dựng lại sơ đồ đã kiểm."""
    output_root = root / settings['output_root']
    latest = json.loads((output_root / 'latest.json').read_text(encoding='utf-8'))
    public = (root / latest['path']).resolve()
    public.relative_to(root.resolve())
    if not latest['verified']:
        raise ValueError('Latest diagram snapshot has not passed its gates')
    private = public.parent / '_build'
    data = json.loads((private / 'analysis.json').read_text(encoding='utf-8'))
    specs = {slug: json.loads((private / f'{slug}.json').read_text(encoding='utf-8')) for slug in latest['diagrams']}
    write_index(data, specs, public, latest['semantic_review'])
    publish_home_link(output_root, public)
    return public.parent, latest


def verified_receipt(candidate, output, private, slug):
    """Reuse only byte-identical completed gates during repair / Chỉ tái dùng kết quả đạt có byte khớp khi sửa."""
    if not output.exists():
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
    data = snapshot(root)
    review = review_status(root, data, settings['reviewed_revision'])
    output_root = root / settings['output_root']
    stamp = datetime.now().strftime('%Y%m%d-%H%M%S-%f')
    target = Path(out).resolve() if out else output_root / f'{data["revision"][:12]}-{stamp}'
    target = target.resolve()
    relative = target.relative_to(root.resolve()).as_posix()
    target.mkdir(parents=True, exist_ok=resume)
    public, private = target / 'diagrams', target / '_build'
    public.mkdir(exist_ok=True)
    private.mkdir(exist_ok=True)
    specs = candidates(data, relative + '/diagrams')
    # Analysis stays outside the deliverable directory / Phân tích nằm ngoài thư mục sơ đồ bàn giao.
    save(private / 'analysis.json', {**data, 'files': [{k:v for k,v in f.items() if k != 'text'} for f in data['files']]})
    for slug, spec in specs.items():
        save(private / f'{slug}.json', spec)
    receipts = {}
    if not inventory_only:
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
            cached = verified_receipt(private / f'{slug}.json', public / f'{slug}.html', private, slug) if resume else None
            if cached:
                receipts[slug] = cached
                print(f'Archify: {slug} (đã kiểm, byte không đổi)', flush=True)
                continue
            print(f'Archify: {slug}', flush=True)
            receipts[slug] = finalize(evidence_root, cli, spec, private / f'{slug}.json',
                                      public / f'{slug}.html', private / f'r-{slug}-{stamp[-6:]}')
    status = dict(revision=data['revision'], generated_at=stamp,
                  verified=not inventory_only, semantic_review=review,
                  diagrams=list(specs), file_count=len(data['files']),
                  symbol_count=sum(len(f['symbols']) for f in data['files']),
                  update_notices=[r['update'] for r in receipts.values() if r.get('update', {}).get('noticeRequired')])
    save(private / 'status.json', status)
    if not inventory_only:
        write_index(data, specs, public, review)
        output_root.mkdir(parents=True, exist_ok=True)
        publish_home_link(output_root, public)
        save(output_root / 'latest.json', dict(path=public.relative_to(root).as_posix(), **status))
    return target, status


def main():
    """CLI entry; no application services are started / Lệnh chạy, không khởi động ứng dụng."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archify', help='Installed archify.mjs path')
    parser.add_argument('--out', type=Path, help='New output folder inside this repository')
    parser.add_argument('--inventory-only', action='store_true', help='Generate inputs only; never publish latest')
    parser.add_argument('--home-only', action='store_true', help='Refresh the latest snapshot home only')
    parser.add_argument('--resume', action='store_true', help='Repair the folder selected with --out; keep earlier browser evidence')
    parser.add_argument('--accept-workflows', action='store_true', help='Record HEAD after manually reviewing workflow semantics')
    args = parser.parse_args()
    settings = json.loads(SETTINGS.read_text(encoding='utf-8'))
    if args.accept_workflows:
        # Explicit acknowledgement records the reviewed baseline / Ghi mốc đã rà khi được yêu cầu rõ.
        settings['reviewed_revision'] = git(ROOT, 'rev-parse', 'HEAD').decode().strip()
        save(SETTINGS, settings)
    output_root = ROOT / settings['output_root']
    output_root.mkdir(parents=True, exist_ok=True)
    lock = output_root / '.update.lock'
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
        save(output_root / 'last-update.json', dict(ok=True, output=str(target), **status))
        print(str(target / ('_build/analysis.json' if args.inventory_only else 'diagrams/index.html')))
        if status['semantic_review']['required']:
            print('Workflow semantic review required; see status.json', file=sys.stderr)
    except Exception as error:
        save(output_root / 'last-update.json', dict(ok=False, error=str(error)))
        print(str(error), file=sys.stderr)
        return 1
    finally:
        lock.unlink()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
