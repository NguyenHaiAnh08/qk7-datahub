import React from 'react';
import {
  BookOpen, Check, ChevronRight, Download, Eye, FileText, Fingerprint, Heart, Highlighter, KeyRound, Lock, Maximize, Minus, Plus, RotateCw,
  Search, List, Unlock, X, ZoomIn,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import type { TourFigureName as FigureName } from '../../types/tour';

/** Hình minh hoạ thu nhỏ cho những màn hình chưa mở ra được ngay trong lúc nghe hướng dẫn */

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

/** Hình minh hoạ dùng đúng tên và cấp mật của người đang xem */
const useViewerMark = () => {
  const { user } = useAuth();
  const guest = !user || user.user_id === 'GUEST';
  return {
    watermark: `${guest ? 'Đại biểu' : user.full_name || 'Đồng chí'} · giờ xem`,
    level: guest ? 1 : user.clearance_level_id || 1,
  };
};

const Clearance: React.FC = () => {
  const { level } = useViewerMark();
  return (
    <div className="gf-levels">
      {['Công khai', 'Nội bộ', 'Mật', 'Tối mật', 'Tuyệt mật'].map((name, i) => (
        <div key={name} className={`gf-level ${i < level ? 'is-open' : 'is-shut'}`}>
          {i < level ? <Unlock /> : <Lock />}
          <div>Cấp {i + 1}</div>
          <div>{name}</div>
        </div>
      ))}
    </div>
  );
};

const DocumentViewer: React.FC = () => {
  const { watermark } = useViewerMark();
  return (
    <div className="gf-window">
      <div className="gf-bar">
        <span className="gf-bar-title">Số hiệu và trích yếu</span>
        <span className="gf-chip"><Minus /> 100% <Plus /></span>
        <span className="gf-chip is-gold"><Highlighter /> Bút dạ quang</span>
        <span className="gf-chip"><X /></span>
      </div>
      <div className="gf-page">
        <Lines widths={[46, 100, 94, 100, 72]} mark={2} />
        <span className="gf-watermark">{watermark}</span>
      </div>
    </div>
  );
};

const LecturePdf: React.FC = () => {
  const { watermark } = useViewerMark();
  return (
    <div className="gf-window">
      <div className="gf-bar">
        <span className="gf-bar-title">Tên bài giảng</span>
        <span className="gf-chip"><RotateCw /> Tải lại</span>
        <span className="gf-chip"><Maximize /> Toàn màn hình</span>
        <span className="gf-chip"><X /></span>
      </div>
      <div className="gf-page">
        <Lines widths={[60, 100, 96, 100, 80, 40]} />
        <span className="gf-watermark">{watermark}</span>
      </div>
    </div>
  );
};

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

  clearance: <Clearance />,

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

  'document-viewer': <DocumentViewer />,

  'lecture-pdf': <LecturePdf />,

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
  'doc-reading': (
    <div className="gf-flow">
      {[['Chọn tệp', 'Bản PDF'], ['Đọc trang đầu', 'Chữ sẵn hoặc nhận dạng'], ['Điền sẵn', 'Số hiệu, trích yếu, ngày'], ['Người kiểm tra', 'Đối chiếu rồi lưu']].map(([name, note], i) => (
        <React.Fragment key={name}>
          {i > 0 && <ChevronRight className="gf-flow-arrow" />}
          <div className={`gf-flow-step${i === 3 ? ' is-done' : ''}`} style={{ animationDelay: `${i * 140}ms` }}>
            <span className="gf-flow-num">{i === 3 ? <Check /> : i + 1}</span>
            <span className="gf-strong">{name}</span>
            <span className="gf-cap">{note}</span>
          </div>
        </React.Fragment>
      ))}
    </div>
  ),

  'doc-pipeline': (
    <div style={{ display: 'grid', gap: 5 }}>
      {([
        ['Làm sạch ảnh', 'Xoay thẳng, bớt nhiễu', ''],
        ['Đọc chữ và bảng', 'Từng trang một', ''],
        ['Đọc lại chỗ nghi ngờ', 'Dòng mờ, con số', ''],
        ['Sửa dấu tiếng Việt', 'Ghép lại câu cho đúng', ''],
        ['Đủ 100% trang', 'Vào kho Trợ lý AI', 'is-on'],
      ] as [string, string, string][]).map(([title, text, tone], i) => (
        <div key={title} className="gf-gate" style={{ animationDelay: `${i * 110}ms` }}>
          <span className={`gf-chip ${tone}`}>{tone ? <Check /> : <FileText />}{title}</span>
          <span className="gf-cap">{text}</span>
        </div>
      ))}
    </div>
  ),

  'doc-diff': (
    <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr 1fr', gap: '6px 10px', alignItems: 'center' }}>
      <span />
      <span className="gf-cap">Bản đang lưu</span>
      <span className="gf-cap">Đề xuất</span>
      {([
        ['Trích yếu', 'Kế hoạch huấn luyện', 'Kế hoạch huấn luyện năm 2026', true],
        ['Ngày ban hành', '05/03/2026', '15/03/2026', true],
        ['Độ mật', 'Nội bộ', 'Nội bộ', false],
      ] as [string, string, string, boolean][]).map(([field, before, after, changed]) => (
        <React.Fragment key={field}>
          <span className="gf-strong">{field}</span>
          <span className="gf-chip">{before}</span>
          <span className={`gf-chip${changed ? ' is-gold' : ''}`}>{after}</span>
        </React.Fragment>
      ))}
    </div>
  ),

  'approval-flow': (
    <div className="gf-flow">
      {[['Soạn thảo', 'Giảng viên'], ['Khoa duyệt', 'Chỉ huy Khoa'], ['BGH duyệt', 'Ban Giám hiệu'], ['Xuất bản', 'Dạy được']].map(([name, who], i) => (
        <React.Fragment key={name}>
          {i > 0 && <ChevronRight className="gf-flow-arrow" />}
          <div className={`gf-flow-step${i === 3 ? ' is-done' : ''}`} style={{ animationDelay: `${i * 140}ms` }}>
            <span className="gf-flow-num">{i === 3 ? <Check /> : i + 1}</span>
            <span className="gf-strong">{name}</span>
            <span className="gf-cap">{who}</span>
          </div>
        </React.Fragment>
      ))}
    </div>
  ),

  'doc-gate': (
    <div style={{ display: 'grid', gap: 6 }}>
      {([
        [<Lock key="i" />, 'Cấp mật của bạn', 'Đủ cấp mới thấy trong danh sách', ''],
        [<Fingerprint key="i" />, 'Cấp 3 trở lên', 'Quét vân tay (hiệu lực 5 phút)', 'is-gold'],
        [<KeyRound key="i" />, 'Cấp 4 và 5', 'Thêm mã PIN 6 số', 'is-gold'],
        [<Eye key="i" />, 'Đang xem', 'Chữ chìm họ tên, ghi nhật ký', 'is-on'],
      ] as [React.ReactNode, string, string, string][]).map(([icon, title, text, tone], i) => (
        <div key={title} className="gf-gate" style={{ animationDelay: `${i * 120}ms` }}>
          <span className={`gf-chip ${tone}`}>{icon}{title}</span>
          <span className="gf-cap">{text}</span>
        </div>
      ))}
    </div>
  ),

  gauge: (
    <div className="gf-row" style={{ gap: 14, alignItems: 'center' }}>
      <svg viewBox="0 0 120 72" width="132" height="80">
        <path d="M12 62a48 48 0 0 1 96 0" fill="none" stroke="var(--gt-line)" strokeWidth="11" strokeLinecap="round" />
        <path className="gf-arc" d="M12 62a48 48 0 0 1 96 0" fill="none" stroke="var(--gt-accent)" strokeWidth="11" strokeLinecap="round" pathLength="100" strokeDasharray="78 100" />
        <circle cx="100.8" cy="35" r="4.5" fill="var(--gt-gold)" />
        <text x="60" y="60" textAnchor="middle" fontSize="19" fontWeight="700" fill="currentColor">78%</text>
      </svg>
      <div style={{ display: 'grid', gap: 4, flex: 1 }}>
        <span><span className="gf-strong">Cung tô màu</span> <span className="gf-cap">mức đang đạt</span></span>
        <span><span className="gf-strong" style={{ color: 'var(--gt-gold)' }}>Chấm vàng</span> <span className="gf-cap">mốc chỉ tiêu</span></span>
        <span><span className="gf-strong">Màu cung</span> <span className="gf-cap">xanh: đạt, vàng: cần chú ý, đỏ: báo động</span></span>
      </div>
    </div>
  ),

  'room-states': (
    <div className="gf-rooms">
      {([
        ['ĐANG DẠY', 'Đang có ca, thấy tên bài và giảng viên', '#dc2626'],
        ['TREO CA', 'Ca quá 4 giờ chưa đóng', '#991b1b'],
        ['SẮP HỌC', 'Có ca đã đặt sắp tới', '#d97706'],
        ['BẢO TRÌ', 'Khoá, không mở ca mới', '#64748b'],
        ['TRỐNG', 'Sẵn sàng nhận ca', '#15803d'],
      ] as [string, string, string][]).map(([state, text, color]) => (
        <div key={state} className="gf-row">
          <span className="gf-state" style={{ background: color }}>{state}</span>
          <span className="gf-cap">{text}</span>
        </div>
      ))}
    </div>
  ),
};

export const TourFigure: React.FC<{ name: FigureName }> = ({ name }) => (
  <div className="gf" aria-hidden="true">{FIGURES[name]}</div>
);
