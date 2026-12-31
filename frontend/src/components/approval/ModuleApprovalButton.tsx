/** Trang Bài giảng không có hộp đề xuất riêng: nút này chỉ hiện khi có yêu cầu đang chờ. Văn bản, Thư viện gộp trong PendingProposalsModal. */
import React, { useState } from 'react';
import { Modal } from 'antd';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useApprovalContext } from '../../contexts/ApprovalContext';
import { ApprovalQueuePage } from '../../pages/ApprovalQueuePage';
import type { ApprovalModule } from '../../utils/approvalUtils';

export const ModuleApprovalButton: React.FC<{ module: ApprovalModule; onClose?: () => void }> = ({ module, onClose }) => {
  const { hasPermission } = useAuth();
  const { moduleCounts, refresh } = useApprovalContext();
  const [open, setOpen] = useState(false);
  const count = moduleCounts[module] || 0;
  if (!hasPermission('APPROVAL_VALIDATE') || (!count && !open)) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => { refresh(); setOpen(true); }}
        className="qk7-ipad-touch-btn px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold rounded-lg text-xs flex items-center gap-2 border border-slate-300 dark:border-slate-700 transition-colors cursor-pointer shrink-0"
        title="Duyệt yêu cầu xin xem, xoá bài giảng"
      >
        <ShieldCheck className="w-4 h-4" />
        <span>Đề xuất chờ duyệt</span>
        {count > 0 && <span className="px-1.5 rounded-full bg-amber-600 text-white text-[10px] font-bold tabular-nums">{count}</span>}
      </button>
      <Modal
        open={open}
        onCancel={() => { setOpen(false); refresh(); onClose?.(); }}
        footer={null}
        width={1100}
        destroyOnHidden
      >
        <ApprovalQueuePage module={module} />
      </Modal>
    </>
  );
};

export default ModuleApprovalButton;
