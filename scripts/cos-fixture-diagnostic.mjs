import { randomUUID } from 'node:crypto';

const MAX_BYTES = 64 * 1024;
const ROLES = new Set(['vision', 'formatter', 'grader']);
function bounded(value) {
  return typeof value === 'string' && value.trim().length > 0 && Buffer.byteLength(value) <= MAX_BYTES;
}

/** Offline-only, process-local review seam. Never accepts a provider or credential. */
export function createCosFixtureDiagnostic({ enabled = false, timeoutMs = 30_000 } = {}) {
  if (enabled !== true) throw Error('diagnostic disabled');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) throw Error('invalid deadline');
  let pending = null;

  function settle(entry, error, result) {
    if (pending !== entry) return;
    pending = null;
    clearTimeout(entry.timer);
    entry.signal?.removeEventListener('abort', entry.abort);
    if (error) entry.reject(Error(error));
    else entry.resolve(Object.freeze({ text: result, source: 'offline-fixture', usage: null }));
  }
  function match(id) {
    if (!pending || pending.request.id !== id) throw Error('unknown request');
    return pending;
  }
  return Object.freeze({
    request({ role, syntheticText, signal } = {}) {
      if (pending) throw Error('request already pending');
      if (!ROLES.has(role) || !bounded(syntheticText)) throw Error('invalid synthetic request');
      if (signal !== undefined && !(signal instanceof AbortSignal)) throw Error('invalid signal');
      if (signal?.aborted) return Promise.reject(Error('cancelled'));
      const request = Object.freeze({ id: randomUUID(), role, syntheticText });
      return new Promise((resolve, reject) => {
        const entry = { request, signal, resolve, reject, approved: false, reviewed: false };
        pending = entry;
        entry.abort = () => settle(entry, 'cancelled');
        entry.timer = setTimeout(() => settle(entry, 'deadline exceeded'), timeoutMs);
        signal?.addEventListener('abort', entry.abort, { once: true });
      });
    },
    review() {
      if (!pending) return null;
      pending.reviewed = true;
      return pending.request;
    },
    approve(id) {
      const entry = match(id);
      if (!entry.reviewed || entry.approved) throw Error('request not awaiting approval');
      entry.approved = true;
    },
    reply(id, text) {
      const entry = match(id);
      if (!entry.approved) throw Error('approval required');
      if (!bounded(text)) throw Error('invalid fixture reply');
      settle(entry, null, text);
    },
    cancel(id) { settle(match(id), 'cancelled'); },
  });
}
