import React from 'react';
import {
  BookOpen, Download, Eye, FileText, Heart, Highlighter, Lock, Maximize, Minus, Plus, RotateCw,
  Search, List, Unlock, X, ZoomIn,
} from 'lucide-react';
import type { GuestTourFigure as FigureName } from '../../types/guestTour';

/** Hình minh hoạ thu nhỏ cho những màn hình Đại biểu chưa mở ra được ngay trong lúc nghe hướng dẫn */

const Lines: React.FC<{ widths: number[]; mark?: number }> = ({ widths, mark }) => (
  <>
    {widths.map((w, i) => (
      <span key={i} className={`gf-line${mark === i ? ' gf-mark' : ''}`} style={{ width: `${w}%` }} />
    ))}
  </>
);

const Bar: React.FC<{ pct: number; color: string }> = ({ pct, color }) => (
  <span className="gf-track"><span className="gf-fill" style={{ width: `${pct}%`, background: color }} /></span>
);

const FIGURES: Record<FigureName, React.ReactNode> = {
  'ai-chat': (
    <div style={{ display: 'grid', gap: 8 }}>
      <div className="gf-bubble is-me">Quy định này có hiệu lực từ ngày nào?</div>
      <div className="gf-bubble">
        <div>Câu trả lời ngắn, lấy từ nội dung văn bản.</div>
        <div className="gf-row" style={{ marginTop: 6 }}>
          <span className="gf-chip is-gold"><FileText /> Nguồn: tên văn bản, trang</span>
        </div>
      </div>
    </div>
  ),

  clearance: (
    <div className="gf-levels">
      {['Công khai', 'Nội bộ', 'Mật', 'Tối mật', 'Tuyệt mật'].map((name, i) => (
        <div key={name} className={`gf-level ${i < 2 ? 'is-open' : 'is-shut'}`}>
          {i < 2 ? <Unlock /> : <Lock />}
          <div>Cấp {i + 1}</div>
          <div>{name}</div>
        </div>
      ))}
    </div>
  ),

  'kpi-card': (
    <div className="gf-anatomy">
      <span className="gf-row"><b style={{ fontSize: 22 }}>128</b> Văn bản</span>
      <span>Kết quả chính, lấy từ dữ liệu thật</span>
      <span><span className="gf-chip is-on">+12 mới</span></span>
      <span>Điều cần chú ý nhất</span>
      <span className="gf-row"><Bar pct={75} color="var(--gt-accent)" /> <b>96/128</b></span>
      <span>Phần đã đạt trên tổng số</span>
      <span>Dung lượng: 1.2 GB</span>
      <span>Chi tiết thêm, hoặc lối bấm để lọc</span>
    </div>
  ),

  bullet: (
    <div className="gf-bullets">
      <span className="gf-target"><b>Chỉ tiêu 3</b></span>
      <div className="gf-row"><span>Đơn vị A</span><Bar pct={88} color="var(--gt-accent)" /></div>
      <div className="gf-row"><span>Đơn vị B</span><Bar pct={38} color="#d97706" /></div>
      <div className="gf-row"><span>Đơn vị C</span><Bar pct={2} color="var(--gt-red)" /></div>
    </div>
  ),

  'document-viewer': (
    <div className="gf-window">
      <div className="gf-bar">
        <span className="gf-bar-title">Số hiệu và trích yếu</span>
        <span className="gf-chip"><Minus /> 100% <Plus /></span>
        <span className="gf-chip is-gold"><Highlighter /> Bút dạ quang</span>
        <span className="gf-chip"><X /></span>
      </div>
      <div className="gf-page">
        <Lines widths={[46, 100, 94, 100, 72]} mark={2} />
        <span className="gf-watermark">Đại biểu · giờ xem</span>
      </div>
    </div>
  ),

  'lecture-pdf': (
    <div className="gf-window">
      <div className="gf-bar">
        <span className="gf-bar-title">Tên bài giảng</span>
        <span className="gf-chip"><RotateCw /> Tải lại</span>
        <span className="gf-chip"><Maximize /> Toàn màn hình</span>
        <span className="gf-chip"><X /></span>
      </div>
      <div className="gf-page">
        <Lines widths={[60, 100, 96, 100, 80, 40]} />
        <span className="gf-watermark">Đại biểu · giờ xem</span>
      </div>
    </div>
  ),

  'lecture-html5': (
    <div className="gf-window">
      <div className="gf-bar" style={{ flexWrap: 'wrap' }}>
        <span className="gf-chip is-on">Minh họa</span>
        <span className="gf-chip">Hướng dẫn</span>
        <span className="gf-chip">Luyện tập</span>
        <span className="gf-chip">Kiểm tra</span>
      </div>
      <div className="gf-page" style={{ gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <div style={{ display: 'grid', placeItems: 'center', height: 68, borderRadius: 6, background: 'var(--gt-accent-wash)', color: 'var(--gt-accent)' }}>
          <Eye style={{ width: 24, height: 24 }} />
        </div>
        <div style={{ display: 'grid', gap: 6, alignContent: 'center' }}>
          <span className="gf-strong">Nội dung chạy ngay trong trang</span>
          <Lines widths={[100, 84, 58]} />
        </div>
      </div>
    </div>
  ),

  'session-open': (
    <div className="gf-window">
      <div className="gf-bar"><span className="gf-bar-title">Mở ca giảng dạy</span></div>
      <div className="gf-page" style={{ gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        {['Lớp học', 'Khu và phòng', 'Loại ca', 'Ghi chú'].map((label, i) => (
          <div key={label}>
            <div className="gf-cap">{label}</div>
            <div className="gf-chip" style={{ width: '100%', marginTop: 3, minHeight: 26 }}>
              {['Chọn lớp', 'Chọn giảng đường', 'GV giảng dạy / Tự học', 'Tuỳ chọn'][i]}
            </div>
          </div>
        ))}
      </div>
    </div>
  ),

  'session-live': (
    <div className="gf-window">
      <div className="gf-bar" style={{ flexWrap: 'wrap' }}>
        <span className="gf-dot" />
        <span className="gf-bar-title">Đang trình chiếu</span>
        <span className="gf-chip">Sĩ số 42</span>
        <span className="gf-chip">Lớp</span>
        <span className="gf-chip">Giảng đường</span>
        <span className="gf-chip is-gold">35 phút</span>
      </div>
      <div className="gf-page">
        <Lines widths={[42, 100, 90, 66]} />
        <div className="gf-row" style={{ justifyContent: 'flex-end' }}>
          <span className="gf-chip is-red"><X /> Kết thúc ca dạy</span>
        </div>
      </div>
    </div>
  ),

  'session-end': (
    <div style={{ display: 'grid', gap: 6 }}>
      {[['Bài học', 'Tên bài giảng'], ['Lớp học', 'Sĩ số học viên'], ['Thời lượng', 'Số phút đã giảng']].map(([a, b]) => (
        <div key={a} className="gf-row" style={{ justifyContent: 'space-between' }}>
          <span className="gf-cap">{a}</span><span className="gf-strong">{b}</span>
        </div>
      ))}
      <div className="gf-chip is-on" style={{ justifyContent: 'center', minHeight: 28, marginTop: 4 }}>Lưu vào Lịch sử giảng dạy</div>
    </div>
  ),

  'book-detail': (
    <div className="gf-row" style={{ gap: 14, alignItems: 'stretch' }}>
      <div className="gf-cover">Bìa sách</div>
      <div style={{ flex: 1, display: 'grid', gap: 7, alignContent: 'center' }}>
        <span className="gf-strong" style={{ fontSize: 14 }}>Tên sách, tác giả, năm xuất bản</span>
        <Lines widths={[100, 82]} />
        <div className="gf-row" style={{ flexWrap: 'wrap', gap: 6 }}>
          <span className="gf-chip is-on"><BookOpen /> Đọc sách</span>
          <span className="gf-chip"><Heart /> Yêu thích</span>
          <span className="gf-chip"><Download /> Tải PDF</span>
        </div>
      </div>
    </div>
  ),

  'book-flip': (
    <div className="gf-book">
      <div className="gf-leaf"><Lines widths={[70, 100, 92, 100, 60]} /></div>
      <div className="gf-leaf"><Lines widths={[100, 88, 100, 74]} /></div>
      <div className="gf-leaf is-turning"><Lines widths={[84, 100, 96, 50]} /></div>
    </div>
  ),

  'reader-modes': (
    <div className="gf-modes">
      <div className="gf-mode"><div className="gf-mode-art"><span className="gf-sheet" /></div><span className="gf-strong">Một trang</span></div>
      <div className="gf-mode"><div className="gf-mode-art"><span className="gf-sheet" /><span className="gf-sheet" /></div><span className="gf-strong">Hai trang lật 3D</span></div>
      <div className="gf-mode"><div className="gf-mode-art" style={{ flexDirection: 'column', gap: 4 }}><span className="gf-sheet" style={{ flexShrink: 0 }} /><span className="gf-sheet" style={{ flexShrink: 0 }} /></div><span className="gf-strong">Cuộn dọc</span></div>
    </div>
  ),

  'reader-find': (
    <div className="gf-window">
      <div className="gf-bar"><Search style={{ width: 14, height: 14 }} /><span className="gf-bar-title">Từ cần tìm trong sách</span><span className="gf-chip">3 kết quả</span></div>
      <div className="gf-page">
        <div className="gf-row"><span className="gf-chip"><List /> Mục lục</span><span className="gf-cap">Chương 1, Chương 2…</span></div>
        <div className="gf-row"><span className="gf-strong">Tr. 24</span><span className="gf-line" style={{ flex: 1 }} /><span className="gf-line gf-mark" style={{ width: 46 }} /><span className="gf-line" style={{ width: 60 }} /></div>
        <div className="gf-row"><span className="gf-strong">Tr. 57</span><span className="gf-line" style={{ width: 50 }} /><span className="gf-line gf-mark" style={{ width: 46 }} /><span className="gf-line" style={{ flex: 1 }} /></div>
      </div>
    </div>
  ),

  'reader-comfort': (
    <div style={{ display: 'grid', gap: 10 }}>
      <div className="gf-row">
        <span className="gf-swatch" style={{ background: '#ffffff', color: '#0f172a' }}>Nền sáng</span>
        <span className="gf-swatch" style={{ background: '#f4e8cf', color: '#4a3519' }}>Giấy ấm</span>
        <span className="gf-swatch" style={{ background: '#0f172a', color: '#e2e8f0' }}>Phòng tối</span>
      </div>
      <div className="gf-row" style={{ flexWrap: 'wrap' }}>
        <span className="gf-chip"><ZoomIn /> Phóng to, thu nhỏ</span>
        <span className="gf-chip"><Maximize /> Toàn màn hình</span>
      </div>
    </div>
  ),

  'reader-keys': (
    <div className="gf-keys">
      {([
        [['←', '→'], 'Lật trang'],
        [['+', '−', '0'], 'Cỡ trang'],
        [['Home', 'End'], 'Trang đầu, cuối'],
        [['F'], 'Toàn màn hình'],
        [['Ctrl F'], 'Tìm trong sách'],
        [['Esc'], 'Đóng phòng đọc'],
      ] as [string[], string][]).map(([keys, label]) => (
        <div key={label} className="gf-row" style={{ gap: 4 }}>
          {keys.map((k) => <span key={k} className="gf-key">{k}</span>)}
          <span className="gf-cap" style={{ marginLeft: 4 }}>{label}</span>
        </div>
      ))}
    </div>
  ),
};

export const GuestTourFigure: React.FC<{ name: FigureName }> = ({ name }) => (
  <div className="gf" aria-hidden="true">{FIGURES[name]}</div>
);

export default GuestTourFigure;
