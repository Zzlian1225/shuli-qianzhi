(() => {
const AUTH_SESSION_KEY = "mathStudySession";
const LOCAL_BOUNTIES_KEY = "mathStudyBounties";
const SITE_CONFIG = window.SHULI_SITE_CONFIG || {};
const USE_API = SITE_CONFIG.useApi === true;
const API_BASE = String(SITE_CONFIG.apiBase || "").replace(/\/$/, "");

const els = {
  accountLink: document.querySelector("#bountyAccountLink"),
  gate: document.querySelector("#bountyGate"),
  app: document.querySelector("#bountyApp"),
  form: document.querySelector("#bountyForm"),
  userLabel: document.querySelector("#bountyUserLabel"),
  title: document.querySelector("#bountyTitleInput"),
  course: document.querySelector("#bountyCourseInput"),
  reward: document.querySelector("#bountyRewardInput"),
  content: document.querySelector("#bountyContentInput"),
  image: document.querySelector("#bountyImageInput"),
  preview: document.querySelector("#bountyImagePreview"),
  status: document.querySelector("#bountyStatus"),
  count: document.querySelector("#bountyCount"),
  list: document.querySelector("#bountyList"),
  search: document.querySelector("#bountySearch"),
  filter: document.querySelector("#bountyFilter"),
};

const CATEGORIES = ["思路提示", "完整解答", "证明推导", "纠错答疑", "资料求助", "其他"];
const SUBJECTS = ["数学分析", "高等代数", "解析几何", "高等数学", "线性代数", "概率论与数理统计", "数据分析", "数值分析", "复变函数", "实变函数"];
const PAGE_SIZE = 15;
const compact = window.matchMedia("(max-width: 860px)");
const layoutKey = "shuliBountySidebar";
const byId = name => document.getElementById("bounty" + name);
const ui = Object.fromEntries([
  "CategoryInput", "Courses", "Composer", "Cancel", "NavToggle", "Dock", "Nav", "Categories", "Subjects",
  "Sort", "Scope", "Reset", "Feedback", "Pages", "Page", "Previous", "Next", "Drawer", "DrawerBody",
  "DrawerReset", "Dismiss", "Apply", "Zoom",
].map(name => [name, byId(name)]));

const icons = {
  全部悬赏: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  思路提示: "M9 17c0-3-4-4-4-8a7 7 0 1 1 14 0c0 4-4 5-4 8zM9 21h6M12 17v-5l-2-2m2 2 2-2",
  完整解答: "M5 3h14v18H5zM9 8h6M9 12h6M9 16h3",
  证明推导: "M3 19 12 4l9 15ZM8 19a5 5 0 0 0-2.5-4.3M12 4v15",
  纠错答疑: "M9 3H4v18h16v-8M9 15l1-4 9-9 3 3-9 9zM16 5l3 3",
  资料求助: "M12 6C9 4 6 4 2 4v14c4 0 7 0 10 2 3-2 6-2 10-2V4c-4 0-7 0-10 2v14",
  其他: "M4 6h16v12H4zM8 12h.5M12 12h.5M16 12h.5",
  photo: "M3 4h18v16H3zM3 17l5-5 4 4 4-5 5 6M9 8h.1",
  down: "m6 9 6 6 6-6",
  answer: "M4 4h16v12H10l-5 4v-4H4zM8 9h8",
};

function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[name]}"/></svg>`;
}

// Legacy posts keep their original text and are classified for browsing only.
function categoryOf(item) {
  if (CATEGORIES.includes(item.category)) return item.category;
  const hints = [item.reward === "求完整思路" ? "" : item.reward, item.title, item.content];
  for (const text of hints) {
    if (/教材|资料|课件|讲义|书单/.test(text)) return "资料求助";
    if (/纠错|哪里错|订正|检查|核对|答疑/.test(text)) return "纠错答疑";
    if (/证明|推导|求证|论证/.test(text)) return "证明推导";
    if (/完整|详解|步骤|解答|求解/.test(text)) return "完整解答";
    if (/思路|切入|提示|启发/.test(text)) return "思路提示";
  }
  return item.reward === "求完整思路" ? "完整解答" : "其他";
}

const normalized = value => String(value ?? "").normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
const subjectOf = item => String(item.course || "").trim() || "未分类";
const mine = item => item.isMine ?? (item.authorEmail === state.user?.email);
const answerCount = item => item.answerCount ?? item.answers?.length ?? 0;
const rowKey = item => String(item.id);
const nickname = item => mine(item) ? "我" : item.nickname || window.ShuliCommunityReviews?.stableCommunityNickname?.(item.authorEmail) || "同学";

function sidebarPreference() {
  try { return localStorage.getItem(layoutKey) !== "collapsed"; } catch { return true; }
}

const state = {
  category: "", course: "", page: 1, request: 0, sidebar: sidebarPreference(),
  user: loadSession(),
  bounties: [],
  imageData: "",
  rowUi: new Map(),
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

function syncSession() {
  state.user = loadSession();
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

function renderMathHtml(value) {
  // Preserve math boundaries and TeX line breaks in multi-line formulas.
  return escapeHtml(value).replace(/\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|\n{2,}|\n/g, token => {
    if (token.startsWith("$$")) return '<span class="math-block">' + token + '</span>';
    if (token.startsWith("$")) return '<span class="formula">' + token + '</span>';
    return token.length === 1 ? "<br />" : "</p><p>";
  });
}

function scheduleMathTypeset(root = document.body) {
  const runMathJax = () => {
    if (window.typesetSiteMath) {
      return window.typesetSiteMath(root);
    }
    if (window.MathJax?.typesetPromise) {
      if (window.MathJax.typesetClear) window.MathJax.typesetClear([root]);
      return window.MathJax.typesetPromise([root]);
    }
    return null;
  };

  const promise = runMathJax();
  if (promise) {
    promise
      .then(() => document.body.classList.add("math-ready"))
      .catch(() => {
        if (window.renderMathFallback) window.renderMathFallback(root);
      });
    return;
  }

  window.setTimeout(() => {
    if (root.querySelector("mjx-container") || document.body.classList.contains("math-ready")) return;
    const delayedPromise = runMathJax();
    if (delayedPromise) {
      delayedPromise
        .then(() => document.body.classList.add("math-ready"))
        .catch(() => {
          if (window.renderMathFallback) window.renderMathFallback(root);
        });
      return;
    }
    if (window.renderMathFallback) window.renderMathFallback(root);
  }, 1400);
}

function formatDateTime(value) {
  if (!value) return "";
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function setStatus(message, type = "neutral") {
  const status = ui.Composer.open ? els.status : ui.Feedback;
  status.textContent = message;
  status.hidden = !message;
  status.dataset.type = type;
  status.classList.toggle("obs-error", type === "error");
}

async function apiRequest(path, options = {}) {
  const token = state.user?.token;
  const response = await fetch(`${API_BASE}${path}?view=board`, {
    cache: "no-store",
    method: options.method || "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${state.user?.token || ""}`,
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (token !== state.user?.token) throw new Error("账号已切换，请重新加载。");
  if (!response.ok) throw new Error(data.error || "请求失败。");
  return data;
}

function loadLocalBounties() {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_BOUNTIES_KEY)) || [];
  } catch {
    return [];
  }
}

function saveLocalBounties(next) {
  state.bounties = next;
  localStorage.setItem(LOCAL_BOUNTIES_KEY, JSON.stringify(next));
}

async function refreshBounties() {
  const previous = state.user?.email;
  syncSession();
  const ticket = ++state.request;
  if (previous !== state.user?.email) {
    state.rowUi.clear();
    state.bounties = [];
    window.MathJax?.typesetClear?.([els.list]);
    els.list.replaceChildren();
    ui.Subjects.replaceChildren();
    ui.Courses.replaceChildren();
    ui.Scope.textContent = "";
    ui.Composer.open = false;
    ui.Drawer.close();
    ui.Zoom.close();
    clearForm();
    resetFilters();
    setStatus("");
  }
  state.loading = false;
  state.error = "";
  if (!isLoggedIn()) { render(); return; }
  // The app shell also loads this script on unrelated pages.
  if (byId("View") && !byId("View").classList.contains("is-active")) return;
  if (USE_API) {
    state.loading = true;
    state.bounties = [];
    render();
    try {
      const data = await apiRequest("/api/bounties");
      if (ticket !== state.request) return;
      state.bounties = data.bounties || [];
    } catch (error) {
      if (ticket !== state.request) return;
      state.error = error.message || "悬赏列表加载失败。";
      state.bounties = [];
    } finally {
      if (ticket === state.request) state.loading = false;
    }
  } else {
    state.bounties = loadLocalBounties();
  }
  render();
}


function statusLabel(status) {
  return {
    open: "求解中",
    answered: "已解决",
    hidden: "已隐藏",
  }[status] || "求解中";
}

function canAcceptAnswer(item) {
  return isAdmin() || mine(item);
}

function renderBountyAnswers(item) {
  const answers = Array.isArray(item.answers) ? item.answers : [];
  const acceptedAnswerId = item.acceptedAnswerId || "";
  const answerList = answers.length
    ? answers
        .map((answer) => {
          const accepted = acceptedAnswerId === answer.id || Boolean(answer.acceptedAt);
          return `
            <article class="bounty-answer ${accepted ? "is-accepted" : ""}">
              <div class="bounty-answer-head">
                <strong>${accepted ? "已采纳解答" : "同学解答"}</strong>
                <span>${escapeHtml(nickname(answer))} · ${formatDateTime(answer.createdAt)}</span>
              </div>
              <div class="bounty-content"><p>${renderMathHtml(answer.content || "")}</p></div>
              ${
                canAcceptAnswer(item) && !accepted
                  ? `<button class="button primary small" type="button" data-bounty-accept="${escapeAttribute(answer.id)}" data-bounty-id="${escapeAttribute(item.id)}">采纳这条解答</button>`
                  : ""
              }
            </article>
          `;
        })
        .join("")
    : `<div class="bounty-answer-empty">还没有解答，可以写下你的思路。</div>`;

  return `
    <section class="bounty-answer-section" aria-label="悬赏解答">
      <div class="import-title">
        <strong>解答区</strong>
        <span>${answers.length} 条</span>
      </div>
      <div class="bounty-answer-list">${answerList}</div>
      <form class="bounty-answer-form" data-bounty-answer-form="${escapeAttribute(item.id)}">
        <label>
          写下你的解答
          <textarea rows="4" placeholder="可以写完整证明，也可以先给关键思路。支持 LaTeX，如 $\\int_E f$。" required></textarea>
        </label>
        <button class="button ghost small" type="submit">提交解答</button>
      </form>
    </section>
  `;
}

function renderDetail(item) {
  const id = escapeAttribute(item.id);
  const adminActions = isAdmin()
    ? `<div class="bounty-actions">
        <button class="button ghost small" type="button" data-bounty-status="open" data-bounty-id="${id}">设为求解中</button>
        <button class="button primary small" type="button" data-bounty-status="answered" data-bounty-id="${id}">标记已解决</button>
        <button class="button ghost small" type="button" data-bounty-status="hidden" data-bounty-id="${id}">隐藏</button>
      </div>`
    : "";
  const photo = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(item.imageData || "");
  return `<div class="bounty-detail">
    <div class="bounty-content"><p>${renderMathHtml(item.content || "")}</p></div>
    ${photo ? `<button type="button" class="bounty-photo" aria-label="放大题目图片"><img class="bounty-card-image" src="${item.imageData}" alt="悬赏题目图片"><span>查看大图</span></button>` : ""}
    <div class="discussion-meta"><span>${escapeHtml(nickname(item))}</span><span>${formatDateTime(item.createdAt)}</span></div>
    ${renderBountyAnswers(item)}
    ${adminActions}
  </div>`;
}

function renderBountyCard({ item, category, course }) {
  const expanded = state.rowUi.get(rowKey(item))?.open;
  const image = item.hasImage || item.imageData;
  const reward = item.reward && item.reward !== category && item.reward !== "求完整思路";
  return `<article class="bounty-card" data-bounty-row="${escapeAttribute(item.id)}">
    <details class="bounty-entry" ${expanded ? "open" : ""}>
      <summary class="bounty-row">
        <span class="bounty-copy">
          <span class="bounty-title">${image ? '<span class="bounty-attachment" aria-label="有题图" role="img">'+icon("photo")+'</span>' : ""}<strong>${escapeHtml(item.title)}</strong></span>
          <span class="bounty-meta"><span>${escapeHtml(course)}</span><span>${category}</span>${reward ? "<span>"+escapeHtml(item.reward)+"</span>" : ""}</span>
        </span>
        <span class="bounty-state ${item.status === "answered" ? "solved" : ""}">${statusLabel(item.status)}</span>
        <span class="bounty-replies">${icon("answer")}${answerCount(item)}<span class="visually-hidden"> 条解答</span></span>
        <span class="bounty-chevron">${icon("down")}</span>
      </summary>
      <div class="bounty-body-slot"></div>
    </details>
  </article>`;
}

async function showDetail(entry, item) {
  const slot = entry.querySelector(".bounty-body-slot");
  if (!entry.open || slot.childElementCount) return;
  if (USE_API && !Array.isArray(item.answers)) {
    slot.innerHTML = '<p class="bounty-message" role="status">正在加载题目…</p>';
    try {
      const data = await apiRequest("/api/bounties/" + encodeURIComponent(item.id));
      if (!entry.isConnected) return;
      Object.assign(item, data.bounty);
    } catch {
      if (entry.isConnected) slot.innerHTML = '<p class="bounty-message">暂时无法加载详情。<button type="button" class="bounty-link" data-detail-retry>重试</button></p>';
      return;
    }
  }
  slot.innerHTML = renderDetail(item);
  const form = slot.querySelector("form");
  form.querySelector("textarea").value = state.rowUi.get(rowKey(item))?.answer || "";
  form.addEventListener("submit", submitBountyAnswer);
  scheduleMathTypeset(slot);
}

function rememberRows() {
  for (const row of els.list.querySelectorAll("[data-bounty-row]")) {
    const key = row.dataset.bountyRow;
    const open = row.querySelector("details").open;
    const answer = row.querySelector("textarea")?.value ?? state.rowUi.get(key)?.answer ?? "";
    if (open || answer) state.rowUi.set(key, { open, answer });
    else state.rowUi.delete(key);
  }
}

function scopeButtons(host, labels, selected, rows, key) {
  const totals = new Map();
  for (const row of rows) totals.set(row[key], (totals.get(row[key]) || 0) + 1);
  // Keep keyboard focus and scroll position while changing counts.
  const names = ["", ...labels];
  if (host.childElementCount !== names.length || names.some((name,i) => host.children[i].dataset[key] !== name)) {
    host.innerHTML = names.map(name => {
      const label = name || (key === "course" ? "全部课程" : "全部悬赏");
      return `<button type="button" data-${key}="${escapeAttribute(name)}">${key === "category" ? icon(label) : ""}<span>${escapeHtml(label)}</span><small></small></button>`;
    }).join("");
  }
  for (const button of host.children) {
    const name = button.dataset[key];
    button.setAttribute("aria-pressed", String(name === selected));
    button.querySelector("small").textContent = name ? totals.get(name) || 0 : rows.length;
  }
}

function filteredRows() {
  const terms = normalized(els.search.value).split(" ").filter(Boolean);
  const filter = els.filter.value;
  const all = state.bounties.filter(item => item.status !== "hidden" || isAdmin())
    .map(item => ({ item, category: categoryOf(item), course: subjectOf(item) }));
  const courses = [...new Set(all.map(row => row.course))].sort((a,b) => a.localeCompare(b,"zh-CN"));
  if (!state.loading && !state.error && !courses.includes(state.course)) state.course = "";
  const rows = all.filter(({item,category,course}) => {
    if (filter === "mine" && !mine(item)) return false;
    if (["open","answered"].includes(filter) && item.status !== filter) return false;
    if (filter === "unanswered" && (answerCount(item) || item.status !== "open")) return false;
    if (!terms.length) return true;
    const haystack = normalized([item.title, course, category, item.reward, item.content].join(" "));
    return terms.every(term => haystack.includes(term));
  });
  const matchesCourse = row => !state.course || row.course === state.course;
  const matchesCategory = row => !state.category || row.category === state.category;
  scopeButtons(ui.Categories, CATEGORIES, state.category, rows.filter(matchesCourse), "category");
  scopeButtons(ui.Subjects, courses, state.course, rows.filter(matchesCategory), "course");
  const names = [...new Set([...courses, ...SUBJECTS])];
  ui.Courses.innerHTML = names.map(name => `<option value="${escapeAttribute(name)}"></option>`).join("");
  const visible = rows.filter(row => matchesCategory(row) && matchesCourse(row));
  const stamp = item => ui.Sort.value === "active"
    ? Math.max(...[item.updatedAt, item.reviewedAt, item.createdAt].map(date => Date.parse(date) || 0))
    : Date.parse(item.createdAt) || 0;
  visible.sort(({item:a},{item:b}) =>
    (ui.Sort.value === "answers" && answerCount(b) - answerCount(a)) || stamp(b) - stamp(a));
  ui.Scope.textContent = [state.category, state.course].filter(Boolean).join(" · ") || "全部悬赏";
  ui.Reset.hidden = !terms.length && !state.course && !state.category && filter === "all";
  els.count.textContent = visible.length + " 条";
  ui.Apply.textContent = "查看 " + visible.length + " 条结果";
  return { visible, total: all.length };
}

function render() {
  const loggedIn = isLoggedIn();
  els.gate.hidden = loggedIn;
  els.app.hidden = !loggedIn;
  if (els.accountLink) els.accountLink.textContent = loggedIn ? state.user.email.split("@")[0] : "登录";
  els.userLabel.textContent = loggedIn ? state.user.email.split("@")[0] : "";
  if (!loggedIn) return;
  rememberRows();
  const { visible, total } = filteredRows();
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  if (!state.loading && !state.error) state.page = Math.min(state.page, pages);
  const current = visible.slice((state.page-1)*PAGE_SIZE, state.page*PAGE_SIZE);
  ui.Pages.hidden = pages <= 1;
  ui.Page.textContent = state.page + " / " + pages;
  ui.Previous.disabled = state.page <= 1;
  ui.Next.disabled = state.page >= pages;
  window.MathJax?.typesetClear?.([els.list]);
  if (!current.length) {
    const heading = state.loading ? "正在加载悬赏…" : state.error ? "悬赏加载失败" : total ? "没有匹配的悬赏" : "还没有悬赏";
    const action = state.loading ? "" : state.error ? "重新加载" : total ? "清除全部筛选" : "发布第一条悬赏";
    els.list.innerHTML = `<div class="empty-state bounty-empty obs-empty"><h2>${heading}</h2>
      ${action ? '<button type="button" class="bounty-link" data-empty-action>'+action+'</button>' : ""}</div>`;
    return;
  }
  els.list.innerHTML = current.map(renderBountyCard).join("");
  els.list.querySelectorAll("details").forEach((entry,index) => {
    const item = current[index].item;
    const display = () => showDetail(entry, item);
    entry.addEventListener("toggle", display);
    entry.querySelector(".bounty-body-slot").addEventListener("click", event => {
      if (event.target.closest("[data-detail-retry]")) {
        entry.querySelector(".bounty-body-slot").replaceChildren();
        display();
      }
    });
    if (entry.open) display();
  });
}

function clearForm() {
  ui.CategoryInput.value = "";
  els.status.textContent = "";
  els.title.value = "";
  els.course.value = "";
  els.reward.value = "";
  els.content.value = "";
  els.image.value = "";
  state.imageData = "";
  els.preview.hidden = true;
  els.preview.innerHTML = "";
}

async function submitBounty(event) {
  event.preventDefault();
  if (!isLoggedIn()) {
    setStatus("请先登录后再发布悬赏。", "error");
    return;
  }
  const bounty = {
    title: els.title.value.trim(),
    category: ui.CategoryInput.value,
    course: els.course.value.trim(),
    reward: els.reward.value.trim(),
    content: els.content.value.trim(),
    imageData: state.imageData,
  };
  if (!bounty.category || bounty.title.length < 4 || !bounty.course || bounty.content.length < 10) {
    setStatus("请填写至少 4 个字的标题、分区、课程和至少 10 个字的题目描述。", "error");
    return;
  }
  if (USE_API) {
    try {
      const data = await apiRequest("/api/bounties", { method: "POST", body: { bounty } });
      state.bounties = [data.bounty, ...state.bounties.filter((item) => item.id !== data.bounty.id)];
      published();
    } catch (error) {
      setStatus(error.message || "发布失败。", "error");
    }
    return;
  }
  const now = new Date().toISOString();
  const next = [
    {
      id: `bounty-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      ...bounty,
      reward: bounty.reward || bounty.category,
      authorEmail: state.user.email,
      authorRole: state.user.role || "user",
      status: "open",
      createdAt: now,
      reviewedAt: null,
      reviewedBy: null,
    },
    ...state.bounties,
  ];
  saveLocalBounties(next);
  published();
}

async function updateBountyStatus(id, status) {
  if (!isAdmin()) return;
  if (USE_API) {
    try {
      const data = await apiRequest(`/api/bounties/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: { status },
      });
      state.bounties = state.bounties.map((item) => (item.id === id ? data.bounty : item));
      render();
    } catch (error) {
      setStatus(error.message || "状态更新失败。", "error");
    }
    return;
  }
  saveLocalBounties(
    state.bounties.map((item) =>
      item.id === id
        ? { ...item, status, reviewedAt: new Date().toISOString(), reviewedBy: state.user.email }
        : item,
    ),
  );
  render();
}

async function submitBountyAnswer(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const bountyId = form.dataset.bountyAnswerForm;
  const textarea = form.querySelector("textarea");
  const content = textarea?.value.trim() || "";
  if (!isLoggedIn()) {
    setStatus("请先登录后再提交解答。", "error");
    return;
  }
  if (content.length < 10) {
    setStatus("解答至少需要 10 个字。", "error");
    return;
  }
  if (USE_API) {
    try {
      const data = await apiRequest(`/api/bounties/${encodeURIComponent(bountyId)}/answers`, {
        method: "POST",
        body: { answer: { content } },
      });
      state.bounties = state.bounties.map((item) => (item.id === bountyId ? data.bounty : item));
      textarea.value = "";
      setStatus("解答已提交。", "success");
      render();
    } catch (error) {
      setStatus(error.message || "解答提交失败。", "error");
    }
    return;
  }
  const now = new Date().toISOString();
  const answer = {
    id: `answer-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    content,
    authorEmail: state.user.email,
    authorRole: state.user.role || "user",
    createdAt: now,
    acceptedAt: null,
    acceptedBy: null,
  };
  saveLocalBounties(
    state.bounties.map((item) =>
      item.id === bountyId ? { ...item, answers: [...(Array.isArray(item.answers) ? item.answers : []), answer], updatedAt: now } : item,
    ),
  );
  textarea.value = "";
  setStatus("本地解答已提交。", "success");
  render();
}

async function acceptBountyAnswer(bountyId, answerId) {
  const bounty = state.bounties.find((item) => item.id === bountyId);
  if (!bounty || !canAcceptAnswer(bounty)) {
    setStatus("只有提问者或站长可以采纳解答。", "error");
    return;
  }
  if (USE_API) {
    try {
      const data = await apiRequest(`/api/bounties/${encodeURIComponent(bountyId)}/answers/${encodeURIComponent(answerId)}`, {
        method: "PATCH",
        body: { accepted: true },
      });
      state.bounties = state.bounties.map((item) => (item.id === bountyId ? data.bounty : item));
      setStatus("已采纳解答。", "success");
      render();
    } catch (error) {
      setStatus(error.message || "采纳失败。", "error");
    }
    return;
  }
  const now = new Date().toISOString();
  saveLocalBounties(
    state.bounties.map((item) => {
      if (item.id !== bountyId) return item;
      return {
        ...item,
        status: "answered",
        acceptedAnswerId: answerId,
        reviewedAt: now,
        reviewedBy: state.user.email,
        updatedAt: now,
        answers: (Array.isArray(item.answers) ? item.answers : []).map((answer) =>
          answer.id === answerId
            ? { ...answer, acceptedAt: now, acceptedBy: state.user.email }
            : { ...answer, acceptedAt: null, acceptedBy: null },
        ),
      };
    }),
  );
  setStatus("已采纳解答。", "success");
  render();
}

function handleImage(file) {
  state.imageData = "";
  els.preview.hidden = true;
  els.preview.innerHTML = "";
  if (!file) return;
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
    setStatus("图片只支持 PNG、JPEG 或 WEBP。", "error");
    els.image.value = "";
    return;
  }
  if (file.size > 850 * 1024) {
    setStatus("图片请控制在 850 KB 以内。", "error");
    els.image.value = "";
    return;
  }
  const reader = new FileReader();
  reader.addEventListener("load", () => {
    if (els.image.files?.[0] !== file) return;
    state.imageData = String(reader.result || "");
    els.preview.hidden = false;
    els.preview.innerHTML = `<img src="${state.imageData}" alt="待发布题目图片预览" />`;
    setStatus("图片已加入悬赏。", "success");
  });
  reader.readAsDataURL(file);
}

function syncSidebar() {
  const mobile = compact.matches;
  if (!mobile && ui.Drawer.open) ui.Drawer.close();
  const target = mobile ? ui.DrawerBody : ui.Dock;
  if (ui.Nav.parentNode !== target) target.append(ui.Nav);
  const isOpen = mobile ? ui.Drawer.open : state.sidebar;
  els.app.dataset.sidebar = isOpen ? "open" : "closed";
  ui.Dock.inert = !isOpen;
  ui.NavToggle.setAttribute("aria-expanded", String(isOpen));
  ui.NavToggle.setAttribute("aria-controls", mobile ? "bountyDrawer" : "bountyNav");
  ui.NavToggle.setAttribute("aria-label", isOpen ? "收起分区" : "打开分区");
}

function resetFilters() {
  els.search.value = "";
  els.filter.value = "all";
  ui.Sort.value = "new";
  state.category = state.course = "";
  state.page = 1;
}

function browse() {
  state.page = 1;
  ui.Feedback.hidden = true;
  render();
  scrollToList();
}

function scrollToList() {
  if (els.app.getBoundingClientRect().top < 0) els.app.scrollIntoView({ block: "start" });
}

function published() {
  clearForm();
  ui.Composer.open = false;
  resetFilters();
  render();
  setStatus("悬赏已发布。", "success");
  scrollToList();
}

function init() {
  if (!els.form || !els.image || !els.list || !ui.NavToggle) return;
  ui.CategoryInput.innerHTML = '<option value="">选择分区</option>' + CATEGORIES.map(name => `<option>${name}</option>`).join("");
  ui.Composer.addEventListener("toggle", () => {
    if (ui.Composer.open) {
      if (!els.title.value && !els.content.value) {
        ui.CategoryInput.value ||= state.category;
        els.course.value ||= state.course;
      }
      els.title.focus({preventScroll:true});
      scrollToList();
    }
  });
  ui.Cancel.addEventListener("click", () => {
    ui.Composer.open = false;
    ui.Composer.querySelector("summary").focus();
  });
  ui.NavToggle.addEventListener("click", () => {
    if (compact.matches) ui.Drawer.showModal();
    else {
      state.sidebar = !state.sidebar;
      try { localStorage.setItem(layoutKey, state.sidebar ? "expanded" : "collapsed"); } catch {}
    }
    syncSidebar();
  });
  compact.addEventListener("change", syncSidebar);
  ui.Drawer.addEventListener("close", syncSidebar);
  ui.Dismiss.onclick = ui.Apply.onclick = () => ui.Drawer.close();
  ui.Zoom.querySelector("button").onclick = () => ui.Zoom.close();
  ui.Zoom.addEventListener("close", () => ui.Zoom.querySelector("img").removeAttribute("src"));
  for (const dialog of [ui.Drawer, ui.Zoom]) {
    dialog.addEventListener("click", event => {
      if (event.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
    });
  }
  window.addEventListener("hashchange", () => {
    if (!byId("View")?.classList.contains("is-active")) {
      ui.Drawer.close();
      ui.Zoom.close();
    }
  });
  ui.Nav.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if ("course" in button.dataset) state.course = button.dataset.course;
    if ("category" in button.dataset) state.category = button.dataset.category;
    browse();
  });
  ui.Reset.onclick = ui.DrawerReset.onclick = () => { resetFilters(); browse(); };
  ui.Previous.onclick = () => { state.page--; render(); scrollToList(); };
  ui.Next.onclick = () => { state.page++; render(); scrollToList(); };
  els.list.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    const { bountyAccept, bountyStatus, bountyId } = button.dataset;
    if (bountyAccept) acceptBountyAnswer(bountyId, bountyAccept);
    if (bountyStatus) updateBountyStatus(bountyId, bountyStatus);
    if (button.matches(".bounty-photo")) {
      ui.Zoom.querySelector("img").src = button.querySelector("img").src;
      ui.Zoom.showModal();
    }
    if (button.hasAttribute("data-empty-action")) {
      if (state.error) refreshBounties();
      else if (state.bounties.some(item => item.status !== "hidden" || isAdmin())) ui.Reset.click();
      else ui.Composer.open = true;
    }
  });
  els.form.addEventListener("submit", submitBounty);
  els.image.addEventListener("change", () => handleImage(els.image.files?.[0]));
  els.search.addEventListener("input", event => { if (!event.isComposing) browse(); });
  els.search.addEventListener("compositionend", browse);
  els.filter.addEventListener("change", browse);
  ui.Sort.addEventListener("change", browse);
  syncSidebar();
  refreshBounties();
}

window.refreshBountyBoard = refreshBounties;
init();
})();
