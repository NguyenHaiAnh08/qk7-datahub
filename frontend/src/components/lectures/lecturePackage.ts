/**
 * Gói HTML5/SCORM chạy ở cổng riêng (backend/src/lecture-sandbox.js) để mã trong gói không đọc được
 * dữ liệu của hệ thống. Khung chỉ nhận một vé mở đúng gói đó; mọi trao đổi đi qua postMessage.
 */
import { useEffect, useRef, useState } from 'react';
import { getAuthHeaders } from '../../services/http';

/** Quyền của khung bài giảng. allow-same-origin ở đây là "cùng nguồn với cổng bài giảng", không phải hệ thống. */
export const PACKAGE_SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-forms allow-modals allow-downloads';

export interface PackageSource {
  url: string;
  origin: string;
  /** Tệp HTML đang được mở */
  file: string;
}

export function usePackageSource(
  lectureId: string | undefined,
  enabled: boolean,
  selectedFile: string,
  reloadKey: number,
) {
  const [source, setSource] = useState<PackageSource | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setSource(null);
    setError('');
    if (!enabled || !lectureId) return;
    const ctrl = new AbortController();

    (async () => {
      try {
        const query = selectedFile ? `?file=${encodeURIComponent(selectedFile)}` : '';
        const res = await fetch(`/api/lectures/${encodeURIComponent(lectureId)}/content-ticket${query}`, {
          headers: { ...getAuthHeaders() },
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error((await res.text()) || `Không mở được bài giảng (mã ${res.status})`);
        const data = await res.json();
        const origin = `${data.scheme === 'http' ? 'http' : 'https'}://${window.location.hostname}:${data.port}`;
        setSource({ url: `${origin}${data.path}`, origin, file: data.file });
      } catch (err: any) {
        if (!ctrl.signal.aborted) setError(err?.message || 'Không mở được bài giảng');
      }
    })();

    return () => ctrl.abort();
  }, [lectureId, enabled, selectedFile, reloadKey]);

  return { source, error };
}

export interface PackageHandlers {
  /** Gói tự chuyển sang tệp khác hoặc người dùng chọn trong menu của gói */
  onFile?: (fileName: string) => void;
  onSlide?: (slide: number, total: number) => void;
  onScorm?: (key: string, value: string) => void;
}

const baseName = (file: unknown) => String(file || '').replace(/\\/g, '/').split('/').pop() || '';
const count = (n: unknown) => {
  const v = Math.floor(Number(n));
  return v > 0 && v <= 10000 ? v : 0;
};

/** Nghe tin từ gói. Nội dung gói là mã không tin cậy: chỉ nhận đúng nguồn, đúng loại, giá trị trong giới hạn. */
export function usePackageMessages(origin: string | undefined, handlers: PackageHandlers) {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    if (!origin) return;
    const onMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (event.origin !== origin || !msg || typeof msg !== 'object') return;
      if (msg.type === 'qk7:state') {
        const file = baseName(msg.file);
        if (file) ref.current.onFile?.(file);
        if (count(msg.slide)) ref.current.onSlide?.(count(msg.slide), count(msg.total));
      } else if (msg.type === 'AP_CHANGE_MODE') {
        const file = baseName(String(msg.file || '').split('?')[0]);
        if (file) ref.current.onFile?.(file);
      } else if (msg.type === 'qk7:scorm' && typeof msg.key === 'string' && typeof msg.value === 'string') {
        ref.current.onScorm?.(msg.key, msg.value.slice(0, 4000));
      } else if (msg.type === 'slideChange' || msg.type === 'progress') {
        if (count(msg.slideIndex)) ref.current.onSlide?.(count(msg.slideIndex), count(msg.slideTotal));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [origin]);
}
