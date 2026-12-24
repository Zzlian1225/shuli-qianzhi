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

const state = {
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
  return escapeHtml(value)
    .replace(/\$\$([\s\S]+?)\$\$/g, (_match, body) => `<div class="math-block">$$${body}$$</div>`)
    .replace(/\$([^$\n]+?)\$/g, (_match, body) => `<span class="formula">$${body}$</span>`)
    .replace(/\n{2,}/g, "</p><p>")
    .replace(/\n/g, "<br />");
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
  if (!els.status) return;
  els.status.textContent = message;
  els.status.dataset.type = type;
  els.status.classList.toggle("obs-error", type === "error");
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
  syncSession();
  if (!isLoggedIn()) {
    state.bounties = [];
    render();
    return;
  }
  if (USE_API) {
    try {
      const data = await apiRequest("/api/bounties");
      state.bounties = data.bounties || [];
    } catch (error) {
      setStatus(error.message || "悬赏列表加载失败。", "error");
      state.bounties = [];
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
  return isAdmin() || item.authorEmail === state.user?.email;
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
                <span>${escapeHtml(answer.authorEmail || "匿名")} · ${formatDateTime(answer.createdAt)}</span>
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

function renderBountyCard(item) {
  const rowUi = state.rowUi.get(`${state.user?.email || ""}:${item.id}`) || {};
  const adminActions = isAdmin()
    ? `<div class="bounty-actions">
        <button class="button ghost small" type="button" data-bounty-status="open" data-bounty-id="${item.id}">设为求解中</button>
        <button class="button primary small" type="button" data-bounty-status="answered" data-bounty-id="${item.id}">标记已解决</button>
        <button class="button ghost small" type="button" data-bounty-status="hidden" data-bounty-id="${item.id}">隐藏</button>
      </div>`
    : "";
  return `
    <article class="bounty-card status-${escapeHtml(item.status || "open")}" data-bounty-row="${escapeAttribute(item.id)}" data-row-owner="${escapeAttribute(state.user?.email || "")}">
      <details class="bounty-entry" ${rowUi.open ? "open" : ""}>
      <summary class="bounty-row">
        <div>
          <h3>${escapeHtml(item.title)}</h3>
          <p class="post-meta">${escapeHtml(item.course || "未分类")} · ${escapeHtml(item.reward || "求完整思路")}</p>
        </div>
        <span class="bounty-row-status"><span class="discussion-status">${statusLabel(item.status)}</span><span>${Array.isArray(item.answers) ? item.answers.length : 0} 条解答 · 展开</span></span>
      </summary>
      <div class="bounty-detail">
      <div class="bounty-content"><p>${renderMathHtml(item.content || "")}</p></div>
      ${
        item.imageData
          ? `<img class="bounty-card-image" src="${item.imageData}" alt="悬赏题目图片" loading="lazy" />`
          : ""
      }
      <div class="discussion-meta">
        <span>${escapeHtml(item.authorEmail || "匿名")}</span>
        <span>${formatDateTime(item.createdAt)}</span>
        ${item.reviewedAt ? `<span>${formatDateTime(item.reviewedAt)} 更新</span>` : ""}
      </div>
      ${renderBountyAnswers(item)}
      ${adminActions}
      </div>
      </details>
    </article>
  `;
}

function render() {
  if (!els.gate || !els.app || !els.list) return;
  const loggedIn = isLoggedIn();
  // Snapshot before replacing rows, including rows about to disappear under a filter.
  els.list.querySelectorAll("[data-bounty-row]").forEach((row) => {
    state.rowUi.set(`${row.dataset.rowOwner}:${row.dataset.bountyRow}`, {
      open: row.querySelector("details")?.open || false,
      answer: row.querySelector("textarea")?.value || "",
    });
  });
  els.gate.hidden = loggedIn;
  els.app.hidden = !loggedIn;
  if (els.accountLink) {
    els.accountLink.textContent = loggedIn ? `${isAdmin() ? "站长" : "账号"} · ${state.user.email.split("@")[0]}` : "登录";
  }
  els.userLabel.textContent = loggedIn ? state.user.email : "未登录";
  const query = String(els.search?.value || "").trim().toLocaleLowerCase("zh-CN");
  const filter = els.filter?.value || "all";
  const visible = state.bounties.filter((item) => {
    if (item.status === "hidden" && !isAdmin()) return false;
    if (filter === "mine" && item.authorEmail !== state.user?.email) return false;
    if (["open", "answered"].includes(filter) && item.status !== filter) return false;
    if (filter === "unanswered" && ((item.answers || []).length || item.status === "answered")) return false;
    return !query || [item.title, item.course, item.reward, item.content].join(" ").toLocaleLowerCase("zh-CN").includes(query);
  });
  els.count.textContent = `${visible.length} 条${visible.length !== state.bounties.length ? ` / 共 ${state.bounties.length} 条` : ""}`;
  els.list.innerHTML = visible.length
    ? visible.map(renderBountyCard).join("")
    : `<div class="empty-state bounty-empty obs-empty">
        <div>
          <h2>${state.bounties.length ? "没有匹配的悬赏" : "还没有悬赏"}</h2>
          <p>${state.bounties.length ? "调整关键词或状态，继续浏览需求。" : "遇到卡住的题目，可以把题目图片或文字描述发上来。"}</p>
        </div>
      </div>`;
  document.querySelectorAll("[data-bounty-status]").forEach((button) => {
    button.addEventListener("click", () => updateBountyStatus(button.dataset.bountyId, button.dataset.bountyStatus));
  });
  document.querySelectorAll("[data-bounty-answer-form]").forEach((form) => {
    const rowUi = state.rowUi.get(`${state.user?.email || ""}:${form.dataset.bountyAnswerForm}`);
    form.querySelector("textarea").value = rowUi?.answer || "";
    form.addEventListener("submit", submitBountyAnswer);
  });
  document.querySelectorAll("[data-bounty-accept]").forEach((button) => {
    button.addEventListener("click", () => acceptBountyAnswer(button.dataset.bountyId, button.dataset.bountyAccept));
  });
  scheduleMathTypeset(els.list);
}

function clearForm() {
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
    course: els.course.value.trim(),
    reward: els.reward.value.trim(),
    content: els.content.value.trim(),
    imageData: state.imageData,
  };
  if (bounty.title.length < 4 || !bounty.course || bounty.content.length < 10) {
    setStatus("请填写标题、课程和至少 10 个字的题目描述。", "error");
    return;
  }
  if (USE_API) {
    try {
      const data = await apiRequest("/api/bounties", { method: "POST", body: { bounty } });
      state.bounties = [data.bounty, ...state.bounties.filter((item) => item.id !== data.bounty.id)];
      clearForm();
      setStatus("悬赏已发布。", "success");
      render();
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
      reward: bounty.reward || "求完整思路",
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
  clearForm();
  setStatus("本地悬赏已发布。", "success");
  render();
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
    setStatus("图片请控制在 850KB 以内，适合小范围悬赏测试。", "error");
    els.image.value = "";
    return;
  }
  const reader = new FileReader();
  reader.addEventListener("load", () => {
    state.imageData = String(reader.result || "");
    els.preview.hidden = false;
    els.preview.innerHTML = `<img src="${state.imageData}" alt="待发布题目图片预览" />`;
    setStatus("图片已加入悬赏。", "success");
  });
  reader.readAsDataURL(file);
}

function init() {
  if (!els.form || !els.image || !els.list) return;
  els.form.addEventListener("submit", submitBounty);
  els.image.addEventListener("change", () => handleImage(els.image.files?.[0]));
  els.search?.addEventListener("input", render);
  els.filter?.addEventListener("change", render);
  refreshBounties();
}

window.refreshBountyBoard = refreshBounties;

init();
})();
