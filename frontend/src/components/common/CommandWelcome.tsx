import React, { useRef } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Check } from 'lucide-react';
import { useWelcomeDialog, WelcomeProps } from './StaffWelcome';
import './CommandWelcome.css';

const ROMAN = ['I', 'II', 'III', 'IV'];

/** Màn chào cổng Quản lý đào tạo: trang trọng như giấy mời, viền vàng kép, chương trình đánh số La Mã */
export const CommandWelcome: React.FC<WelcomeProps> = ({ viewer, tours, mode, justFinished, done, touch = false, onStart, onClose }) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useWelcomeDialog(cardRef, onClose);
  const next = tours.find((t) => !done.includes(t.id));
  const main = next ?? tours[0];
  const finished = tours.find((t) => t.id === justFinished);
  const fullName = [viewer.rank, viewer.name].filter(Boolean).join(' - ');

  return createPortal(
    <div className={`cw-root${touch ? ' is-touch' : ''}`}>
      <div ref={cardRef} className="cw-card" role="dialog" aria-modal="true" aria-labelledby="cw-title">
        <img className="cw-drum" src="/bronze-drum2.jpg" alt="" aria-hidden="true" />
        <span className="cw-frame" aria-hidden="true" />
        {['tl', 'tr', 'bl', 'br'].map((c) => (
          <svg key={c} className="cw-orn" data-c={c} viewBox="0 0 40 40" aria-hidden="true">
            <path d="M2 38V8q0-6 6-6h30" />
            <path d="M8 30V12q0-4 4-4h18" />
            <rect x="12" y="12" width="6" height="6" transform="rotate(45 15 15)" />
          </svg>
        ))}

        <div className="cw-inner">
          <img className="cw-logo" src="/Logo_QSQK7.png" alt="Logo Trường Quân sự Quân khu 7" />
          <p className="cw-school">Trường Quân sự Quân khu 7</p>
          <span className="cw-rule" aria-hidden="true"><i /></span>

          <h1 id="cw-title" className="cw-title">
            <span className="cw-hello">Xin chào mừng quý Đồng chí</span>
            <span className="cw-name">{fullName}</span>
            <span className="cw-hello">đến với</span>
            <span className="cw-system">Hệ Thống Quản Lý Đào Tạo</span>
            <span className="cw-hello">của Trường Quân sự Quân khu&nbsp;7</span>
          </h1>

          <p className="cw-lead" role="status">
            {mode === 'menu' && finished
              ? next
                ? `Đồng chí đã xem xong phần ${finished.name}.`
                : 'Đồng chí đã xem đủ chương trình hướng dẫn.'
              : 'Kính mời đồng chí xem theo chương trình dưới đây.'}
          </p>

          <ol className="cw-agenda">
            {tours.map((t, i) => {
              const isDone = done.includes(t.id);
              return (
                <li key={t.id} style={{ '--i': i } as React.CSSProperties}>
                  <button type="button" className={`cw-item${next?.id === t.id ? ' is-next' : ''}`} onClick={() => onStart(t.id)}>
                    <span className="cw-num">{ROMAN[i] ?? i + 1}</span>
                    <span className="cw-item-text">
                      <span className="cw-item-name">{t.name}</span>
                      <span className="cw-item-sum">{t.summary}</span>
                    </span>
                    <span className="cw-item-go">
                      {isDone ? <><Check aria-hidden="true" /> Đã xem</> : <>{t.steps.length} bước <ArrowRight aria-hidden="true" /></>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>

          <div className="cw-actions">
            <button ref={mainRef} type="button" className="cw-btn cw-btn-main" onClick={() => onStart(main.id)}>
              <span>{next && next.id !== 'header' ? `Tiếp tục: ${next.name}` : 'Bắt đầu'}</span>
              <ArrowRight aria-hidden="true" />
            </button>
            <button type="button" className="cw-btn cw-btn-line" onClick={onClose}>Để sau</button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default CommandWelcome;
