const AUTH_SESSION_KEY = "mathStudySession";
const MATERIALS_KEY = "mathStudySubmittedMaterials";
const SITE_CONFIG = window.SHULI_SITE_CONFIG || {};
const USE_API = SITE_CONFIG.useApi === true;
const API_BASE = String(SITE_CONFIG.apiBase || "").replace(/\/$/, "");

const els = {
  gate: document.querySelector("#materialSubmitGate"),
  app: document.querySelector("#materialSubmitApp"),
  user: document.querySelector("#materialSubmitUser"),
  form: document.querySelector("#materialSubmissionForm"),
  id: document.querySelector("#materialSubmissionId"),
  title: document.querySelector("#materialTitleInput"),
  author: document.querySelector("#materialAuthorInput"),
  track: document.querySelector("#materialTrackInput"),
  course: document.querySelector("#materialCourseInput"),
  chapter: document.querySelector("#materialChapterInput"),
  book: document.querySelector("#materialBookInput"),
  order: document.querySelector("#materialOrderInput"),
  type: document.querySelector("#materialTypeInput"),
  source: document.querySelector("#materialSourceInput"),
  editorial: document.querySelector("#materialEditorialInput"),
  tags: document.querySelector("#materialTagsInput"),
  summary: document.querySelector("#materialSummaryInput"),
  content: document.querySelector("#materialContentInput"),
  status: document.querySelector("#materialSubmissionStatus"),
  cancelEdit: document.querySelector("#cancelMaterialEdit"),
  reviewPanel: document.querySelector("#materialReviewPanel"),
  reviewList: document.querySelector("#materialReviewList"),
  reviewCount: document.querySelector("#materialReviewCount"),
};

const state = {
  user: loadSession(),
  materials: [],
};

function loadSession() {
  try {
    return JSON.parse(localStorage.getItem(AUTH_SESSION_KEY));
  } catch {
    return null;
  }
}

function isLoggedIn() {
  return Boolean(state.user?.email);
}

function isAdmin() {
  return state.user?.role === "admin";
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttribute(value) {
  return escapeHtml(value).replace(/"/g, "&quot;");
}

function plainText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function parseTags(value) {
  return String(value || "")
    .split(/[,，、\s]+/)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 8);
}

function setStatus(message, type = "neutral") {
  if (!els.status) return;
  els.status.textContent = message;
  els.status.dataset.type = type;
  els.status.classList.toggle("obs-error", type === "error");
}

function materialStatusLabel(status) {
  return {
    pending: "待审核",
    approved: "已公开",
    rejected: "已退回",
    hidden: "已隐藏",
  }[status] || "待审核";
}

async function apiRequest(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method || "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${state.user?.token || ""}`,
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) throw new Error(data.error || "请求失败。");
  return data;
}

function loadLocalMaterials() {
  try {
    return JSON.parse(localStorage.getItem(MATERIALS_KEY)) || [];
  } catch {
    return [];
  }
}

function saveLocalMaterials(next) {
  state.materials = next;
  localStorage.setItem(MATERIALS_KEY, JSON.stringify(next));
}

async function refreshMaterials() {
  if (!isLoggedIn()) {
    state.materials = [];
    return;
  }
  if (USE_API) {
    const data = await apiRequest("/api/materials");
    state.materials = data.materials || [];
    return;
  }
  state.materials = loadLocalMaterials();
}

function normalizeMaterialInput() {
  return {
    title: plainText(els.title.value),
    authorName: plainText(els.author.value),
    track: els.track.value || "undergraduate",
    course: plainText(els.course.value),
    chapter: plainText(els.chapter.value) || "综合",
    book: plainText(els.book.value),
    order: Number(els.order.value || 0),
    type: plainText(els.type.value) || "Markdown 笔记",
    sourceAttribution: plainText(els.source.value),
    editorialStatus: els.editorial.value || "draft",
    tags: parseTags(els.tags.value),
    summary: plainText(els.summary.value),
    content: String(els.content.value || "").trim(),
  };
}

function clearForm() {
  els.id.value = "";
  els.form.reset();
  els.cancelEdit.hidden = true;
}

function fillForm(material) {
  if (!material) return;
  els.id.value = material.id || "";
  els.title.value = material.title || "";
  els.author.value = material.authorName || "";
  els.track.value = material.track || "undergraduate";
  els.course.value = material.course || "";
  els.chapter.value = material.chapter || "综合";
  els.book.value = material.book || "";
  els.order.value = material.order ?? 0;
  els.type.value = material.type || "Markdown 笔记";
  els.source.value = material.sourceAttribution || "";
  els.editorial.value = material.editorialStatus || "draft";
  els.tags.value = (material.tags || []).join(", ");
  els.summary.value = material.summary || "";
  els.content.value = material.content || "";
  els.cancelEdit.hidden = false;
  setStatus("正在编辑投稿，保存后会重新进入审核。", "neutral");
}

function renderTags(tags = []) {
  return tags.map((tag) => `<span class="material-tag">${escapeHtml(tag)}</span>`).join("");
}

function renderReviewPanel() {
  if (!els.reviewPanel || !els.reviewList) return;
  els.reviewPanel.hidden = !isAdmin();
  if (!isAdmin()) return;

  const pending = state.materials.filter((material) => material.status === "pending");
  els.reviewCount.textContent = `${pending.length} 份`;
  els.reviewList.innerHTML = pending.length
    ? pending
        .map(
          (material) => `
            <article class="material-review-card">
              <span class="post-meta">${escapeHtml(material.track)} · ${escapeHtml(material.course)} · ${escapeHtml(material.authorEmail)}</span>
              <h3>${escapeHtml(material.title)}</h3>
              <p>${escapeHtml(material.summary)}</p>
              <div class="material-tag-row">${renderTags(material.tags || [])}</div>
              <div class="card-actions">
                <a class="button ghost small" href="material-reader.html?id=${encodeURIComponent(material.id)}" target="_blank" rel="noopener">阅读预览</a>
                <a class="button ghost small" href="material-submit.html?id=${encodeURIComponent(material.id)}">编辑</a>
                <button class="button primary small" type="button" data-material-review="approved" data-material-id="${escapeAttribute(material.id)}">通过</button>
                <button class="button ghost small" type="button" data-material-review="rejected" data-material-id="${escapeAttribute(material.id)}">退回</button>
                <button class="button ghost small" type="button" data-material-review="hidden" data-material-id="${escapeAttribute(material.id)}">隐藏</button>
              </div>
            </article>
          `,
        )
        .join("")
    : `<div class="empty-state material-empty obs-empty"><div><h2>暂无待审资料</h2></div></div>`;

  document.querySelectorAll("[data-material-review]").forEach((button) => {
    button.addEventListener("click", () => reviewMaterial(button.dataset.materialId, button.dataset.materialReview));
  });
}

async function submitMaterial(event) {
  event.preventDefault();
  if (materialImportQueue.length) {
    setStatus("当前有章节导入队列，请使用“整批保存待审稿”，或清空队列后单篇提交。", "error");
    return;
  }
  if (!isLoggedIn()) {
    setStatus("请先登录后再投稿。", "error");
    return;
  }

  const material = normalizeMaterialInput();
  if (material.title.length < 4 || material.summary.length < 8 || !material.course || !material.authorName || material.content.length < 20) {
    setStatus("请完整填写标题、作者、课程、摘要和至少 20 字内容。", "error");
    return;
  }

  const editingId = els.id.value || "";
  if (USE_API) {
    try {
      const path = editingId ? `/api/materials/${encodeURIComponent(editingId)}` : "/api/materials";
      const result = await apiRequest(path, { method: editingId ? "PUT" : "POST", body: { material } });
      state.materials = [result.material, ...state.materials.filter((item) => item.id !== result.material.id)];
      clearForm();
      renderReviewPanel();
      setStatus(editingId ? "修改已提交，等待审核。" : "投稿已提交，等待审核。", "success");
    } catch (error) {
      setStatus(error.message || "投稿失败。", "error");
    }
    return;
  }

  const now = new Date().toISOString();
  const existing = state.materials.find((item) => item.id === editingId);
  const nextMaterial = {
    ...(existing || {}),
    ...material,
    id: editingId || `material-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    authorEmail: existing?.authorEmail || state.user.email,
    authorRole: existing?.authorRole || state.user.role || "user",
    status: "pending",
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    reviewedAt: existing?.reviewedAt || null,
    reviewerEmail: existing?.reviewerEmail || null,
    rejectReason: "",
  };
  saveLocalMaterials([nextMaterial, ...state.materials.filter((item) => item.id !== nextMaterial.id)]);
  clearForm();
  renderReviewPanel();
  setStatus(editingId ? "本地修改已提交，等待审核。" : "本地投稿已提交，等待审核。", "success");
}

async function reviewMaterial(id, status) {
  if (!isAdmin()) return;
  if (USE_API) {
    try {
      const result = await apiRequest(`/api/materials/${encodeURIComponent(id)}`, { method: "PATCH", body: { status } });
      state.materials = state.materials.map((item) => (item.id === id ? result.material : item));
    } catch (error) {
      setStatus(error.message || "审核失败。", "error");
      return;
    }
  } else {
    const now = new Date().toISOString();
    saveLocalMaterials(
      state.materials.map((item) =>
        item.id === id ? { ...item, status, reviewedAt: now, reviewerEmail: state.user.email, updatedAt: now } : item,
      ),
    );
  }
  renderReviewPanel();
}

async function init() {
  const loggedIn = isLoggedIn();
  els.gate.hidden = loggedIn;
  els.app.hidden = !loggedIn;
  els.user.textContent = loggedIn ? state.user.email : "未登录";
  if (!loggedIn) return;
  setupMaterialFileImport();

  try {
    await refreshMaterials();
    renderReviewPanel();
    const editingId = new URLSearchParams(location.search).get("id");
    if (editingId) {
      const material = state.materials.find((item) => item.id === editingId && (isAdmin() || item.authorEmail === state.user.email));
      fillForm(material);
      if (!material) setStatus("没有找到可编辑的投稿。", "error");
    }
  } catch (error) {
    setStatus(error.message || "资料加载失败。", "error");
  }

  els.form.addEventListener("submit", submitMaterial);
  els.cancelEdit.addEventListener("click", () => {
    clearForm();
    history.replaceState(null, "", "material-submit.html");
    setStatus("已取消编辑。", "neutral");
  });
}

let materialImportQueue = [];
let selectedImportIndex = -1;

function setupMaterialFileImport() {
  const panel = document.querySelector("#materialFileImport");
  if (!panel) return;
  panel.hidden = !isAdmin();
  if (!isAdmin()) return;
  const files = document.querySelector("#materialFilesInput");
  const queue = document.querySelector("#materialImportQueue");
  const save = document.querySelector("#saveMaterialDraft");
  const submit = document.querySelector("#submitMaterialBatch");
  const clear = document.querySelector("#clearMaterialBatch");
  const status = document.querySelector("#materialImportStatus");
  const results = document.querySelector("#materialImportResults");
  const capture = () => {
    if (selectedImportIndex >= 0 && materialImportQueue[selectedImportIndex]) {
      materialImportQueue[selectedImportIndex] = { ...materialImportQueue[selectedImportIndex], ...normalizeMaterialInput() };
    }
  };
  const render = () => {
    queue.innerHTML = materialImportQueue.map((draft, index) => `<button type="button" data-import-index="${index}" aria-pressed="${index === selectedImportIndex}">${escapeHtml(draft.title)}<small>${escapeHtml(draft.course || "请填写课程")} · ${escapeHtml(draft.chapter)} · ${escapeHtml(draft.order)}</small></button>`).join("");
    save.disabled = submit.disabled = clear.disabled = !materialImportQueue.length;
  };
  queue.addEventListener("click", event => {
    const button = event.target.closest("[data-import-index]");
    if (!button) return;
    capture();
    selectedImportIndex = Number(button.dataset.importIndex);
    fillForm(materialImportQueue[selectedImportIndex]);
    els.cancelEdit.hidden = true;
    render();
    status.textContent = "修改下方字段会保留到选中章节；切换章节时自动暂存。";
  });
  files.addEventListener("change", async () => {
    try {
      if (!files.files.length) return;
      if (files.files.length > 26) throw new Error("一次最多选择 26 个章节文件。");
      const { parseMaterialFile } = await import("./src/materials/import-draft.mjs");
      const defaults = { ...normalizeMaterialInput(), authorName: els.author.value.trim() || `${state.user.email}（整理）` };
      const drafts = [];
      for (const file of files.files) {
        if (file.size > 1024 * 1024) throw new Error(`${file.name} 超过 1 MiB，请先拆成阅读单元。`);
        drafts.push(parseMaterialFile({ name: file.name, text: await file.text() }, defaults));
      }
      materialImportQueue = drafts;
      selectedImportIndex = 0;
      fillForm(drafts[0]);
      els.cancelEdit.hidden = true;
      results.replaceChildren();
      render();
      status.textContent = `已读取 ${drafts.length} 个章节。请逐个检查课程、章节、排序和正文；尚未上传。`;
    } catch (error) {
      status.textContent = error.message || "文件读取失败，原队列未改变。";
    } finally { files.value = ""; }
  });
  save.addEventListener("click", () => { capture(); render(); status.textContent = "选中章节已暂存到本次导入队列，尚未上传。"; });
  clear.addEventListener("click", () => {
    materialImportQueue = []; selectedImportIndex = -1; clearForm(); render();
    status.textContent = "已清空本次未提交队列，服务器资料未改变。";
  });
  submit.addEventListener("click", async () => {
    capture();
    if (!materialImportQueue.length) return;
    if (!USE_API) { status.textContent = "当前是离线预览，不能提交服务器审核；队列仍保留。"; return; }
    for (const draft of materialImportQueue) {
      if (draft.title.length < 4 || draft.summary.length < 8 || !draft.course || !draft.authorName || draft.content.length < 20) {
        status.textContent = `“${draft.title}”缺少完整标题、课程、作者、摘要或正文，请选中它补充。`; return;
      }
    }
    if (new TextEncoder().encode(JSON.stringify({ materials: materialImportQueue })).length > 4 * 1024 * 1024) {
      status.textContent = "本批超过 4 MiB，请减少文件数量分批导入。"; return;
    }
    els.form.inert = true;
    els.form.setAttribute("aria-busy", "true");
    status.textContent = "正在保存整批待审稿，请勿关闭页面……";
    try {
      const result = await apiRequest("/api/admin/materials/import", { method: "POST", body: { materials: materialImportQueue } });
      const returned = new Map(result.materials.map(item => [item.id, item]));
      state.materials = [...returned.values(), ...state.materials.filter(item => !returned.has(item.id))];
      results.innerHTML = [...returned.values()].map(item => `<a href="material-reader.html?id=${encodeURIComponent(item.id)}" target="_blank" rel="noopener">阅读预览 · ${escapeHtml(item.title)}（${escapeHtml(materialStatusLabel(item.status))}）</a>`).join("");
      materialImportQueue = []; selectedImportIndex = -1; clearForm(); render(); renderReviewPanel();
      status.textContent = `新建 ${result.createdCount} 篇待审稿，${result.existingCount} 篇已存在未重复创建。请阅读预览后再审核。`;
    } catch (error) {
      status.textContent = `${error.message || "保存失败"}；队列已保留。相同内容重试不会重复创建。`;
    } finally {
      els.form.inert = false;
      els.form.removeAttribute("aria-busy");
    }
  });
}

init();
