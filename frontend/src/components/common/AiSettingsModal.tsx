// Màn hình "Cài đặt AI" cho quản trị viên: xem cấu hình máy chạy AI, chọn tự động hoặc tự chỉnh thông số model.
import React, { useEffect, useState } from 'react';
import { Modal } from 'antd';
import { http } from '../../services/http';
import { toast } from './Toast';

type NumberKey = 'num_ctx' | 'top_k' | 'temperature' | 'num_predict' | 'timeout_s';

interface Settings {
  mode: 'auto' | 'manual';
  model: string;
  num_ctx: number;
  top_k: number;
  temperature: number;
  num_predict: number;
  timeout_s: number;
}

interface View {
  settings: Settings;
  hardware: { cpu_cores: number; ram_gb: number; gpu: string | null; vram_gb: number } | null;
  tier: string | null;
  effective: Partial<Settings> | null;
  recommended: (Omit<Settings, 'mode'> & { reason: string }) | null;
  device_changed: boolean;
  models: string[];
  limits: Record<NumberKey, [number, number, number]>;
}

const FIELDS: { key: NumberKey; label: string; hint: string; step: number }[] = [
  { key: 'top_k', label: 'Số đoạn tài liệu đưa cho AI đọc', hint: 'Nhiều hơn thì đủ ý hơn nhưng chậm hơn. Trên 8 đoạn nên để ngữ cảnh từ 8192.', step: 1 },
  { key: 'num_ctx', label: 'Ngữ cảnh (token)', hint: 'Lượng chữ model đọc được một lần. Cao hơn thì tốn RAM/VRAM hơn.', step: 1024 },
  { key: 'num_predict', label: 'Độ dài trả lời tối đa (token)', hint: 'Dài hơn thì chờ lâu hơn.', step: 100 },
  { key: 'temperature', label: 'Độ tự do (0 đến 1)', hint: '0 là bám sát tài liệu, ít đoán. Nên giữ 0.', step: 0.1 },
  { key: 'timeout_s', label: 'Thời gian chờ model (giây)', hint: 'Quá thời gian này thì trả lời bằng trích nguyên văn.', step: 10 },
];

const inputClass = 'w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-sm font-mono tabular-nums';

export const AiSettingsModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const [view, setView] = useState<View | null>(null);
  const [form, setForm] = useState<Settings | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setView(null);
    setForm(null);
    setError('');
    http<View>('/api/ai/settings')
      .then((data) => { setView(data); setForm(data.settings); })
      .catch((err: Error) => setError(err.message || 'Không tải được cài đặt AI'));
  }, [open]);

  const save = async () => {
    if (!form) return;
    setSaving(true);
    try {
      // Phải báo là JSON, nếu không máy chủ không đọc được nội dung
      const data = await http<View>('/api/ai/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      setView(data);
      setForm(data.settings);
      toast.success('Đã lưu. Áp dụng từ câu hỏi kế tiếp.', { title: 'CÀI ĐẶT AI' });
    } catch (err: any) {
      toast.error(err.message || 'Không lưu được cài đặt AI', { title: 'CÀI ĐẶT AI' });
    } finally {
      setSaving(false);
    }
  };

  const hardware = view?.hardware;
  const best = view?.recommended;
  const useRecommended = () => {
    if (!form || !best) return;
    const { reason: _reason, ...values } = best;
    setForm({ ...form, ...values, mode: 'manual' });
  };
  const manual = form?.mode === 'manual';

  return (
    <Modal title="Cài đặt Trợ lý AI" open={open} onCancel={onClose} onOk={save} okText="Lưu" cancelText="Đóng"
      confirmLoading={saving} okButtonProps={{ disabled: !form }} width={520} destroyOnClose>
      {error && <p className="text-rose-600 text-sm">{error}</p>}
      {!error && !form && <p className="text-sm text-slate-500">Đang đọc cấu hình máy…</p>}
      {view && form && (
        <div className="space-y-4 text-sm">
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-3 space-y-1">
            {hardware ? (
              <>
                <div>Máy chạy AI: <b className="font-mono tabular-nums">{hardware.cpu_cores}</b> luồng CPU, <b className="font-mono tabular-nums">{hardware.ram_gb}</b> GB RAM</div>
                <div>GPU: {hardware.gpu ? `${hardware.gpu} (${hardware.vram_gb} GB)` : 'không có GPU NVIDIA'}</div>
                <div>Mức tự chọn: <b>{view.tier}</b></div>
              </>
            ) : (
              <div>Chưa dò được cấu hình: chat AI (cổng 8001) đang tắt hoặc chưa khởi động lại.</div>
            )}
          </div>

          {view.device_changed && (
            <p className="rounded-lg border border-amber-500/50 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 p-3">
              Đã đổi thiết bị nên cài đặt tự chỉnh cũ không còn áp dụng, hệ thống đang dùng chế độ tự động. Hãy xem lại rồi bấm Lưu.
            </p>
          )}

          {best && (
            <div className="rounded-lg border border-emerald-700/30 p-3 space-y-2">
              <div className="font-medium">Đề xuất cho máy này</div>
              <div>
                {best.model || 'Model theo .env'}, <span className="font-mono tabular-nums">{best.top_k}</span> đoạn, ngữ cảnh{' '}
                <span className="font-mono tabular-nums">{best.num_ctx}</span>, trả lời tối đa{' '}
                <span className="font-mono tabular-nums">{best.num_predict}</span> token, chờ{' '}
                <span className="font-mono tabular-nums">{best.timeout_s}</span> giây.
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
                <input type="radio" name="ai-mode" checked={form.mode === value} onChange={() => setForm({ ...form, mode: value })} />
                <span>{label}</span>
              </label>
            ))}
          </div>

          {!manual && (
            <p className="text-slate-500">
              {view.effective ? 'Tự động dùng đúng các số đề xuất ở trên, và đổi theo khi chuyển máy.'
                : 'Chưa dò được máy nên đang giữ thông số trong tệp .env.'}
            </p>
          )}

          {manual && (
            <>
              <label className="block space-y-1">
                <span className="font-medium">Model</span>
                <select className={inputClass} value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })}>
                  <option value="">Theo tệp .env</option>
                  {view.models.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
                <span className="block text-xs text-slate-500">Chỉ hiện model đã cài. Cài thêm bằng lệnh ollama pull.</span>
              </label>
              {FIELDS.map((f) => (
                <label key={f.key} className="block space-y-1">
                  <span className="font-medium">{f.label}</span>
                  <input type="number" className={inputClass} step={f.step} min={view.limits[f.key][0]} max={view.limits[f.key][1]}
                    value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value === '' ? ('' as any) : Number(e.target.value) })} />
                  <span className="block text-xs text-slate-500">{f.hint}</span>
                </label>
              ))}
            </>
          )}

          <p className="text-xs text-slate-500">
            Số câu xử lý cùng lúc đặt bằng OLLAMA_NUM_PARALLEL trong tệp .env và phải khởi động lại Ollama.
          </p>
        </div>
      )}
    </Modal>
  );
};
