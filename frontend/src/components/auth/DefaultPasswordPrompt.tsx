import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { http } from '../../services/http';
import './DefaultPasswordPrompt.css';

const STRENGTH_LABELS = ['', 'Yếu', 'Trung bình', 'Mạnh', 'Rất mạnh'] as const;

function scorePassword(value: string): number {
  if (!value) return 0;
  const score =
    (value.length >= 8 ? 1 : 0) +
    (/\d/.test(value) ? 1 : 0) +
    (/[^A-Za-z0-9\s]/.test(value) ? 1 : 0) +
    (value.length >= 12 || (/[a-z]/.test(value) && /[A-Z]/.test(value)) ? 1 : 0);
  return Math.max(1, score);
}

interface AnimatedEyeButtonProps {
  visible: boolean;
  onToggle: () => void;
}

const AnimatedEyeButton: React.FC<AnimatedEyeButtonProps> = ({ visible, onToggle }) => (
  <button
    type="button"
    className="u404-eye"
    aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
    aria-pressed={visible}
    onMouseDown={(e) => e.preventDefault()}
    onClick={onToggle}
  >
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <g className="lid">
        <path d="M2 10s3-5.2 8-5.2S18 10 18 10s-3 5.2-8 5.2S2 10 2 10z" />
        <circle cx="10" cy="10" r="2.4" />
      </g>
      <g className="lash">
        <path d="M3 10.4c2 2.4 4.4 3.4 7 3.4s5-1 7-3.4M6 13l-1 1.6M10 14v1.8M14 13l1 1.6" />
      </g>
    </svg>
  </button>
);

/** Hiện mỗi lần mở trang khi tài khoản còn dùng mật khẩu mặc định. "Bỏ qua" chỉ ẩn tới lần mở sau. */
export const DefaultPasswordPrompt: React.FC<{ userId: string | null }> = ({ userId }) => {
  const uid = useId();
  const pwInputId = `${uid}-pw`;
  const confirmInputId = `${uid}-confirm`;

  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [focusedField, setFocusedField] = useState<'pw' | 'confirm' | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [morphSuccess, setMorphSuccess] = useState(false);
  const [done, setDone] = useState(false);

  const doneTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (doneTimerRef.current !== null) {
      window.clearTimeout(doneTimerRef.current);
      doneTimerRef.current = null;
    }
    setOpen(false);
    setPassword('');
    setConfirm('');
    setShowPassword(false);
    setShowConfirm(false);
    setFocusedField(null);
    setError('');
    setSaving(false);
    setMorphSuccess(false);
    setDone(false);

    if (!userId) return;
    let cancelled = false;
    http<{ is_default: boolean }>('/api/auth/password-status', { skipErrorNotification: true })
      .then((r) => {
        if (!cancelled) setOpen(Boolean(r.is_default));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId]);

  useEffect(() => {
    return () => {
      if (doneTimerRef.current !== null) {
        window.clearTimeout(doneTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving && !morphSuccess) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, morphSuccess]);

  const rules = useMemo(
    () => [
      { id: `${uid}-r0`, label: 'Ít nhất 8 ký tự', ok: password.length >= 8 },
      { id: `${uid}-r1`, label: 'Có ít nhất 1 chữ số (0–9)', ok: /\d/.test(password) },
      { id: `${uid}-r2`, label: 'Có ít nhất 1 ký tự đặc biệt (!@#$...)', ok: /[^A-Za-z0-9\s]/.test(password) },
      {
        id: `${uid}-r3`,
        label: 'Mật khẩu xác nhận trùng khớp',
        ok: confirm.length > 0 && confirm === password,
      },
    ],
    [uid, password, confirm]
  );

  const strength = useMemo(() => scorePassword(password), [password]);
  const allRulesOk = rules.every((rule) => rule.ok);
  const hasMismatch = confirm.length > 0 && confirm !== password;

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || morphSuccess) return;
    if (!allRulesOk) {
      setError('Vui lòng đáp ứng đầy đủ các tiêu chí mật khẩu bên dưới.');
      return;
    }
    if (new TextEncoder().encode(password).length > 72) {
      setError('Mật khẩu mới quá dài (tối đa 72 byte).');
      return;
    }

    setSaving(true);
    setError('');
    try {
      await http('/api/auth/change-default-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ new_password: password, confirm_password: confirm }),
        skipErrorNotification: true,
      });
      setMorphSuccess(true);
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      doneTimerRef.current = window.setTimeout(
        () => {
          setMorphSuccess(false);
          setDone(true);
        },
        reducedMotion ? 450 : 1100
      );
    } catch (err: any) {
      setError(err?.message || 'Không đổi được mật khẩu.');
    } finally {
      setSaving(false);
    }
  };

  const strengthText = STRENGTH_LABELS[strength] || '';
  const liveMessage = morphSuccess || done
    ? 'Đã đổi mật khẩu thành công'
    : allRulesOk
      ? 'Mật khẩu hợp lệ, sẵn sàng đổi mật khẩu'
      : '';

  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-white/80 dark:bg-slate-950/75 backdrop-blur-md transition-colors duration-200">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="default-pw-title"
        data-lv={strength}
        className="ux u404 relative w-full max-w-[420px] rounded-2xl border border-slate-200/90 dark:border-slate-700/70 bg-white dark:bg-[#111827] shadow-[0_24px_60px_-16px_rgba(15,23,42,0.2)] dark:shadow-[0_28px_64px_-12px_rgba(0,0,0,0.72)] overflow-hidden"
      >
        <div className="h-1 w-full bg-gradient-to-r from-emerald-700 via-amber-500 to-emerald-600" />

        <div className="p-6">
          <div className="flex items-start gap-3.5">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${
                done
                  ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400'
                  : 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/30 text-amber-700 dark:text-amber-400'
              }`}
            >
              {done ? <ShieldCheck className="w-5 h-5" /> : <ShieldAlert className="w-5 h-5" />}
            </div>

            <div className="min-w-0">
              <h2
                id="default-pw-title"
                className="text-lg font-bold text-slate-900 dark:text-slate-100 leading-snug"
              >
                {done ? 'Đã đổi mật khẩu' : 'Đổi mật khẩu mặc định'}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                {done
                  ? 'Mật khẩu cá nhân đã được cập nhật an toàn. Lần đăng nhập sau hãy sử dụng mật khẩu mới.'
                  : 'Tài khoản đang sử dụng mật khẩu mặc định. Hãy thiết lập mật khẩu riêng để bảo vệ dữ liệu đơn vị.'}
              </p>
            </div>
          </div>

          {done ? (
            <div className="mt-5">
              <button
                type="button"
                className="w-full min-h-[46px] rounded-xl military-btn-primary text-sm font-bold cursor-pointer"
                onClick={() => setOpen(false)}
              >
                Tiếp tục vào hệ thống
              </button>
            </div>
          ) : (
            <form onSubmit={submit} className="mt-5" noValidate>
              {/* Ô 1: Mật khẩu mới */}
              <div
                className={`u404-f ${focusedField === 'pw' ? 'is-f' : ''} ${
                  focusedField === 'pw' || password.length > 0 ? 'is-up' : ''
                }`}
              >
                <input
                  id={pwInputId}
                  type={showPassword ? 'text' : 'password'}
                  autoFocus
                  autoComplete="new-password"
                  aria-describedby={rules.map((r) => r.id).join(' ')}
                  className="u404-in"
                  value={password}
                  onFocus={() => setFocusedField('pw')}
                  onBlur={() => setFocusedField((prev) => (prev === 'pw' ? null : prev))}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError('');
                  }}
                />
                <label htmlFor={pwInputId}>Mật khẩu mới</label>
                <AnimatedEyeButton
                  visible={showPassword}
                  onToggle={() => setShowPassword((prev) => !prev)}
                />
              </div>

              {/* Thanh đo độ mạnh 4 nấc */}
              <div className="u404-st">
                <div
                  className="u404-bars"
                  role="meter"
                  aria-label="Độ mạnh mật khẩu"
                  aria-valuemin={0}
                  aria-valuemax={4}
                  aria-valuenow={strength}
                  aria-valuetext={strengthText}
                >
                  {[0, 1, 2, 3].map((idx) => (
                    <i key={idx} className={idx < strength ? 'is-on' : undefined} />
                  ))}
                </div>
                <em>{strengthText}</em>
              </div>

              {/* Ô 2: Nhập lại mật khẩu mới */}
              <div
                className={`u404-f mt-3 ${focusedField === 'confirm' ? 'is-f' : ''} ${
                  focusedField === 'confirm' || confirm.length > 0 ? 'is-up' : ''
                } ${hasMismatch ? 'is-err' : ''}`}
              >
                <input
                  id={confirmInputId}
                  type={showConfirm ? 'text' : 'password'}
                  autoComplete="new-password"
                  className="u404-in"
                  value={confirm}
                  onFocus={() => setFocusedField('confirm')}
                  onBlur={() => setFocusedField((prev) => (prev === 'confirm' ? null : prev))}
                  onChange={(e) => {
                    setConfirm(e.target.value);
                    if (error) setError('');
                  }}
                />
                <label htmlFor={confirmInputId}>Nhập lại mật khẩu mới</label>
                <AnimatedEyeButton
                  visible={showConfirm}
                  onToggle={() => setShowConfirm((prev) => !prev)}
                />
              </div>

              {/* Danh sách quy tắc kiểm tra tick nảy */}
              <ul className="u404-rules">
                {rules.map((rule) => (
                  <li key={rule.id} id={rule.id} className={rule.ok ? 'is-ok' : undefined}>
                    <svg viewBox="0 0 18 18" aria-hidden="true">
                      <circle cx="9" cy="9" r="8" />
                      <path d="M5.6 9.3l2.3 2.3 4.6-4.8" />
                    </svg>
                    <span>{rule.label}</span>
                  </li>
                ))}
              </ul>

              {error && (
                <div
                  role="alert"
                  className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-950/40 px-3 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div className="u404-go-wrap">
                <button
                  type="submit"
                  aria-disabled={!allRulesOk || saving || morphSuccess}
                  className={`u404-go ${allRulesOk && !morphSuccess ? 'is-awake' : ''} ${
                    saving ? 'is-busy' : ''
                  } ${morphSuccess ? 'is-ok' : ''}`}
                >
                  <span className="u404-go-label">
                    {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>{saving ? 'Đang lưu…' : 'Đổi mật khẩu'}</span>
                  </span>
                  <svg className="u404-go-check" viewBox="0 0 22 22" aria-hidden="true">
                    <path d="M5.5 11.5l4 4L17 7.5" />
                  </svg>
                </button>
              </div>

              <button
                type="button"
                disabled={saving || morphSuccess}
                className="mt-2 w-full min-h-[38px] rounded-xl text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 transition-colors disabled:opacity-50 cursor-pointer"
                onClick={() => setOpen(false)}
              >
                Bỏ qua
              </button>
            </form>
          )}
        </div>

        <p className="u404-live" role="status">
          {liveMessage}
        </p>
      </div>
    </div>
  );
};
