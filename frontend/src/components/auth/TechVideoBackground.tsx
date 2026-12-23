import React, { useEffect, useState } from 'react';

/**
 * TechVideoBackground: Ảnh động GIF nền công nghệ số vòng lặp
 * - tech-matrix-bg-nhe.gif: 1600×900, một vòng lặp 10 giây, 46 MB. Đừng thay bằng GIF nặng hơn nhiều:
 *   bản 309 MB từng làm trang đăng nhập đứng hình.
 * - Tầng z-0: Phủ toàn màn hình, tự động thích ứng độ tương phản Light / Dark Mode
 * - Tích hợp gradient overlay làm nổi bật khung đăng nhập trung tâm
 * - playing=false: GIF không có lệnh dừng nên mờ dần về ảnh tĩnh khung đầu (tech-matrix-bg-poster.webp) rồi gỡ GIF.
 *   Không giữ được khung đang hiện: chép GIF ra canvas thì Chrome luôn trả về khung đầu.
 *   Thay GIF khác thì phải tạo lại ảnh tĩnh.
 * - Có cơ chế dự phòng (Fallback) nếu trình duyệt không tải được ảnh
 */
export const TechVideoBackground: React.FC<{ playing?: boolean }> = ({ playing = true }) => {
  const [loadError, setLoadError] = useState(false);
  const [showGif, setShowGif] = useState(playing);

  // Dừng: GIF mờ dần về ảnh tĩnh rồi mới gỡ
  useEffect(() => {
    if (playing) {
      setShowGif(true);
      return;
    }
    const timer = setTimeout(() => setShowGif(false), 400);
    return () => clearTimeout(timer);
  }, [playing]);

  return (
    <div className="fixed inset-0 w-full h-full object-cover pointer-events-none z-0 overflow-hidden bg-slate-100 dark:bg-[#090e17] transition-colors duration-500">
      {/* 1. LỚP ẢNH ĐỘNG GIF CÔNG NGHỆ CHẠY VÒNG LẶP */}
      {!loadError ? (
        /* Ảnh tĩnh nằm dưới, GIF phủ lên trên khi đang chạy */
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none z-0 opacity-40 dark:opacity-65 [filter:brightness(1.1)_contrast(1.05)_saturate(1.2)] dark:[filter:brightness(0.85)_contrast(1.2)] transition-opacity duration-500"
        >
          <img
            src="/videos/tech-matrix-bg-poster.webp"
            alt=""
            draggable={false}
            className="absolute inset-0 w-full h-full object-cover"
          />
          {showGif && (
            <img
              src="/videos/tech-matrix-bg-nhe.gif"
              alt=""
              decoding="async"
              draggable={false}
              onError={() => setLoadError(true)}
              className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 motion-reduce:transition-none ${
                playing ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}
        </div>
      ) : (
        /* Dự phòng (Fallback) nếu không tải được ảnh: hiển thị nền gradient công nghệ số */
        <div className="absolute inset-0 bg-gradient-to-br from-slate-900 via-[#090e17] to-emerald-950 opacity-90" />
      )}

      {/* 2. LỚP PHỦ GRADIENT TỐI NHẸ NỔI BẬT KHUNG ĐĂNG NHẬP Ở GIỮA */}
      <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-transparent to-black/50 pointer-events-none z-[1]" />

      {/* 3. LƯỚI TỌA ĐỘ QUÂN SỰ PHÒNG TRỰC BAN AN NINH (DARK MODE) */}
      <div className="absolute inset-0 hidden dark:block bg-[linear-gradient(to_right,#1e293b12_1px,transparent_1px),linear-gradient(to_bottom,#1e293b12_1px,transparent_1px)] bg-[size:32px_32px] pointer-events-none z-[2]" />
    </div>
  );
};
