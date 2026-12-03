import React, { useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { getAuthHeaders } from '../../services/http';

export interface LibraryCoverProps {
  /** null = tài liệu chưa có ảnh bìa */
  url?: string | null;
  /** true: ảnh cần đăng nhập mới xem được (thùng rác, bản chờ duyệt) → tải kèm phiên đăng nhập */
  authenticated?: boolean;
  alt: string;
  className?: string;
  /** Thông tin tùy chọn để dựng mẫu bìa cứng chuẩn QK7 khi tài liệu chưa có bìa đẹp hoặc bìa lỗi */
  title?: string;
  author?: string | null;
  categoryName?: string | null;
}

const EDITORIAL_PALETTES = [
  { bg: 'from-[#14432a] via-[#165534] to-[#0d2e1d]', accent: 'text-amber-300', border: 'border-amber-300/35' },
  { bg: 'from-[#1e293b] via-[#273549] to-[#0f172a]', accent: 'text-amber-300', border: 'border-amber-300/30' },
  { bg: 'from-[#5b2121] via-[#742828] to-[#3f1414]', accent: 'text-amber-200', border: 'border-amber-200/35' },
  { bg: 'from-[#173f3d] via-[#1c524f] to-[#0e2a29]', accent: 'text-amber-300', border: 'border-amber-300/30' },
  { bg: 'from-[#4a3519] via-[#614521] to-[#33230f]', accent: 'text-amber-200', border: 'border-amber-200/35' },
];

const pickPalette = (seed?: string | null) => {
  const s = (seed || 'QK7').trim();
  let hash = 0;
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  return EDITORIAL_PALETTES[hash % EDITORIAL_PALETTES.length];
};

/**
 * Ảnh bìa tài liệu thư viện.
 * - Khi không có ảnh bìa, tải lỗi, hoặc ảnh quá nhỏ (< 90px dễ vỡ hạt):
 *   tự động hiển thị mẫu bìa cứng Quân sự QK7 gọn gàng (nếu có truyền title) hoặc khung sách tối giản.
 */
export const LibraryCover: React.FC<LibraryCoverProps> = ({
  url,
  authenticated = false,
  alt,
  className = 'w-10 h-14',
  title,
  author,
  categoryName,
}) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    setBlobUrl(null);
    if (!url || !authenticated) return undefined;
    let cancelled = false;
    let created: string | null = null;
    fetch(url, { headers: getAuthHeaders() })
      .then((res) => (res.ok ? res.blob() : Promise.reject(new Error(String(res.status)))))
      .then((blob) => {
        if (cancelled) return;
        created = URL.createObjectURL(blob);
        setBlobUrl(created);
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [url, authenticated]);

  const src = authenticated ? blobUrl : url;
  const frame = `${className} shrink-0 rounded-md border border-slate-200 dark:border-white/10 overflow-hidden`;

  if (!src || failed) {
    if (title) {
      const palette = pickPalette(categoryName || title);
      return (
        <div
          role="img"
          aria-label={alt}
          className={`${frame} relative flex flex-col justify-between bg-gradient-to-br ${palette.bg} qk7-avatar-white !text-white p-3 select-none`}
        >
          {/* Khung viền chỉ vàng mảnh kiểu bìa giáo trình quân sự */}
          <div className={`pointer-events-none absolute inset-2 rounded-[3px] border ${palette.border}`} />
          <div className="relative z-10 flex items-center justify-between gap-1 pt-0.5 px-1">
            <span className={`text-[9px] font-bold tracking-wider uppercase truncate ${palette.accent}`}>
              {categoryName || 'QK7 · Thư viện số'}
            </span>
          </div>
          <div className="relative z-10 px-1 my-auto">
            <div className="w-6 h-0.5 bg-amber-400/80 mb-2 rounded-full" />
            <div className="text-xs sm:text-[13px] font-bold leading-snug line-clamp-4 text-white drop-shadow-sm">
              {title}
            </div>
          </div>
          <div className="relative z-10 px-1 pb-0.5 flex items-center justify-between gap-1 text-[10px] text-white/75">
            <span className="truncate">{author || 'Trường Quân sự QK7'}</span>
            <BookOpen className="w-3 h-3 shrink-0 opacity-75" />
          </div>
        </div>
      );
    }

    return (
      <span
        role="img"
        aria-label={`${alt} (chưa có ảnh bìa)`}
        className={`${frame} flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-400`}
      >
        <BookOpen className="w-1/2 h-1/2 max-w-6 max-h-6" />
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onLoad={(e) => {
        const img = e.currentTarget;
        if (img.naturalWidth > 0 && img.naturalHeight > 0 && (img.naturalWidth < 90 || img.naturalHeight < 90)) {
          setFailed(true);
        }
      }}
      onError={() => setFailed(true)}
      className={`${frame} object-cover bg-white`}
    />
  );
};

export default LibraryCover;
