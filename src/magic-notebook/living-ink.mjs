export const LIVING_INK_STATES = Object.freeze({
  IDLE: "IDLE",
  WRITING: "WRITING",
  WAITING: "WAITING",
  ABSORBING: "ABSORBING",
  THINKING: "THINKING",
  REVEALING: "REVEALING",
  DRAFT_READY: "DRAFT_READY",
  FAILED: "FAILED",
});

function clone(value) {
  if (value === undefined) return undefined;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function freeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(freeze);
  return Object.freeze(value);
}

function defaultClock() {
  return { now: () => performance.now(), setTimeout: globalThis.setTimeout.bind(globalThis), clearTimeout: globalThis.clearTimeout.bind(globalThis) };
}

export function createLivingInkController({
  requestAnswer,
  validateAnswer,
  placeAnswer,
  clock = defaultClock(),
  delays = {},
  reducedMotion = false,
  performanceTier = "normal",
} = {}) {
  if (typeof requestAnswer !== "function") throw new TypeError("requestAnswer is required");
  if (typeof validateAnswer !== "function") throw new TypeError("validateAnswer is required");
  if (typeof placeAnswer !== "function") throw new TypeError("placeAnswer is required");
  const timing = {
    waiting: Math.max(0, Number(delays.waiting ?? 1500)),
    absorbing: reducedMotion ? 0 : Math.max(0, Number(delays.absorbing ?? 450)),
    revealing: reducedMotion ? 0 : Math.max(0, Number(delays.revealing ?? 600)),
  };
  let state = LIVING_INK_STATES.IDLE;
  let context = null;
  let draft = null;
  let errors = [];
  let requestSerial = 0;
  let abortController = null;
  const timers = new Set();
  const committed = [];
  const discarded = [];
  const undoStack = [];
  const redoStack = [];
  const listeners = new Set();

  function snapshot() {
    return freeze({
      state,
      context: clone(context),
      draft: clone(draft),
      committed: clone(committed),
      discarded: clone(discarded),
      errors: clone(errors),
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      sourceInkOpacity: 1,
      sourceLayer: "above-answer",
      effectLayer: reducedMotion || performanceTier === "low" ? "static" : "animated-copy",
    });
  }

  function emit() {
    const value = snapshot();
    listeners.forEach((listener) => listener(value));
    return value;
  }

  function transition(next) {
    state = next;
    return emit();
  }

  function schedule(callback, delay) {
    let id;
    id = clock.setTimeout(() => {
      timers.delete(id);
      callback();
    }, delay);
    timers.add(id);
    return id;
  }

  function cancelPending() {
    requestSerial += 1;
    timers.forEach((id) => clock.clearTimeout(id));
    timers.clear();
    abortController?.abort();
    abortController = null;
  }

  function fail(nextErrors) {
    draft = null;
    errors = Array.isArray(nextErrors) && nextErrors.length ? clone(nextErrors) : [{ code: "answer-failed" }];
    transition(LIVING_INK_STATES.FAILED);
  }

  async function requestDraft(serial, requestContext) {
    if (serial !== requestSerial) return;
    transition(LIVING_INK_STATES.THINKING);
    const controller = new AbortController();
    abortController = controller;
    try {
      const rawAnswer = await requestAnswer(clone(requestContext), { signal: controller.signal, requestId: serial });
      if (controller.signal.aborted || serial !== requestSerial || requestContext.pageRevision !== context?.pageRevision) return;
      const validated = validateAnswer(rawAnswer);
      if (!validated?.ok) return fail(validated?.errors);
      const placement = placeAnswer({
        answer: validated.value,
        sourceBox: clone(requestContext.sourceBox),
        pageId: requestContext.pageId,
        pageRevision: requestContext.pageRevision,
      });
      if (!placement || placement.kind === "reject" || !placement.placement) return fail(placement?.errors || [{ code: "layout-failed" }]);
      draft = {
        id: `answer-${serial}`,
        pageId: requestContext.pageId,
        pageRevision: requestContext.pageRevision,
        sourceBox: clone(requestContext.sourceBox),
        answer: clone(validated.value),
        placement: clone(placement.placement),
        layoutKind: placement.kind,
        sourcePreserved: placement.sourcePreserved !== false,
      };
      errors = [];
      transition(LIVING_INK_STATES.REVEALING);
      schedule(() => {
        if (serial === requestSerial && draft?.id === `answer-${serial}`) transition(LIVING_INK_STATES.DRAFT_READY);
      }, timing.revealing);
    } catch (error) {
      if (controller.signal.aborted || serial !== requestSerial || error?.name === "AbortError") return;
      fail([{ code: "request-failed", message: String(error?.message || "答案请求失败") }]);
    } finally {
      if (abortController === controller) abortController = null;
    }
  }

  function historyState() {
    return freeze({ state, draft: clone(draft), committed: clone(committed), discarded: clone(discarded), errors: clone(errors) });
  }

  function restore(record) {
    state = record.state;
    draft = clone(record.draft);
    committed.splice(0, committed.length, ...clone(record.committed));
    discarded.splice(0, discarded.length, ...clone(record.discarded));
    errors = clone(record.errors);
    return emit();
  }

  function recordOutcome(kind) {
    if (state !== LIVING_INK_STATES.DRAFT_READY || !draft) throw new Error("an answer draft is required");
    const before = historyState();
    const value = clone(draft);
    if (kind === "confirm") committed.push(value);
    else discarded.push(value);
    draft = null;
    errors = [];
    state = LIVING_INK_STATES.IDLE;
    const after = historyState();
    undoStack.push(freeze({ kind, before, after }));
    redoStack.length = 0;
    return emit();
  }

  return Object.freeze({
    snapshot,
    subscribe(listener) {
      if (typeof listener !== "function") throw new TypeError("listener must be a function");
      listeners.add(listener);
      listener(snapshot());
      return () => listeners.delete(listener);
    },
    beginWriting({ pageId, pageRevision } = {}) {
      cancelPending();
      context = { pageId: String(pageId || ""), pageRevision: Number(pageRevision) || 0 };
      draft = null;
      errors = [];
      return transition(LIVING_INK_STATES.WRITING);
    },
    endWriting(payload = {}) {
      if (state !== LIVING_INK_STATES.WRITING) throw new Error("writing must begin before it can end");
      context = { ...context, ...clone(payload) };
      const serial = requestSerial;
      transition(LIVING_INK_STATES.WAITING);
      schedule(() => {
        if (serial !== requestSerial) return;
        transition(LIVING_INK_STATES.ABSORBING);
        schedule(() => void requestDraft(serial, clone(context)), timing.absorbing);
      }, timing.waiting);
      return snapshot();
    },
    cancel() {
      cancelPending();
      draft = null;
      errors = [];
      return transition(LIVING_INK_STATES.IDLE);
    },
    retry() {
      if (state !== LIVING_INK_STATES.FAILED || !context) throw new Error("only a failed request can retry");
      const retryContext = clone(context);
      errors = [];
      const serial = requestSerial;
      transition(LIVING_INK_STATES.ABSORBING);
      schedule(() => void requestDraft(serial, retryContext), timing.absorbing);
      return snapshot();
    },
    confirm: () => recordOutcome("confirm"),
    discard: () => recordOutcome("discard"),
    undo() {
      const entry = undoStack.pop();
      if (!entry) return snapshot();
      redoStack.push(entry);
      return restore(entry.before);
    },
    redo() {
      const entry = redoStack.pop();
      if (!entry) return snapshot();
      undoStack.push(entry);
      return restore(entry.after);
    },
    destroy() {
      cancelPending();
      listeners.clear();
      state = LIVING_INK_STATES.IDLE;
    },
  });
}
