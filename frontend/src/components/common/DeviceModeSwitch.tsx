import React from 'react';
import { Popover } from 'antd';
import { Monitor, Tablet, RefreshCw, Cpu } from 'lucide-react';
import { useDeviceMode } from '../../contexts/DeviceModeContext';
import { useTheme } from '../../hooks/useTheme';

export interface DeviceModeSwitchProps {
  compact?: boolean;
  className?: string;
}

export const DeviceModeSwitch: React.FC<DeviceModeSwitchProps> = ({
  compact = false,
  className = '',
}) => {
  const {
    deviceMode,
    orientation,
    aspectRatio,
    browserName,
    isAutoDetected,
    screenWidth,
    screenHeight,
    setManualDeviceMode,
    resetToAutoDetect,
  } = useDeviceMode();

  const { isDark } = useTheme();

  const isPC = deviceMode === 'pc';
  const isIPad = deviceMode === 'ipad';

  // Popover nội dung chi tiết thông số nhận diện chuẩn nét, thích ứng mượt mà cả Light Mode & Dark Mode
  const popoverContent = (
    <div className={`w-[290px] text-xs space-y-2 select-none ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
      <div
        className={`flex items-center justify-between border-b pb-1.5 font-bold ${
          isDark ? 'border-slate-700/80 text-white' : 'border-slate-200 text-slate-900'
        }`}
      >
        <span className={`flex items-center gap-1.5 text-xs ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
          <Cpu className={`w-3.5 h-3.5 ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`} />
          Nhận diện Thiết bị & Tỉ lệ
        </span>
        <span
          className={`text-[10px] px-2 py-0.5 rounded font-bold whitespace-nowrap ${
            isAutoDetected
              ? isDark
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'bg-emerald-50 text-emerald-700 border border-emerald-300'
              : isDark
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                : 'bg-amber-50 text-amber-700 border border-amber-300'
          }`}
        >
          {isAutoDetected ? 'Auto (Tự động)' : 'Thủ công (Gạt tay)'}
        </span>
      </div>

      <div className={`text-xs space-y-1.5 pt-0.5 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
        <div className="flex items-center justify-between gap-3 whitespace-nowrap text-xs">
          <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>Chế độ đang chạy:</span>
          <strong className={`font-semibold ${isDark ? 'text-white' : 'text-emerald-800'}`}>
            {isPC ? '💻 Máy tính (16:9)' : '📱 iPad Air M4 (4:3 / 10:7)'}
          </strong>
        </div>
        <div className="flex items-center justify-between gap-3 whitespace-nowrap text-xs">
          <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>Trình duyệt:</span>
          <span className={`font-semibold ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>{browserName}</span>
        </div>
        <div className="flex items-center justify-between gap-3 whitespace-nowrap text-xs">
          <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>Kích thước thực:</span>
          <span className={`font-mono font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>
            {screenWidth} × {screenHeight} ({orientation === 'landscape' ? 'Ngang' : 'Dọc'})
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 whitespace-nowrap text-xs">
          <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>Tỉ lệ W/H:</span>
          <span className={`font-mono font-bold ${isDark ? 'text-amber-300' : 'text-amber-600'}`}>{aspectRatio}</span>
        </div>
      </div>

      {!isAutoDetected && (
        <div className={`pt-2 border-t mt-1 ${isDark ? 'border-slate-700/80' : 'border-slate-200'}`}>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              resetToAutoDetect();
            }}
            className="w-full min-h-[40px] qk7-ipad-touch-row flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold shadow-xs transition cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 text-emerald-200" />
            <span>Bật lại Tự động nhận diện</span>
          </button>
        </div>
      )}
    </div>
  );

  return (
    <Popover
      content={popoverContent}
      placement="bottom"
      trigger={['hover', 'click']}
      arrow={{ pointAtCenter: true }}
      styles={{
        root: { width: 'auto', maxWidth: 'none' },
        container: {
          padding: '12px 14px',
          borderRadius: '16px',
          backgroundColor: isDark ? '#0f172a' : '#ffffff',
          border: isDark ? '1px solid rgba(16, 185, 129, 0.4)' : '1px solid rgba(22, 101, 52, 0.25)',
          boxShadow: isDark
            ? '0 20px 25px -5px rgba(0, 0, 0, 0.6), 0 8px 10px -6px rgba(0, 0, 0, 0.5)'
            : '0 20px 25px -5px rgba(22, 101, 52, 0.12), 0 8px 10px -6px rgba(0, 0, 0, 0.05)',
          width: '320px',
          maxWidth: '340px',
        },
      }}
    >
      <div
        className={`inline-flex items-center rounded-xl transition-all select-none ${
          compact
            ? isIPad
              ? 'h-11 px-1 gap-0.5'
              : 'h-9 px-1 gap-0.5'
            : 'p-0.5 sm:p-1'
        } ${
          isDark
            ? 'bg-slate-900 border border-slate-800 shadow-xs'
            : 'bg-slate-100 border border-slate-200/80 shadow-xs'
        } ${className}`}
      >
        {/* Nút 1: Máy tính */}
        <button
          type="button"
          onClick={() => setManualDeviceMode('pc')}
          className={`flex items-center rounded-lg text-xs font-semibold transition-all duration-200 active:scale-95 cursor-pointer ${
            compact
              ? isIPad
                ? 'justify-center h-9 w-9 px-0'
                : 'justify-center h-7 w-8 px-0'
              : 'gap-1.5 px-2 sm:px-2.5 py-1'
          } ${
            isPC
              ? isDark
                ? 'bg-emerald-600/25 text-emerald-300 shadow-xs border border-emerald-500/40'
                : 'bg-[#166534] text-white shadow-xs border border-emerald-700'
              : isDark
                ? 'text-slate-400 hover:text-slate-200'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
          }`}
          aria-label="Chế độ Máy tính"
        >
          <Monitor className={`w-4 h-4 flex-shrink-0 transition-transform duration-200 ${isPC ? 'scale-110' : ''}`} />
          {!compact && <span>Máy tính</span>}
        </button>

        {/* Nút 2: iPad Air */}
        <button
          type="button"
          onClick={() => setManualDeviceMode('ipad')}
          className={`flex items-center rounded-lg text-xs font-semibold transition-all duration-200 active:scale-95 cursor-pointer ${
            compact
              ? isIPad
                ? 'justify-center h-9 w-9 px-0'
                : 'justify-center h-7 w-8 px-0'
              : 'gap-1.5 px-2 sm:px-2.5 py-1'
          } ${
            isIPad
              ? isDark
                ? 'bg-emerald-600/25 text-emerald-300 shadow-xs border border-emerald-500/40'
                : 'bg-[#166534] text-white shadow-xs border border-emerald-700'
              : isDark
                ? 'text-slate-400 hover:text-slate-200'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
          }`}
          aria-label="Chế độ iPad Air M4"
        >
          <Tablet className={`w-4 h-4 flex-shrink-0 transition-transform duration-200 ${isIPad ? 'scale-110' : ''}`} />
          {!compact && <span>iPad Air</span>}
        </button>

        {/* Huy hiệu trạng thái Auto / Tay */}
        <div
          className={`${compact ? 'ml-0.5 pl-1' : 'ml-1 pl-1'} border-l flex items-center ${
            isDark ? 'border-slate-800' : 'border-slate-300'
          }`}
        >
          {isAutoDetected ? (
            <span
              className={`inline-flex items-center gap-1 ${isIPad && compact ? 'h-8 px-1.5' : 'h-6 px-1.5'} rounded-md text-[10px] leading-none font-bold ${
                isDark
                  ? 'text-emerald-400 bg-emerald-950/40 border border-emerald-500/30'
                  : 'text-emerald-700 bg-white border border-emerald-300 shadow-2xs'
              }`}
              title="Đang tự động nhận diện theo tỉ lệ khung hình & User-Agent"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              <span className={compact ? 'hidden lg:inline' : ''}>Auto</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={resetToAutoDetect}
              className={`inline-flex items-center justify-center gap-1 ${isIPad && compact ? 'h-9 min-w-[36px] px-2' : 'h-6 px-1.5'} rounded-md text-[10px] leading-none font-bold transition cursor-pointer active:scale-95 ${
                isDark
                  ? 'text-amber-300 bg-amber-950/40 border border-amber-500/30 hover:bg-amber-900/50'
                  : 'text-amber-700 bg-white border border-amber-300 hover:bg-amber-50 shadow-2xs'
              }`}
              title="Đang gạt tay thủ công. Bấm để trở về chế độ Tự động"
              aria-label="Chuyển về tự động nhận diện thiết bị"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
              <span className={compact ? 'hidden lg:inline' : ''}>Tay</span>
            </button>
          )}
        </div>
      </div>
    </Popover>
  );
};

export default DeviceModeSwitch;
