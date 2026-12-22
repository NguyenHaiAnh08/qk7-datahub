// Màn hình "Cài đặt OCR" cho quản trị viên: xem cấu hình máy đọc OCR, chọn tự động hoặc tự chỉnh số tài liệu đọc cùng lúc.
import React, { useEffect, useState } from 'react';
import { Modal } from 'antd';
import { http } from '../../services/http';
import { toast } from './Toast';

type NumberKey = 'so_bo_doc' | 'page_timeout_s';

interface Settings {
  mode: 'auto' | 'manual';
  so_bo_doc: number;
  page_timeout_s: number;
}

interface View {
  settings: Settings;
  limits: Record<NumberKey, [number, number, number]>;
  hardware: {
    nhan_that: number; nhan_logic: number; ram_gb: number | null; gpu: boolean;
    goi_y: number; toi_da: number; dang_dung: number | null;
    gpu_chan_doan?: { card: string | null; driver: string | null; vram_mb: number | null; dang_dung: boolean; van_de: string | null; cach_sua: string | null };
  } | null;
  recommended: { so_bo_doc: number; page_timeout_s: number; reason: string } | null;
  effective: { so_bo_doc: number | null; page_timeout_s: number; manual: boolean };
  source: 'tu-dong' | 'cai-dat-tay' | 'bien-moi-truong' | null;
  ready: boolean;
  device_changed: boolean;
  warnings: string[];
  applying?: boolean;
}

const FIELDS: { key: NumberKey; label: string; hint: string; step: number }[] = [
  { key: 'so_bo_doc', label: 'Số tài liệu đọc cùng lúc', hint: 'Mỗi bộ đọc cần khoảng 4 nhân CPU và 3 GB RAM. Nhiều bộ thì tài liệu nhỏ không phải đợi tài liệu dài, nhưng tổng tốc độ không tăng gấp đôi.', step: 1 },
  { key: 'page_timeout_s', label: 'Hạn đọc một trang (giây)', hint: 'Quá hạn này thì việc đọc trang đó bị ngắt và thử lại. Trang bảng dày trên máy không GPU có thể mất hơn 200 giây.', step: 30 },
];

const SOURCE_LABEL: Record<string, string> = {
  'tu-dong': 'tự động theo máy',
  'cai-dat-tay': 'cài đặt tay',
  'bien-moi-truong': 'biến môi trường OCR_SO_BO_DOC (đang ép, cài đặt trên màn hình này không có tác dụng với số bộ đọc)',
};

const inputClass = 'w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-sm font-mono tabular-nums';

export const OcrSettingsModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const [view, setView] = useState<View | null>(null);
  const [form, setForm] = useState<Settings | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setView(null);
    setForm(null);
    setError('');
    http<View>('/api/ai/ocr-settings')
      .then((data) => { setView(data); setForm(data.settings); })
      .catch((err: Error) => setError(err.message || 'Không tải được cài đặt OCR'));
  }, [open]);

  const save = async () => {
    if (!form) return;
    setSaving(true);
    try {
      // Phải báo là JSON, nếu không máy chủ không đọc được nội dung
      const data = await http<View>('/api/ai/ocr-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      setView(data);
      setForm(data.settings);
      toast.success(data.applying ? 'Đã lưu. OCR đang dựng lại các bộ đọc, vài chục giây nữa là xong.' : 'Đã lưu.', { title: 'CÀI ĐẶT OCR' });
    } catch (err: any) {
      toast.error(err.message || 'Không lưu được cài đặt OCR', { title: 'CÀI ĐẶT OCR' });
    } finally {
      setSaving(false);
    }
  };

  const hw = view?.hardware;
  const best = view?.recommended;
  const manual = form?.mode === 'manual';
  const useRecommended = () => {
    if (!form || !best) return;
    setForm({ ...form, so_bo_doc: best.so_bo_doc, page_timeout_s: best.page_timeout_s, mode: 'manual' });
  };

  return (
    <Modal title="Cài đặt OCR" open={open} onCancel={onClose} onOk={save} okText="Lưu" cancelText="Đóng"
      confirmLoading={saving} okButtonProps={{ disabled: !form }} width={520} destroyOnClose>
      {error && <p className="text-rose-600 text-sm">{error}</p>}
      {!error && !form && <p className="text-sm text-slate-500">Đang đọc cấu hình máy…</p>}
      {view && form && (
        <div className="space-y-4 text-sm">
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-3 space-y-1">
            {hw ? (
              <>
                <div>Máy đọc OCR: <b className="font-mono tabular-nums">{hw.nhan_that}</b> nhân thật ({hw.nhan_logic} luồng), <b className="font-mono tabular-nums">{hw.ram_gb ?? '?'}</b> GB RAM</div>
                <div>GPU: {hw.gpu ? `có${hw.gpu_chan_doan?.card ? ` (${hw.gpu_chan_doan.card}, ${Math.round((hw.gpu_chan_doan.vram_mb ?? 0) / 1024)} GB)` : ''}` : hw.gpu_chan_doan?.card ? `máy có ${hw.gpu_chan_doan.card} nhưng chưa dùng được, đọc bằng CPU` : 'không có, đọc bằng CPU'}</div>
                {hw.gpu_chan_doan?.van_de && (
                  <p className="rounded-md border border-amber-500/50 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 p-2 text-xs">
                    {hw.gpu_chan_doan.van_de}. Cách sửa: {hw.gpu_chan_doan.cach_sua}.
                  </p>
                )}
                <div>Đang đọc cùng lúc: <b className="font-mono tabular-nums">{hw.dang_dung ?? '?'}</b> tài liệu, theo {view.source ? SOURCE_LABEL[view.source] : '—'}</div>
                {!view.ready && <div className="text-amber-700 dark:text-amber-400">OCR đang nạp lại model, tạm dừng nhận trang.</div>}
              </>
            ) : (
              <div>Chưa dò được cấu hình: OCR nâng cao (cổng 8003) đang tắt. Chỉ lưu được chế độ tự động.</div>
            )}
          </div>

          {view.device_changed && (
            <p className="rounded-lg border border-amber-500/50 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 p-3">
              Đã đổi thiết bị nên cài đặt tay cũ không còn áp dụng, hệ thống đang dùng chế độ tự động. Hãy xem lại rồi bấm Lưu.
            </p>
          )}

          {best && (
            <div className="rounded-lg border border-emerald-700/30 p-3 space-y-2">
              <div className="font-medium">Đề xuất cho máy này</div>
              <div>
                <span className="font-mono tabular-nums">{best.so_bo_doc}</span> tài liệu cùng lúc, hạn một trang{' '}
                <span className="font-mono tabular-nums">{best.page_timeout_s}</span> giây.
              </div>
              <div className="text-xs text-slate-500">{best.reason}</div>
              <button type="button" onClick={useRecommended}
                className="min-h-[40px] px-4 rounded-lg text-xs font-bold border border-emerald-700/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-700/10 cursor-pointer">
                Dùng đề xuất
              </button>
            </div>
          )}

          <div className="flex gap-5">
            {([['auto', 'Tự động theo máy'], ['manual', 'Tự chỉnh']] as const).map(([value, label]) => (
              <label key={value} className="flex items-center gap-2 cursor-pointer min-h-[40px]">
                <input type="radio" name="ocr-mode" checked={form.mode === value} onChange={() => setForm({ ...form, mode: value })} />
                <span>{label}</span>
              </label>
            ))}
          </div>

          {!manual && (
            <p className="text-slate-500">Tự động dùng đúng các số đề xuất ở trên, và đổi theo khi chuyển máy.</p>
          )}

          {manual && FIELDS.map((f) => (
            <label key={f.key} className="block space-y-1">
              <span className="font-medium">{f.label}</span>
              <input type="number" className={inputClass} step={f.step}
                min={view.limits[f.key][0]} max={f.key === 'so_bo_doc' && hw ? hw.toi_da : view.limits[f.key][1]}
                value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value === '' ? ('' as any) : Number(e.target.value) })} />
              <span className="block text-xs text-slate-500">{f.hint}</span>
            </label>
          ))}

          {manual && hw && form.so_bo_doc > hw.goi_y && (
            <p className="rounded-lg border border-amber-500/50 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 p-3">
              Cao hơn mức đề xuất ({hw.goi_y}). Bấm Lưu để xem cảnh báo cụ thể về RAM và CPU của máy này.
            </p>
          )}
          {view.warnings.length > 0 && (
            <ul className="rounded-lg border border-amber-500/50 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 p-3 space-y-1 list-disc pl-6">
              {view.warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          )}

          <p className="text-xs text-slate-500">
            Đổi số tài liệu đọc cùng lúc sẽ dựng lại các bộ đọc: việc đọc trang đang dở chạy nốt, các trang kế tạm dừng vài chục giây. Các trang đã đọc không mất.
          </p>
        </div>
      )}
    </Modal>
  );
};
