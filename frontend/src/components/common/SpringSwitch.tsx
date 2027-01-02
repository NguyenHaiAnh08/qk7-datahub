// Lucian UX/UI Prompt #433 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#433
import React, { useId, useState } from 'react';
import './SpringSwitch.css';

interface SpringSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  /** Dòng phụ dưới nhãn, ví dụ trạng thái hiện tại */
  hint?: string;
  className?: string;
}

/** Nút gạt bật/tắt: núm giãn ra khi nhấn giữ rồi trượt sang. Bấm được cả hàng; dùng được Tab và Space. */
export const SpringSwitch: React.FC<SpringSwitchProps> = ({ checked, onChange, label, hint, className = '' }) => {
  const [pressed, setPressed] = useState(false);
  const id = useId();
  const release = () => setPressed(false);

  return (
    <label
      className={`u433 ${pressed ? 'is-press' : ''} ${className}`}
      onPointerDown={(e) => e.button === 0 && setPressed(true)}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
    >
      <span className="min-w-0">
        <span id={`${id}-label`} className="block text-[13px] font-semibold text-slate-900 dark:text-slate-100">
          {label}
        </span>
        {hint && (
          <span id={`${id}-hint`} className="block mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {hint}
          </span>
        )}
      </span>
      <input
        className="u433-in"
        type="checkbox"
        role="switch"
        checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => onChange(e.target.checked)}
        onKeyDown={(e) => e.key === ' ' && setPressed(true)}
        onKeyUp={release}
        onBlur={release}
      />
      <span className="u433-sw" aria-hidden="true" />
    </label>
  );
};
