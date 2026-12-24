// Install once after the app loads in a Playwright test, before submitting.
// Cài một lần sau khi tải ứng dụng trong bài đo Playwright, trước khi gửi.
// await page.evaluate(installTiming); await page.evaluate(() => uiTiming.armChat());
// After the answer renders, supply the exact leading text to exclude (or null for abstentions).
// Sau khi hiện đủ đáp án, truyền đúng phần dẫn cần bỏ (hoặc null nếu từ chối).
// await page.evaluate(lead => uiTiming.chat(lead), lead);
// For one upload, pass the known physical page count before clicking upload.
// Với một tệp, truyền số trang vật lý đã biết trước khi bấm nạp.
// await page.evaluate(n => uiTiming.armFile(n), pages); ... await page.evaluate(() => uiTiming.file());
module.exports = function installTiming() {
  if (window.uiTiming) throw Error('Already installed');
  let chat, file;
  const elapsed = run => Math.round(performance.now() - run.start);
  const api = window.api;
  const typer = window.answerTyper;
  document.addEventListener('submit', e => {
    if (e.target.id === 'ask' && chat?.armed) {
      chat.armed = false;
      chat.start = performance.now();
    }
  }, true);
  document.addEventListener('click', e => {
    if (e.target.closest('#upload') && file?.armed) {
      file.armed = false;
      file.start = performance.now();
    }
  }, true);

  // Only sample answer rendering, never the progress messages in the same bubble.
  // Chỉ lấy mẫu lúc hiện đáp án, tránh tính thông báo tiến độ trong cùng khung.
  window.answerTyper = reply => {
    const run = chat, writer = typer(reply);
    if (run?.start == null) return writer;
    const observer = new MutationObserver(() => {
      if (!run.target || run.pending || run.rendered != null) return;
      run.pending = true;
      requestAnimationFrame(() => {
        run.pending = false;
        const complete = !!reply.querySelector('.answer-prose');
        const shown = complete ? run.target : reply.textContent;
        const rect = reply.getBoundingClientRect();
        if (shown && run.target.startsWith(shown) && document.visibilityState === 'visible'
            && rect.width && rect.height && rect.bottom > 0 && rect.top < innerHeight) {
          run.frames.push([shown.length, elapsed(run)]);
          if (complete) run.rendered = elapsed(run);
        }
      });
    });
    observer.observe(reply, {childList: true, subtree: true, characterData: true});
    run.disconnect = () => observer.disconnect();
    return {...writer, update(text, rate) {
      if (!text.startsWith(run.target)) run.frames = [];
      if (text !== run.target) run.rendered = null;
      run.target = text;
      writer.update(text, rate);
    }};
  };
  window.api = async (path, options) => {
    const c = chat, f = file;
    let data;
    try {
      data = await api(path, options);
    } catch (error) {
      if (c?.start != null && (path === '/api/chat' || path === '/api/task/' + c.id)) {
        c.status = 'failed';
        c.finished = elapsed(c);
      }
      if (f?.start != null && path === '/api/upload') {
        f.status = 'failed';
        f.done = true;
        f.transitions.push({status: f.status, ms: elapsed(f)});
      }
      throw error;
    }
    if (c?.start != null) {
      if (path === '/api/chat') c.id = data.id;
      if (c.id && path === '/api/task/' + c.id && !c.status &&
          ['ready', 'failed', 'cancelled'].includes(data.status)) {
        c.status = data.status;
        c.finished = elapsed(c);
      }
    }
    if (f?.start != null && (!f.done || path === '/api/upload')) {
      if (path === '/api/upload') {
        if (f.id != null) { f.done = true; f.status = 'multiple_files'; return data; }
        f.id = data.id;
      }
      const job = path === '/api/docs' && f.id && data.find(row => row.id === f.id);
      if (job && job.status !== f.status) {
        f.status = job.status;
        f.transitions.push({status: job.status, ms: elapsed(f), pending: job.pending_reviews});
        f.done = ['ready', 'failed', 'cancelled'].includes(job.status);
      }
    }
    return data;
  };
  window.uiTiming = {
    armChat() {
      chat?.disconnect?.();
      chat = {armed: true, frames: [], target: ''};
    },
    chat(lead = null) {
      const {status, finished, rendered, frames, target} = chat;
      // The operator excludes the full lead after reviewing the final response.
      // Người chấm loại toàn bộ câu dẫn sau khi đọc câu trả lời hoàn chỉnh.
      const eligible = status === 'ready' && typeof lead === 'string' && target.startsWith(lead);
      const first = eligible && target.slice(lead.length).search(/[\p{L}\p{N}]/u);
      const frame = eligible && first >= 0 && frames.find(([n]) => n > lead.length + first);
      return {status, taskMs: finished ?? null, renderedMs: rendered ?? null,
        firstContentMs: frame ? frame[1] : null};
    },
    armFile(pages) {
      if (!Number.isSafeInteger(pages) || pages < 1) throw Error('Invalid page count');
      file = {armed: true, pages, transitions: []};
    },
    file() {
      const {status, pages, transitions} = file;
      const readyMs = status === 'ready' ? transitions.at(-1).ms : null;
      return {status, pages, transitions, readyMs, msPerPage: readyMs === null ? null : readyMs / pages};
    }
  };
};
