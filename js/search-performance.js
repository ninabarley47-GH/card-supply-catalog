const moduleStartedAt = globalThis.performance?.now?.() ?? 0;
const performanceEnabled = new URLSearchParams(globalThis.location?.search || '').get('perf') === '1';

export function beginSearchTiming() {
  return performanceEnabled ? globalThis.performance?.now?.() ?? Date.now() : null;
}

export function endSearchTiming(label, startedAt, details = {}) {
  if (startedAt === null || startedAt === undefined || !performanceEnabled) return;
  const finishedAt = globalThis.performance?.now?.() ?? Date.now();
  console.info(`[CSC Search Timing] ${label}: ${(finishedAt - startedAt).toFixed(1)} ms`, details);
}

export function reportSearchStartup(label, details = {}) {
  if (!performanceEnabled) return;
  const elapsed = (globalThis.performance?.now?.() ?? Date.now()) - moduleStartedAt;
  console.info(`[CSC Search Timing] ${label}: ${elapsed.toFixed(1)} ms from module start`, details);
}
