function readSession(storage = globalThis.localStorage) {
  try { return JSON.parse(storage?.getItem("mathStudySession") || "null"); } catch { return null; }
}

export function createMagicNotebookApi({ fetchImpl = globalThis.fetch?.bind(globalThis), storage = globalThis.localStorage } = {}) {
  if (typeof fetchImpl !== "function") throw new TypeError("fetch is required");
  async function request(path, options = {}) {
    const session = readSession(storage);
    const headers = new Headers(options.headers || {});
    if (session?.token) headers.set("Authorization", `Bearer ${session.token}`);
    if (options.body && !(options.body instanceof FormData)) headers.set("Content-Type", "application/json");
    const response = await fetchImpl(path, { ...options, headers });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload?.error || `请求失败（${response.status}）`);
    return payload;
  }
  return Object.freeze({
    listNotebooks: () => request("/api/magic-notebooks"),
    createNotebook: (input) => request("/api/magic-notebooks", { method: "POST", body: JSON.stringify(input) }),
    loadNotebook: (id) => request(`/api/magic-notebooks/${encodeURIComponent(id)}`),
    saveTransaction: (id, transaction) => request(`/api/magic-notebooks/${encodeURIComponent(id)}/transactions`, { method: "POST", body: JSON.stringify(transaction) }),
    saveTransactionBatch: (id, payload) => request(`/api/magic-notebooks/${encodeURIComponent(id)}/transaction-batches`, { method: "POST", body: JSON.stringify(payload) }),
    requestAnswer: (id, input, { signal } = {}) => request(`/api/magic-notebooks/${encodeURIComponent(id)}/answers`, { method: "POST", body: JSON.stringify(input), signal }),
  });
}
