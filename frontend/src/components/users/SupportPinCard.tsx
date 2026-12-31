/** Mục mã PIN trên trang hỗ trợ: xin cấp lại và xem lại đều nằm trong hộp thoại PIN sẵn có. */
import React, { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { UserViewPinModal } from './UserViewPinModal';

export const SupportPinCard: React.FC = () => {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  if ((user?.clearance_level_id || 1) < 4) return null; // chỉ cấp 4-5 dùng mã PIN
  return (
    <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 flex-wrap">
      <div>
        <h2 className="text-sm font-bold text-slate-900 dark:text-white">Mã PIN</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">Xem lại mã PIN hoặc xin cấp lại</p>
      </div>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="qk7-ipad-touch-btn px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
      >
        <KeyRound className="w-4 h-4" /> Mã PIN của tôi
      </button>
      <UserViewPinModal open={open} onClose={() => setOpen(false)} />
    </div>
  );
};

export default SupportPinCard;
