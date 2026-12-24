export const PERFORMANCE_BUDGETS = Object.freeze({
  inkPreviewP95: 12,
  nextStrokeReadyP95: 20,
  eraserFeedbackP95: 16.7,
  localPersistP95: 150,
  pageSwitchP95: 120,
  materialDropP95: 100,
  assetSearchP95: 150,
  focusRecoveryP95: 250,
  heatmapRenderP95: 120,
  focusActionP95: 50,
  focusTaskFilterP95: 100,
  focusHeatmapP95: 120,
  focusHistoryP95: 200,
  companionFeedbackP95: 16.7,
  readerLayoutP95: 50,
  cutterFeedbackP95: 16.7,
  cutterAutoscrollP95: 16.7,
  cutterSaveP95: 1800,
});

const BUDGET_BY_MEASURE = Object.freeze({
  inkPreview: PERFORMANCE_BUDGETS.inkPreviewP95,
  nextStrokeReady: PERFORMANCE_BUDGETS.nextStrokeReadyP95,
  eraserFeedback: PERFORMANCE_BUDGETS.eraserFeedbackP95,
  localPersist: PERFORMANCE_BUDGETS.localPersistP95,
  pageSwitch: PERFORMANCE_BUDGETS.pageSwitchP95,
  materialDrop: PERFORMANCE_BUDGETS.materialDropP95,
  assetSearch: PERFORMANCE_BUDGETS.assetSearchP95,
  focusRecovery: PERFORMANCE_BUDGETS.focusRecoveryP95,
  heatmapRender: PERFORMANCE_BUDGETS.heatmapRenderP95,
  focusAction: PERFORMANCE_BUDGETS.focusActionP95,
  focusTaskFilter: PERFORMANCE_BUDGETS.focusTaskFilterP95,
  focusHeatmap: PERFORMANCE_BUDGETS.focusHeatmapP95,
  focusHistory: PERFORMANCE_BUDGETS.focusHistoryP95,
  companionFeedback: PERFORMANCE_BUDGETS.companionFeedbackP95,
  readerLayout: PERFORMANCE_BUDGETS.readerLayoutP95,
  cutterFeedback: PERFORMANCE_BUDGETS.cutterFeedbackP95,
  cutterAutoscroll: PERFORMANCE_BUDGETS.cutterAutoscrollP95,
  cutterSave: PERFORMANCE_BUDGETS.cutterSaveP95,
});

function percentile(sorted, ratio) {
  if (!sorted.length) return 0;
  const index = Math.max(0, Math.ceil(sorted.length * ratio) - 1);
  return sorted[index];
}

function validateDuration(durationMs) {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) {
    throw new TypeError("Performance durations must be finite non-negative numbers");
  }
}

export function createPerformanceMonitor(options = {}) {
  const maxSamples = options.maxSamples ?? 120;
  if (!Number.isInteger(maxSamples) || maxSamples < 1) {
    throw new TypeError("maxSamples must be a positive integer");
  }

  const now = options.now || (() => performance.now());
  const onBudgetViolation = typeof options.onBudgetViolation === "function"
    ? options.onBudgetViolation
    : null;
  const samples = new Map();
  const subscribers = new Set();

  function snapshot(name) {
    const values = (samples.get(name) || [])
      .map((sample) => sample.durationMs)
      .sort((left, right) => left - right);
    const budgetMs = BUDGET_BY_MEASURE[name] ?? null;
    const p95 = percentile(values, 0.95);
    return Object.freeze({
      name,
      count: values.length,
      p50: percentile(values, 0.5),
      p95,
      max: values.at(-1) ?? 0,
      budgetMs,
      passes: budgetMs === null || p95 <= budgetMs,
    });
  }

  function notify(record) {
    subscribers.forEach((subscriber) => {
      try { subscriber(record); } catch (_) {}
    });
  }

  function record(name, durationMs, metadata = {}) {
    if (typeof name !== "string" || !name.trim()) {
      throw new TypeError("Performance measure names must be non-empty strings");
    }
    validateDuration(durationMs);
    if (metadata === null || typeof metadata !== "object" || Array.isArray(metadata)) {
      throw new TypeError("Performance metadata must be an object");
    }

    const frozenMetadata = Object.freeze({ ...metadata });
    const sample = Object.freeze({ durationMs, metadata: frozenMetadata });
    const bucket = samples.get(name) || [];
    bucket.push(sample);
    if (bucket.length > maxSamples) bucket.splice(0, bucket.length - maxSamples);
    samples.set(name, bucket);

    const publicRecord = Object.freeze({ name, durationMs, metadata: frozenMetadata });
    notify(publicRecord);
    const result = snapshot(name);
    if (!result.passes) onBudgetViolation?.(result);
    return publicRecord;
  }

  function start(name, metadata = {}) {
    const startedAt = now();
    let ended = false;
    let elapsed = 0;
    return Object.freeze({
      end() {
        if (ended) return elapsed;
        elapsed = now() - startedAt;
        ended = true;
        record(name, elapsed, metadata);
        return elapsed;
      },
    });
  }

  function subscribe(subscriber) {
    if (typeof subscriber !== "function") throw new TypeError("subscriber must be a function");
    subscribers.add(subscriber);
    return () => subscribers.delete(subscriber);
  }

  return Object.freeze({ record, snapshot, start, subscribe });
}
