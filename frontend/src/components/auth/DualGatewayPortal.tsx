/* <!-- Dual-Gateway Sliding Login Portal · Trường Quân Sự Quân Khu 7 --> */
import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ShieldCheck,
  GraduationCap,
  ArrowRight,
  ArrowLeft,
  ShieldAlert,
  Activity,
  BarChart3,
  Fingerprint,
  BookOpen,
  FileCheck2,
  Lock,
} from 'lucide-react';
import { User } from '../../types/user';
import { LoginForm } from './LoginForm';
import { TrainingLoginForm } from './TrainingLoginForm';
import { SegmentedTabs } from '../common/SegmentedTabs';
import { useDeviceMode } from '../../contexts/DeviceModeContext';
import './DualGatewayPortal.css';

export interface DualGatewayPortalProps {
  activePortal: 'datahub' | 'training';
  onPortalChange: (portal: 'datahub' | 'training') => void;
  onLoginSuccess: (user: User) => void;
  onToast: (message: string, type: 'success' | 'error' | 'info') => void;
  onOpenTrainingSupport: () => void;
}

/** Họa tiết la bàn quân sự SVG tĩnh nét mảnh đặt cố định ở hậu cảnh mỗi mặt tấm trượt */
const TacticalCompassOrnament: React.FC<{ tone: 'gold' | 'emerald' }> = ({ tone }) => {
  const stroke = tone === 'gold' ? 'rgba(212, 175, 55, 0.16)' : 'rgba(52, 211, 153, 0.16)';
  const strokeSoft = tone === 'gold' ? 'rgba(212, 175, 55, 0.09)' : 'rgba(52, 211, 153, 0.09)';
  return (
    <svg viewBox="0 0 320 320" fill="none" aria-hidden="true" className="dgp-emblem-bg">
      <circle cx="160" cy="160" r="146" stroke={strokeSoft} strokeWidth="1" />
      <circle cx="160" cy="160" r="118" stroke={stroke} strokeWidth="1" strokeDasharray="4 6" />
      <circle cx="160" cy="160" r="84" stroke={strokeSoft} strokeWidth="1" />
      <circle cx="160" cy="160" r="46" stroke={stroke} strokeWidth="1" />
      <path d="M160 12V308M12 160H308" stroke={strokeSoft} strokeWidth="1" />
      <path d="M55 55L265 265M265 55L55 265" stroke={strokeSoft} strokeWidth="0.75" />
      <polygon
        points="160,96 172,148 224,160 172,172 160,224 148,172 96,160 148,148"
        stroke={stroke}
        strokeWidth="1"
        fill="none"
      />
    </svg>
  );
};

export const DualGatewayPortal: React.FC<DualGatewayPortalProps> = ({
  activePortal,
  onPortalChange,
  onLoginSuccess,
  onToast,
  onOpenTrainingSupport,
}) => {
  const { deviceMode, orientation } = useDeviceMode();
  const isIPadPortrait = deviceMode === 'ipad' && orientation === 'portrait';
  const [isNarrowViewport, setIsNarrowViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 1023px)').matches : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const mq = window.matchMedia('(max-width: 1023px)');
    const onChange = (e: MediaQueryListEvent) => setIsNarrowViewport(e.matches);
    setIsNarrowViewport(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Chỉ mount duy nhất 1 nhánh bố cục tương ứng để tránh trùng DOM ID / label htmlFor của form đăng nhập
  const showSingleCard = isIPadPortrait || isNarrowViewport;

  const switchPortal = (
    e: React.MouseEvent<HTMLButtonElement>,
    target: 'datahub' | 'training'
  ) => {
    // Gỡ focus khỏi nút vừa bấm trước khi tấm trượt dịch chuyển để trình duyệt không tự cuộn khung overflow
    e.currentTarget.blur();
    onPortalChange(target);
  };

  return (
    <div className="w-full flex flex-col items-center justify-center">
      {/* ══════════════════════════════════════════════════════════════════
          1 & 2. SINGLE CARD VIEW (IPAD PORTRAIT & < 1024px)
          ══════════════════════════════════════════════════════════════════ */}
      {showSingleCard && (
        <>
          <div className={`w-full ${isIPadPortrait ? 'max-w-[460px]' : 'max-w-sm'} mb-3.5`}>
            <SegmentedTabs
              ariaLabel="Chọn cổng đăng nhập"
              size="md"
              surface="card"
              fullWidth
              value={activePortal}
              onChange={onPortalChange}
              items={[
                {
                  value: 'datahub',
                  label: 'Dữ Liệu Số',
                  icon: <ShieldCheck className="w-3.5 h-3.5" />,
                  activeTone: 'emerald',
                },
                {
                  value: 'training',
                  label: 'Quản Lý Đào Tạo',
                  icon: <GraduationCap className="w-3.5 h-3.5" />,
                  activeTone: 'navy',
                },
              ]}
            />
          </div>

          <div className={`relative w-full ${isIPadPortrait ? 'max-w-[460px] p-6' : 'max-w-sm p-5'} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl overflow-hidden`}>
            <div
              className={`absolute top-0 left-0 right-0 h-1 ${
                activePortal === 'training'
                  ? 'bg-gradient-to-r from-[#1e3a8a] via-[#d4af37] to-[#2563eb]'
                  : 'bg-gradient-to-r from-[#14532d] via-[#10b981] to-[#d4af37]'
              }`}
            />
            <AnimatePresence mode="wait">
              {activePortal === 'datahub' ? (
                <motion.div
                  key="mobile-datahub"
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 20 }}
                  transition={{ duration: 0.25 }}
                >
                  <div className="text-center mb-4">
                    <img
                      src="/Logo_QSQK7.png"
                      alt="Logo Trường Quân Sự Quân Khu 7"
                      className="h-14 w-auto object-contain mx-auto drop-shadow-md mb-2"
                    />
                    <h1 className="text-lg font-black text-slate-900 dark:text-white tracking-tight">
                      Trung Tâm Dữ Liệu Số
                    </h1>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Hệ Thống Quản Lý Dữ Liệu Tập Trung
                    </p>
                  </div>
                  <LoginForm onSuccess={onLoginSuccess} onToast={onToast} compact={true} />
                </motion.div>
              ) : (
                <motion.div
                  key="mobile-training"
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                  transition={{ duration: 0.25 }}
                >
                  <TrainingLoginForm
                    onSuccess={onLoginSuccess}
                    onToast={onToast}
                    onForgotPassword={onOpenTrainingSupport}
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </>
      )}

      {/* ══════════════════════════════════════════════════════════════════
          3. DESKTOP & IPAD LANDSCAPE: THE DOUBLE-SLIDER CONTAINER (>= 1024px)
          ══════════════════════════════════════════════════════════════════ */}
      {!showSingleCard && (
      <div className="relative w-full max-w-[980px] h-[624px] rounded-[28px] overflow-hidden shadow-[0_24px_80px_rgba(0,0,0,0.2)] border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900">
        {/* ── FORM BÊN TRÁI: TRUNG TÂM DỮ LIỆU SỐ ── */}
        <div
          className={`absolute top-0 left-0 w-1/2 h-full p-6 sm:p-7 flex flex-col justify-center overflow-y-auto no-scrollbar bg-white dark:bg-slate-900 transition-all duration-500 ease-[cubic-bezier(0.25,1,0.5,1)] ${
            activePortal === 'datahub'
              ? 'translate-x-0 opacity-100 pointer-events-auto visible z-10 blur-0'
              : '-translate-x-8 opacity-0 pointer-events-none invisible z-0 blur-[1px]'
          }`}
        >
          {/* Header Form Trái */}
          <div className="text-center mb-3.5">
            <div className="inline-flex items-center justify-center mb-1.5">
              <img
                src="/Logo_QSQK7.png"
                alt="Logo Trường Quân Sự Quân Khu 7"
                style={{ aspectRatio: '1074 / 1465' }}
                className="h-12 sm:h-14 w-auto object-contain drop-shadow-md"
              />
            </div>
            <h1 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white tracking-tight leading-tight">
              Trung Tâm Dữ Liệu Số
            </h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium mt-0.5">
              Hệ Thống Quản Lý Dữ Liệu Tập Trung
            </p>
          </div>

          <LoginForm onSuccess={onLoginSuccess} onToast={onToast} compact={true} />
        </div>

        {/* ── FORM BÊN PHẢI: HỆ THỐNG QUẢN LÝ ĐÀO TẠO ── */}
        <div
          className={`absolute top-0 left-1/2 w-1/2 h-full p-6 sm:p-7 flex flex-col justify-center overflow-y-auto no-scrollbar bg-white dark:bg-slate-900 transition-all duration-500 ease-[cubic-bezier(0.25,1,0.5,1)] ${
            activePortal === 'training'
              ? 'translate-x-0 opacity-100 pointer-events-auto visible z-10 blur-0'
              : 'translate-x-8 opacity-0 pointer-events-none invisible z-0 blur-[1px]'
          }`}
        >
          <TrainingLoginForm
            onSuccess={onLoginSuccess}
            onToast={onToast}
            onForgotPassword={onOpenTrainingSupport}
          />
        </div>

        {/* ══════════════════════════════════════════════════════════════════
            4. TẤM TRƯỢT ĐIỀU HÀNH HAI CỔNG (SOVEREIGN MILITARY CRAFT)
            ══════════════════════════════════════════════════════════════════ */}
        <div
          className={`dgp-overlay absolute top-0 left-1/2 w-1/2 h-full z-30 transition-transform duration-500 ease-[cubic-bezier(0.25,1,0.5,1)] ${
            activePortal === 'training' ? '-translate-x-full' : 'translate-x-0'
          }`}
        >
          {/* Khung trượt parallax 200% gồm 2 mặt độc lập sắc nét */}
          <div
            className={`relative -left-full w-[200%] h-full transition-transform duration-500 ease-[cubic-bezier(0.25,1,0.5,1)] ${
              activePortal === 'training' ? 'translate-x-1/2' : 'translate-x-0'
            }`}
          >
            {/* ══════════════════════════════════════════════════════════
                MẶT PHẢI: MỜI CHUYỂN SANG HỆ THỐNG QUẢN LÝ ĐÀO TẠO
                (Hiển thị khi đang ở Trung Tâm Dữ Liệu Số)
                ══════════════════════════════════════════════════════════ */}
            <div
              className={`dgp-face dgp-face--training ${activePortal === 'training' ? 'is-inactive' : ''}`}
              aria-hidden={activePortal === 'training'}
            >
              <div className="dgp-top-beam" aria-hidden="true" />
              <div className="dgp-grid-layer" aria-hidden="true" />
              <TacticalCompassOrnament tone="gold" />

              {/* Tầng 1: Dải định danh cổng */}
              <div className="dgp-top-strip">
                <span className="dgp-portal-tag">
                  <span className="dgp-status-dot" />
                  <span>Cổng 02 • Giám sát đào tạo</span>
                </span>
              </div>

              {/* Tầng 2: Huy hiệu trung tâm & Tiêu đề */}
              <div className="dgp-hero">
                <div className="dgp-crest-wrap">
                  <span className="dgp-crest-ring" aria-hidden="true" />
                  <div className="dgp-crest-core">
                    <GraduationCap className="w-7 h-7 text-[#f5d07a] stroke-[2.1]" />
                  </div>
                </div>
                <h2 className="dgp-title">Hệ Thống Quản Lý Đào Tạo</h2>
                <div className="dgp-accent-rule" aria-hidden="true" />
                <p className="dgp-lead">
                  Cổng điều hành, giám sát huấn luyện toàn Trường — dành riêng cho Chỉ huy, Quản trị và Nhân viên IT.
                </p>
              </div>

              {/* Tầng 3: 3 thẻ năng lực cốt lõi */}
              <div className="dgp-features">
                <div className="dgp-feature-card">
                  <div className="dgp-feature-icon dgp-feature-icon--gold">
                    <ShieldAlert className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="dgp-feature-title">Phân quyền truy cập chuyên biệt</div>
                    <div className="dgp-feature-desc">Chỉ dành cho Quản trị viên, Chỉ huy và Nhân viên IT</div>
                  </div>
                </div>

                <div className="dgp-feature-card">
                  <div className="dgp-feature-icon dgp-feature-icon--blue">
                    <Activity className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="dgp-feature-title">Giám sát giảng đường trực tuyến</div>
                    <div className="dgp-feature-desc">Theo dõi phiên giảng dạy, lớp học theo thời gian thực</div>
                  </div>
                </div>

                <div className="dgp-feature-card">
                  <div className="dgp-feature-icon dgp-feature-icon--emerald">
                    <BarChart3 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="dgp-feature-title">Tổng quan chỉ số điều hành</div>
                    <div className="dgp-feature-desc">Thống kê bài giảng, kho thư viện và quy trình duyệt</div>
                  </div>
                </div>
              </div>

              {/* Tầng 4: Nút chuyển cổng cao cấp & Dải chân (ghim cố định đáy) */}
              <div className="dgp-bottom">
                <button
                  type="button"
                  tabIndex={activePortal === 'training' ? -1 : 0}
                  onClick={(e) => switchPortal(e, 'training')}
                  className="dgp-cta dgp-cta--training"
                >
                  <span className="w-7 shrink-0" aria-hidden="true" />
                  <span className="flex-1 text-center">Chuyển sang Quản Lý Đào Tạo</span>
                  <span className="dgp-cta-arrow" aria-hidden="true">
                    <ArrowRight className="w-4 h-4 stroke-[2.5]" />
                  </span>
                </button>

                <div className="dgp-foot-strip dgp-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className="w-3 h-3 text-[#f5d07a]" />
                    <span>Mạng nội bộ bảo mật</span>
                  </span>
                  <span>Phiên độc lập theo từng cổng</span>
                </div>
              </div>
            </div>

            {/* ══════════════════════════════════════════════════════════
                MẶT TRÁI: MỜI QUAY LẠI TRUNG TÂM DỮ LIỆU SỐ
                (Hiển thị khi đang ở Hệ Thống Quản Lý Đào Tạo)
                ══════════════════════════════════════════════════════════ */}
            <div
              className={`dgp-face dgp-face--datahub ${activePortal === 'datahub' ? 'is-inactive' : ''}`}
              aria-hidden={activePortal === 'datahub'}
            >
              <div className="dgp-top-beam" aria-hidden="true" />
              <div className="dgp-grid-layer" aria-hidden="true" />
              <TacticalCompassOrnament tone="emerald" />

              {/* Tầng 1: Dải định danh cổng */}
              <div className="dgp-top-strip">
                <span className="dgp-portal-tag">
                  <span className="dgp-status-dot" />
                  <span>Cổng 01 • Dữ liệu tập trung</span>
                </span>
              </div>

              {/* Tầng 2: Huy hiệu trung tâm & Tiêu đề */}
              <div className="dgp-hero">
                <div className="dgp-crest-wrap">
                  <span className="dgp-crest-ring" aria-hidden="true" />
                  <div className="dgp-crest-core">
                    <ShieldCheck className="w-7 h-7 text-[#6ee7b7] stroke-[2.1]" />
                  </div>
                </div>
                <h2 className="dgp-title">Trung Tâm Dữ Liệu Số</h2>
                <div className="dgp-accent-rule" aria-hidden="true" />
                <p className="dgp-lead">
                  Cổng làm việc cho toàn bộ cán bộ, giảng viên khai thác văn bản số, bài giảng số và thư viện số.
                </p>
              </div>

              {/* Tầng 3: 3 thẻ năng lực cốt lõi */}
              <div className="dgp-features">
                <div className="dgp-feature-card">
                  <div className="dgp-feature-icon dgp-feature-icon--emerald">
                    <Fingerprint className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="dgp-feature-title">Bảo mật 5 cấp & Sinh trắc 2FA</div>
                    <div className="dgp-feature-desc">Xác thực vân tay ZKTeco ZK9500, kiểm soát 3 tầng</div>
                  </div>
                </div>

                <div className="dgp-feature-card">
                  <div className="dgp-feature-icon dgp-feature-icon--gold">
                    <BookOpen className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="dgp-feature-title">Văn bản, Bài giảng & Thư viện 3D</div>
                    <div className="dgp-feature-desc">Tra cứu, soạn giảng và đọc sách trực tuyến</div>
                  </div>
                </div>

                <div className="dgp-feature-card">
                  <div className="dgp-feature-icon dgp-feature-icon--blue">
                    <FileCheck2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="dgp-feature-title">Ký duyệt phân cấp & Watermark động</div>
                    <div className="dgp-feature-desc">Đóng dấu bản quyền 45° và kiểm toán SOC 24/7</div>
                  </div>
                </div>
              </div>

              {/* Tầng 4: Nút chuyển cổng cao cấp & Dải chân (ghim cố định đáy) */}
              <div className="dgp-bottom">
                <button
                  type="button"
                  tabIndex={activePortal === 'datahub' ? -1 : 0}
                  onClick={(e) => switchPortal(e, 'datahub')}
                  className="dgp-cta dgp-cta--datahub"
                >
                  <span className="dgp-cta-arrow" aria-hidden="true">
                    <ArrowLeft className="w-4 h-4 stroke-[2.5]" />
                  </span>
                  <span className="flex-1 text-center">Quay lại Trung Tâm Dữ Liệu Số</span>
                  <span className="w-7 shrink-0" aria-hidden="true" />
                </button>

                <div className="dgp-foot-strip dgp-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className="w-3 h-3 text-[#6ee7b7]" />
                    <span>Bảo vệ dữ liệu 5 cấp mật</span>
                  </span>
                  <span>Giảng viên & Cán bộ sử dụng</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      )}
    </div>
  );
};
