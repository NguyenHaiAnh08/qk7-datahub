'use strict';
// Xếp hạng lại câu ứng viên bằng dịch vụ reranker (reranker-service, cổng 8004). Tắt mặc định.
// Bật: AI_RERANKER_ENABLED=1. Dịch vụ chết hoặc quá giờ thì trả null để ai-clause dùng cách xếp hạng cosine như cũ.
// Chỉ nhận ứng viên đã qua lọc cấp mật (đoạn của một văn bản đã được kiểm quyền), không tự lấy dữ liệu nào khác.
const { aiHeaders } = require('./ai-internal-key');

const TOP_K = 6;
const enabled = () => /^(1|true|on)$/i.test(String(process.env.AI_RERANKER_ENABLED || ''));
const baseUrl = () => process.env.AI_RERANKER_URL || 'http://127.0.0.1:8004';
const timeoutMs = () => Math.max(1000, Number(process.env.AI_RERANKER_TIMEOUT_MS) || 8000);

/** @returns {Promise<object[]|null>} TOP_K câu xếp lại, hoặc null để dùng cách mặc định */
async function rerankCandidates(cands, question) {
  if (!enabled() || !Array.isArray(cands) || cands.length <= TOP_K) return null;
  try {
    const res = await fetch(`${baseUrl()}/rerank`, {
      method: 'POST',
      headers: aiHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ query: String(question).slice(0, 500), texts: cands.map((c) => `${c.path}: ${c.text}`.slice(0, 600)) }),
      signal: AbortSignal.timeout(timeoutMs()),
    });
    if (!res.ok) return null;
    const { scores } = await res.json();
    if (!Array.isArray(scores) || scores.length !== cands.length || scores.some((x) => typeof x !== 'number' || Number.isNaN(x))) return null;
    return cands.map((c, i) => ({ c, s: scores[i] })).sort((a, b) => b.s - a.s).slice(0, TOP_K).map((x) => x.c);
  } catch (e) {
    console.warn('[AI reranker] không dùng được, quay về xếp hạng cosine:', e.message);
    return null;
  }
}

module.exports = { rerankCandidates, enabled };
