"""Install an additive local post-commit hook / Cài hook cục bộ, giữ hook đang có."""
from pathlib import Path
import shlex
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
MARKER = '# local-pdf-rag-architecture'


def install(root=ROOT, python=None):
    """Respect core.hooksPath and preserve existing hook bytes / Tôn trọng hooksPath và giữ hook cũ."""
    hooks = subprocess.check_output(['git', '-C', str(root), 'rev-parse', '--git-path', 'hooks'], text=True).strip()
    folder = Path(hooks)
    folder = folder if folder.is_absolute() else root / folder
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / 'post-commit'
    original = target.read_bytes() if target.exists() else b''
    if MARKER.encode() in original:
        return target
    if target.is_symlink():
        raise ValueError(f'Refusing to replace symlink hook: {target}')
    if original and not original.startswith((b'#!/bin/sh', b'#!/usr/bin/env sh', b'#!/bin/bash')):
        raise ValueError(f'Existing non-shell hook requires manual chaining: {target}')
    # Existing hooks can exit early; run them in a child / Hook cũ chạy riêng để không chặn hook mới.
    backup = folder / 'post-commit.before-architecture'
    if original:
        if backup.exists():
            raise FileExistsError(f'Hook backup already exists: {backup}')
        backup.write_bytes(original)
    command = shlex.quote(str(Path(python or sys.executable).resolve()).replace('\\', '/'))
    text = '#!/bin/sh\n' + MARKER + '\n'
    if original:
        text += f'sh {shlex.quote(str(backup.resolve()).replace(chr(92), "/"))} "$@"\n'
    text += 'cd "$(git rev-parse --show-toplevel)" || exit 1\n'
    text += 'mkdir -p .archify\n'
    text += f'{command} -B -m tools.architecture.update > .archify/architecture-update.log 2>&1\n'
    text += 'result=$?\n'
    text += 'if [ "$result" -ne 0 ]; then echo "Architecture update FAILED; see .archify/architecture-update.log" >&2; fi\n'
    text += 'exit "$result"\n'
    target.write_text(text, encoding='utf-8', newline='\n')
    target.chmod(target.stat().st_mode | 0o111)
    return target


if __name__ == '__main__':
    print(install())
