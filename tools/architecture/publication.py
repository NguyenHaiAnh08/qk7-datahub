"""Keep one short-path publication and its evidence / Chỉ giữ một bộ sơ đồ ở đường dẫn ngắn."""
from contextlib import contextmanager
from hashlib import sha256
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory


def checked_path(root, path):
    """Reject operations outside this worktree / Chặn thao tác ngoài worktree này."""
    target = Path(path).resolve()
    target.relative_to(Path(root).resolve())
    if target == Path(root).resolve():
        raise ValueError('Refusing to replace the worktree root')
    return target


def locations(root, settings, out=None):
    """Separate committed diagrams from local verification / Tách sơ đồ commit và bằng chứng cục bộ."""
    root = Path(root).resolve()
    public = root / 'diagrams'
    if (root / settings['output_root'] != public or checked_path(root, public) != public
            or (out is not None and checked_path(root, out) != public)):
        raise ValueError('Publish only to the local diagrams directory')
    private = checked_path(root, Path(root) / '.archify/current')
    if private != root / '.archify/current':
        raise ValueError('Expected local verification directory')
    return public, private


@contextmanager
def rollback_on_failure(root, public, private):
    """Restore the previous complete version after a failed gate / Khôi phục bản đầy đủ nếu kiểm tra thất bại."""
    cache = Path(root) / '.archify'
    cache.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix='rollback-', dir=cache) as folder:
        backup = Path(folder)
        targets = [checked_path(root, p) for p in (public, private)]
        existed = [p.exists() for p in targets]
        for i, target in enumerate(targets):
            if existed[i]:
                shutil.copytree(target, backup / str(i))
        try:
            yield
        except BaseException:
            for i, target in enumerate(targets):
                if target.exists():
                    shutil.rmtree(checked_path(root, target))
                if existed[i]:
                    shutil.copytree(backup / str(i), target)
            raise


def generator_signature():
    """Invalidate reuse when authoring tools change / Hủy tái dùng khi bộ sinh thay đổi."""
    digest = sha256()
    for path in sorted(Path(__file__).parent.iterdir()):
        if path.suffix in {'.py', '.css', '.js'}:
            digest.update(path.name.encode())
            digest.update(path.read_bytes())
    return digest.hexdigest()


def prune_previous(public, private, previous, specs, receipts):
    """Remove only stale managed outputs and receipts / Chỉ xóa đầu ra và receipt do bộ sinh quản lý đã cũ."""
    for slug in set(previous.get('diagrams', [])) - specs.keys():
        if not slug or Path(slug).name != slug:
            raise ValueError('Invalid diagram name')
        for name in (f'{slug}.html', f'{slug}.delivery.json'):
            checked_path(public, public / name).unlink(missing_ok=True)
        checked_path(private, private / f'{slug}.json').unlink(missing_ok=True)
    keep = {Path(r['evidence']['receipt']).parent.resolve() for r in receipts.values() if r.get('evidence', {}).get('receipt')}
    for folder in private.glob('r-*'):
        if folder.is_dir() and folder.resolve() not in keep:
            if checked_path(private, folder) != folder:
                raise ValueError('Unexpected receipt link')
            shutil.rmtree(folder)
