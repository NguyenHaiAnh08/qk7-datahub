import React, { useEffect, useState } from 'react';
import { http } from '../../services/http';

/** Hiện mỗi lần mở trang khi tài khoản còn dùng mật khẩu mặc định. "Bỏ qua" chỉ ẩn tới lần mở sau. */
export const DefaultPasswordPrompt: React.FC<{ userId: string | null }> = ({ userId }) => {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    setOpen(false);
    setPassword('');
    setConfirm('');
    setError('');
    setDone(false);
    if (!userId) return;
    let cancelled = false;
    http<{ is_default: boolean }>('/api/auth/password-status', { skipErrorNotification: true })
      .then((r) => { if (!cancelled) setOpen(Boolean(r.is_default)); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [userId]);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) return setError('Mật khẩu mới cần ít nhất 8 ký tự.');
    if (password !== confirm) return setError('Hai lần nhập mật khẩu không khớp.');
    setSaving(true);
    setError('');
    try {
      await http('/api/auth/change-default-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ new_password: password, confirm_password: confirm }),
        skipErrorNotification: true,
      });
      setDone(true);
    } catch (err: any) {
      setError(err?.message || 'Không đổi được mật khẩu.');
    } finally {
      setSaving(false);
    }
  };

  const inputClass = 'w-full min-h-[44px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 '
    + 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 outline-none focus:border-emerald-600';
  const primaryClass = 'w-full min-h-[44px] rounded-lg bg-emerald-800 hover:bg-emerald-700 text-white font-bold disabled:opacity-60';

  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-slate-900/60">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="default-pw-title"
        className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 p-5"
      >
        <h2 id="default-pw-title" className="text-lg font-bold text-slate-900 dark:text-slate-100">
          {done ? 'Đã đổi mật khẩu' : 'Đổi mật khẩu mặc định'}
        </h2>

        {done ? (
          <>
            <p className="mt-2 mb-4 text-sm text-slate-600 dark:text-slate-400">Lần đăng nhập sau hãy dùng mật khẩu mới.</p>
            <button type="button" className={primaryClass} onClick={() => setOpen(false)}>Đóng</button>
          </>
        ) : (
          <form onSubmit={submit} className="mt-2 space-y-3">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Bạn đang dùng mật khẩu mặc định, người khác có thể đoán được.
            </p>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
              Mật khẩu mới
              <input
                type="password"
                autoFocus
                autoComplete="new-password"
                className={`${inputClass} mt-1`}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <label className="block text-sm font-semibold text-slate-700 dark:text-slate-300">
              Nhập lại mật khẩu mới
              <input
                type="password"
                autoComplete="new-password"
                className={`${inputClass} mt-1`}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </label>
            {error && <p role="alert" className="text-sm font-semibold text-red-700 dark:text-red-400">{error}</p>}
            <button type="submit" className={primaryClass} disabled={saving}>
              {saving ? 'Đang lưu…' : 'Đổi mật khẩu'}
            </button>
            <button
              type="button"
              className="w-full min-h-[44px] text-sm text-slate-500 dark:text-slate-400 hover:underline"
              onClick={() => setOpen(false)}
            >
              Bỏ qua
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
