// Lucian UX/UI Prompt #416 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#416
import React, { useRef, useState } from 'react';
import { Check, Clock, KeyRound, X } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import type { ApprovalRequest } from '../../services/approvalService';
import { describeRequest, timeAgo } from '../../utils/requestText';
import { RollingNumber } from '../common/RollingNumber';
import { SegmentedTabs } from '../common/SegmentedTabs';
import { UserViewPinModal } from '../users/UserViewPinModal';
import './SupportSummary.css';

type Key = 'pin' | 'overview' | 'recent' | 'guide';

const LABEL: Record<Key, string> = { pin: 'Mã PIN', overview: 'Tổng quan', recent: 'Gần đây', guide: 'Cách gửi' };

const GUIDE = [
  'Bạn làm một thao tác cần cấp trên duyệt.',
  'Hệ thống tự gửi yêu cầu, bạn không phải soạn.',
  'Kết quả hiện ở danh sách bên cạnh.',
];

/** Thẻ tóm tắt ở trang hỗ trợ: mã PIN (cấp 4-5), số việc đang chờ và kết quả mới nhất. */
export const SupportSummary: React.FC<{ items: ApprovalRequest[]; ready: boolean }> = ({ items, ready }) => {
  const { user } = useAuth();
  const hasPin = (user?.clearance_level_id || 1) >= 4; // chỉ cấp 4-5 dùng mã PIN
  const keys: Key[] = hasPin ? ['pin', 'overview', 'recent'] : ['overview', 'recent', 'guide'];
  const [picked, setPicked] = useState<Key>(keys[0]);
  const tab = keys.includes(picked) ? picked : keys[0];
  const [showPin, setShowPin] = useState(false);
  const panels = useRef<Partial<Record<Key, HTMLDivElement | null>>>({});

  const total = items.length;
  const pending = items.filter((i) => i.status === 'PENDING').length;
  const done = total - pending;
  const pct = total ? Math.round((done * 100) / total) : 0;
  const recent = items
    .filter((i) => i.status !== 'PENDING')
    .map((i) => ({ ...i, at: i.reviewed_at || i.created_at }))
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .slice(0, 2);

  // Panel cũ trượt ra ngược chiều, panel mới đặt sẵn ở phía vừa đi tới rồi trượt vào
  const select = (next: Key) => {
    const dir = keys.indexOf(next) > keys.indexOf(tab) ? 1 : -1;
    panels.current[tab]?.style.setProperty('--d', String(-dir));
    const incoming = panels.current[next];
    if (incoming) {
      incoming.style.transition = 'none';
      incoming.style.setProperty('--d', String(dir));
      void incoming.offsetWidth;
      incoming.style.transition = '';
    }
    setPicked(next);
  };

  const panel = (key: Key, children: React.ReactNode) => (
    <div
      key={key}
      ref={(el) => { panels.current[key] = el; }}
      id={`u416sd-p-${key}`}
      className={`u416-pn ${tab === key ? 'is-on' : ''}`}
      role="tabpanel"
      aria-labelledby={`u416sd-t${keys.indexOf(key)}`}
      tabIndex={tab === key ? 0 : -1}
    >
      {children}
    </div>
  );

  return (
    <div className="u416 u416-full u416sd">
      <SegmentedTabs
        ariaLabel="Tóm tắt hỗ trợ"
        size="md"
        fullWidth
        idPrefix="u416sd"
        panelId="u416sd-pv"
        value={tab}
        onChange={select}
        items={keys.map((k) => ({ value: k, label: LABEL[k] }))}
      />

      <div id="u416sd-pv" className="u416sd-pv">
        {keys.map((key) => {
          if (key === 'overview') {
            return panel(key, (
              <>
                <div className="u416sd-big">
                  <b>{ready ? <RollingNumber value={pending} /> : '–'}</b>
                  <span>yêu cầu đang chờ duyệt</span>
                </div>
                <div className="u416sd-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></div>
                <small>{total ? `Đã xử lý ${done}/${total} yêu cầu (${pct}%)` : 'Bạn chưa gửi yêu cầu nào'}</small>
              </>
            ));
          }
          if (key === 'recent') {
            return panel(key, recent.length === 0 ? (
              <p className="u416sd-none">Chưa có yêu cầu nào được xử lý.</p>
            ) : (
              <>
                {recent.map((r) => {
                  const rejected = r.status === 'REJECTED' || r.status === 'FAILED';
                  const Icon = rejected ? X : r.status === 'EXECUTING' ? Clock : Check;
                  const text = describeRequest(r).title;
                  return (
                    <div key={r.request_id} className="u416sd-row">
                      <span className={`u416sd-av ${rejected ? 'is-bad' : ''}`} aria-hidden="true"><Icon /></span>
                      <div>
                        <b title={text}>{text}</b>
                        <small>{rejected ? 'Không được duyệt' : 'Đã duyệt'} · {timeAgo(r.at)}</small>
                      </div>
                    </div>
                  );
                })}
              </>
            ));
          }
          if (key === 'pin') {
            return panel(key, (
              <>
                <div className="u416sd-st">
                  <span className="u416sd-stk" aria-hidden="true">
                    {[0, 1, 2, 3, 4, 5].map((i) => <i key={i} style={{ '--i': i } as React.CSSProperties} />)}
                  </span>
                  <button type="button" className="u416sd-btn" tabIndex={tab === 'pin' ? 0 : -1} onClick={() => setShowPin(true)}>
                    <KeyRound aria-hidden="true" /> Mã PIN của tôi
                  </button>
                </div>
                <p className="u416sd-mb">Xem lại mã PIN hoặc xin cấp lại</p>
                <small>Dùng khi mở tài liệu Tối mật, Tuyệt mật.</small>
              </>
            ));
          }
          return panel(key, (
            <ol className="u416sd-steps">
              {GUIDE.map((step) => <li key={step}>{step}</li>)}
            </ol>
          ));
        })}
      </div>

      <UserViewPinModal open={showPin} onClose={() => setShowPin(false)} />
    </div>
  );
};

export default SupportSummary;
