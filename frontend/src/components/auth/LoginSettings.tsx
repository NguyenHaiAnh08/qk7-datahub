import React, { useEffect, useRef, useState } from 'react';
import { Settings } from 'lucide-react';
import { SpringSwitch } from '../common/SpringSwitch';
import { useDeviceMode } from '../../contexts/DeviceModeContext';
import './LoginSettings.css';

interface LoginSettingsProps {
  videoOn: boolean;
  drumOn: boolean;
  onVideoChange: (on: boolean) => void;
  onDrumChange: (on: boolean) => void;
}

/** Nút bánh răng trên thanh đầu trang đăng nhập, mở khung bật/tắt chuyển động nền. */
export const LoginSettings: React.FC<LoginSettingsProps> = ({ videoOn, drumOn, onVideoChange, onDrumChange }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const { deviceMode } = useDeviceMode();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    // Màn hình hẹp: khung neo theo thanh đầu trang (static) để không tràn mép trái
    <div ref={rootRef} className="static sm:relative shrink-0">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Cài đặt hiển thị trang đăng nhập"
        aria-expanded={open}
        aria-controls="login-settings-panel"
        title="Cài đặt"
        className={`login-gear ${
          deviceMode === 'ipad' ? 'w-11 h-11 rounded-xl' : 'w-8 h-8 rounded-lg'
        } flex items-center justify-center cursor-pointer border shadow-sm transition-colors duration-200 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
          open
            ? 'bg-[#166534] border-[#166534] text-white dark:bg-emerald-600/25 dark:border-emerald-500/40 dark:text-emerald-300'
            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-700'
        }`}
      >
        <Settings className="w-[18px] h-[18px]" aria-hidden="true" />
      </button>

      <div
        id="login-settings-panel"
        role="group"
        aria-label="Cài đặt hiển thị"
        className={`login-settings-panel ${
          open ? 'is-open' : ''
        } absolute right-4 sm:right-0 top-full mt-4 sm:mt-5 w-[300px] max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#1e293b] shadow-xl px-4 py-3`}
      >
        <p className="text-xs font-bold text-emerald-800 dark:text-emerald-400 pb-2 border-b border-slate-200 dark:border-white/10">
          Cài đặt hiển thị
        </p>
        <SpringSwitch
          className="min-h-[60px]"
          label="Video chạy nền đăng nhập"
          hint={videoOn ? 'Đang chạy' : 'Đã tạm dừng'}
          checked={videoOn}
          onChange={onVideoChange}
        />
        <SpringSwitch
          className="min-h-[60px] border-t border-slate-100 dark:border-white/10"
          label="Trống đồng xoay"
          hint={drumOn ? 'Đang xoay' : 'Đã tạm dừng'}
          checked={drumOn}
          onChange={onDrumChange}
        />
      </div>
    </div>
  );
};
