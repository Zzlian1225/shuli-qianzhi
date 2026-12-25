(function exposeLearningUniverseArchive(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ShuliUniverseArchive = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createLearningUniverseArchiveApi() {
  function normalizeSubjectId(value) {
    return String(value || "")
      .trim()
      .toLocaleLowerCase("zh-CN")
      .replace(/[\s/／·・|]+/g, "-")
      .replace(/[^\p{Letter}\p{Number}-]+/gu, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");
  }

  function values(input) {
    if (Array.isArray(input)) return input.flatMap(values);
    if (input === undefined || input === null) return [];
    if (typeof input === "object") return values([input.id, input.title, input.name, input.label, input.course, input.courseId, input.aliases, input.keywords]);
    const text = String(input).trim();
    return text ? [text] : [];
  }

  function unique(input) {
    const seen = new Set();
    return input.filter((item) => {
      const key = normalizeSubjectId(item);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function subjectSearchTerms(galaxy = {}, chapter = null) {
    return unique(values([
      galaxy.id,
      galaxy.title,
      galaxy.name,
      galaxy.course,
      galaxy.courseId,
      galaxy.aliases,
      galaxy.subjectKeywords,
      galaxy.keywords,
      chapter && [chapter.id, chapter.title, chapter.name, chapter.course, chapter.aliases, chapter.keywords],
    ]));
  }

  function recordTerms(record = {}) {
    return unique(values([
      record.subjectId,
      record.courseId,
      record.course,
      record.courseTitle,
      record.subject,
      record.chapterId,
      record.chapter,
      record.chapterTitle,
      record.routeId,
      record.tags,
      record.title,
    ]));
  }

  function matchSubjectRecord(record, { galaxy = {}, chapter = null, terms = null } = {}) {
    if (!record || typeof record !== "object") return false;
    const subjectTerms = (terms || subjectSearchTerms(galaxy, chapter)).map(normalizeSubjectId).filter(Boolean);
    if (!subjectTerms.length) return false;
    return recordTerms(record).some((candidate) => {
      const normalized = normalizeSubjectId(candidate);
      return subjectTerms.some((term) => normalized === term || (term.length >= 3 && normalized.includes(term)) || (normalized.length >= 3 && term.includes(normalized)));
    });
  }

  function resourceHref(record = {}) {
    return record.readerHref || record.link || record.href || (record.id ? `material-reader.html?id=${encodeURIComponent(record.id)}` : null);
  }

  function viewModel(record, kind) {
    const id = String(record?.id || "");
    const href = kind === "resource"
      ? resourceHref(record)
      : kind === "journal" && id
        ? `magic-notebook.html?id=${encodeURIComponent(id)}`
        : record?.href || null;
    return {
      id,
      kind,
      title: String(record?.title || record?.name || (kind === "note" ? "未命名笔记" : kind === "journal" ? "未命名魔法笔记" : "未命名资料")),
      summary: String(record?.summary || record?.body || record?.content || ""),
      updatedAt: record?.updatedAt || record?.createdAt || null,
      href,
      record,
    };
  }

  function hasSubjectMetadata(record = {}) {
    return values([record.subjectId, record.courseId, record.course, record.courseTitle, record.subject, record.chapterId, record.chapter, record.chapterTitle, record.routeId, record.tags]).length > 0;
  }

  function visibleMaterial(record = {}) {
    return !["rejected", "hidden", "deleted"].includes(String(record.status || "").toLocaleLowerCase("zh-CN")) && !record.deletedAt;
  }

  function timestamp(value) {
    const time = new Date(value || 0).getTime();
    return Number.isFinite(time) ? time : 0;
  }

  function buildSubjectArchive({ galaxy = {}, chapter = null, notes = [], materials = [], journals = [], progress = {} } = {}) {
    const subjectId = String(galaxy.id || galaxy.courseId || normalizeSubjectId(galaxy.course || galaxy.title || "unassigned"));
    const terms = subjectSearchTerms(galaxy, chapter);
    const context = { galaxy, chapter, terms };
    const noteViews = (Array.isArray(notes) ? notes : []).filter((record) => matchSubjectRecord(record, context)).map((record) => viewModel(record, "note"));
    const unassignedNotes = (Array.isArray(notes) ? notes : []).filter((record) => !hasSubjectMetadata(record)).map((record) => viewModel(record, "note"));
    const resourceViews = (Array.isArray(materials) ? materials : []).filter(visibleMaterial).filter((record) => matchSubjectRecord(record, context)).map((record) => viewModel(record, "resource"));
    const journalViews = (Array.isArray(journals) ? journals : []).filter((record) => !record.deletedAt && matchSubjectRecord(record, context)).map((record) => viewModel(record, "journal"));
    const activities = [...noteViews, ...resourceViews, ...journalViews].map((item) => item.updatedAt).filter(Boolean).sort((left, right) => timestamp(right) - timestamp(left));
    return {
      subject: {
        id: subjectId,
        title: String(galaxy.title || galaxy.name || galaxy.course || "未命名科目"),
        course: String(galaxy.course || galaxy.title || galaxy.name || "未分类"),
        courseIds: unique(values([galaxy.id, galaxy.courseId, galaxy.course, galaxy.aliases])).map(normalizeSubjectId),
        terms,
        galaxy,
        chapter,
      },
      notes: noteViews,
      resources: resourceViews,
      journals: journalViews,
      unassignedNotes,
      progress: {
        current: normalizeSubjectId(progress.currentRouteId) === normalizeSubjectId(subjectId),
        answeredCount: Object.keys(progress.answered || {}).length,
        raw: progress,
      },
      lastActivityAt: activities[0] || null,
    };
  }

  function archiveCounts(archive = {}) {
    const notes = archive.notes?.length || 0;
    const resources = archive.resources?.length || 0;
    const journals = archive.journals?.length || 0;
    return { notes, resources, journals, total: notes + resources + journals };
  }

  function archiveLinks({ galaxy = {}, resource = null, journal = null } = {}) {
    const subjectId = String(galaxy.id || galaxy.courseId || normalizeSubjectId(galaxy.course || galaxy.title || "unassigned"));
    return {
      resource: resource ? resourceHref(resource) : null,
      newJournal: `workspace.html?create=1&subject=${encodeURIComponent(subjectId)}`,
      journal: journal?.id ? `magic-notebook.html?id=${encodeURIComponent(journal.id)}` : null,
    };
  }

  function chooseRecentSubject(archives = [], progress = {}) {
    const candidates = Array.isArray(archives) ? archives.filter((archive) => archive?.subject?.id) : [];
    if (!candidates.length) return null;
    const current = normalizeSubjectId(progress.currentRouteId);
    const persisted = candidates.find((archive) => normalizeSubjectId(archive.subject.id) === current);
    if (persisted) return persisted;
    return [...candidates].sort((left, right) => timestamp(right.lastActivityAt) - timestamp(left.lastActivityAt) || String(left.subject.id).localeCompare(String(right.subject.id)))[0];
  }

  function createUniverseArchiveController({ root, loadSubject, mountResourceBay, onPractice, onClose } = {}) {
    if (!root || typeof root.querySelector !== "function") throw new TypeError("A learning universe archive root is required.");
    const doc = root.ownerDocument || (typeof document !== "undefined" ? document : null);
    const tabs = [...root.querySelectorAll("[data-archive-tab]")];
    const panels = new Map([...root.querySelectorAll("[data-archive-panel]")].map((panel) => [panel.dataset.archivePanel, panel]));
    const elements = {
      close: root.querySelector("#learningUniverseArchiveClose"),
      title: root.querySelector("#learningUniverseArchiveTitle"),
      meta: root.querySelector("#learningUniverseArchiveMeta"),
      counts: root.querySelector("#learningUniverseArchiveCounts"),
      status: root.querySelector("#learningUniverseArchiveStatus"),
      overview: root.querySelector("[data-archive-overview]"),
      notes: root.querySelector("[data-archive-list='notes']"),
      journals: root.querySelector("[data-archive-list='journals']"),
      resourceBay: root.querySelector("#learningUniverseResourceBay"),
    };
    const state = { archive: null, context: null, currentTab: "overview", requestId: 0, opener: null, resourceMount: null };

    function clear(node) {
      if (!node) return;
      while (node.firstChild) node.removeChild(node.firstChild);
    }

    function textElement(tag, className, text) {
      const element = doc.createElement(tag);
      if (className) element.className = className;
      element.textContent = text;
      return element;
    }

    function setStatus(message, kind = "neutral") {
      if (!elements.status) return;
      elements.status.textContent = message;
      elements.status.hidden = !message;
      elements.status.dataset.state = kind;
    }

    function renderItems(host, items, emptyMessage) {
      if (!host) return;
      clear(host);
      if (!items.length) {
        host.append(textElement("p", "learning-universe-archive-empty", emptyMessage));
        return;
      }
      items.forEach((item) => {
        const card = doc.createElement("article");
        card.className = "learning-universe-archive-item";
        const copy = doc.createElement("div");
        copy.append(textElement("strong", "", item.title));
        if (item.summary) copy.append(textElement("p", "", item.summary.slice(0, 140)));
        card.append(copy);
        if (item.href) {
          const link = doc.createElement("a");
          link.className = "learning-universe-archive-link";
          link.href = item.href;
          link.textContent = item.kind === "journal" ? "打开魔法笔记" : item.kind === "resource" ? "打开资料" : "查看";
          card.append(link);
        }
        host.append(card);
      });
    }

    function renderOverview(archive) {
      if (!elements.overview) return;
      clear(elements.overview);
      const counts = archiveCounts(archive);
      const { galaxy, chapter } = archive.subject;
      const container = elements.overview;
      if (galaxy.questionCount && onPractice) {
        const practice = doc.createElement("div");
        practice.className = "archive-practice";
        const addPractice = (scope, label, count) => {
          if (!count) return;
          const button = doc.createElement("button");
          button.type = "button";
          button.dataset.practiceChapter = scope?.id || "all";
          button.append(textElement("span", "", label), textElement("small", "", count + " 题  ›"));
          button.addEventListener("click", () => onPractice({ galaxy, chapter: scope }));
          practice.append(button);
        };
        if (chapter) addPractice(chapter, chapter.label || chapter.title, chapter.questionCount);
        addPractice(null, "整门课程练习", galaxy.questionCount);
        if (!chapter) for (const item of galaxy.chapters) addPractice(item, item.label || item.title, item.questionCount);
        container.append(practice);
      }
      if (archive.lastActivityAt) {
        container.append(textElement("p", "learning-universe-archive-activity",
          "最近更新 " + new Date(archive.lastActivityAt).toLocaleDateString("zh-CN")));
      }
      const actions = doc.createElement("div");
      actions.className = "learning-universe-archive-quick-actions";
      const newJournal = doc.createElement("a");
      newJournal.className = "button primary small";
      newJournal.href = archiveLinks({ galaxy: archive.subject.galaxy }).newJournal;
      newJournal.textContent = "新建魔法笔记";
      const resources = doc.createElement("button");
      resources.className = "button ghost small";
      resources.type = "button";
      resources.dataset.archiveOpenTab = "resources";
      resources.textContent = `进入资料舱 · ${counts.resources}`;
      actions.append(newJournal, resources);
      elements.overview.append(actions);
    }

    function render(archive) {
      const counts = archiveCounts(archive);
      if (elements.title) elements.title.textContent = archive.subject.title;
      if (elements.meta) elements.meta.textContent = archive.subject.chapter
        ? `${archive.subject.course} · ${archive.subject.chapter.label || archive.subject.chapter.title || archive.subject.chapter.name || "章节"}`
        : [archive.subject.galaxy.chapters?.length + " 章", archive.subject.galaxy.questionCount ? archive.subject.galaxy.questionCount + " 题" : ""].filter(Boolean).join(" · ");
      if (elements.counts) {
        elements.counts.hidden = !counts.total;
        clear(elements.counts);
        [["笔记", counts.notes], ["资料", counts.resources], ["魔法笔记", counts.journals]].forEach(([label, count]) => {
          const item = doc.createElement("span");
          item.append(textElement("strong", "", String(count)), textElement("small", "", label));
          elements.counts.append(item);
        });
      }
      renderOverview(archive);
      renderItems(elements.notes, archive.notes, "这颗星球还没有归档笔记。魔法笔记中的学科标记会自动汇入这里。");
      renderItems(elements.journals, archive.journals, "还没有对应魔法笔记。可以新建一本固定尺寸多页笔记。");
    }

    function openTab(tabName = "overview") {
      const nextTab = panels.has(tabName) ? tabName : "overview";
      state.currentTab = nextTab;
      tabs.forEach((tab) => {
        const selected = tab.dataset.archiveTab === nextTab;
        tab.setAttribute("aria-selected", String(selected));
        tab.tabIndex = selected ? 0 : -1;
      });
      panels.forEach((panel, key) => { panel.hidden = key !== nextTab; });
      if (nextTab === "resources" && state.archive && elements.resourceBay) {
        state.resourceMount = mountResourceBay?.(elements.resourceBay, state.archive) || null;
      }
      return nextTab;
    }

    async function openSubject(context = {}, options = {}) {
      const requestId = ++state.requestId;
      state.context = context;
      state.opener = doc?.activeElement && !root.contains(doc.activeElement) ? doc.activeElement : state.opener;
      root.hidden = false;
      root.classList.add("is-open");
      root.setAttribute("aria-busy", "true");
      state.archive = null;
      if (elements.overview) clear(elements.overview);
      if (elements.counts) clear(elements.counts);
      openTab("overview");
      if (elements.meta) elements.meta.textContent = "";
      if (elements.title) elements.title.textContent = context.galaxy?.title || context.galaxy?.name || "学科资料";
      setStatus("正在汇聚这颗星球的学习轨迹……");
      try {
        const archive = await loadSubject?.(context);
        if (requestId !== state.requestId || !archive) return null;
        state.archive = archive;
        render(archive);
        openTab(options.tab || context.tab || "overview");
        setStatus("", "success");
        elements.close?.focus?.({ preventScroll: true });
        return archive;
      } catch (error) {
        if (requestId !== state.requestId) return null;
        setStatus(error?.message || "资料汇聚失败，请稍后重试。", "error");
        return null;
      } finally {
        if (requestId === state.requestId) root.setAttribute("aria-busy", "false");
      }
    }

    function close({ reason = "close", restoreFocus = true, notify = true } = {}) {
      if (root.hidden) return;
      state.requestId += 1;
      root.classList.remove("is-open");
      root.hidden = true;
      state.resourceMount?.pause?.();
      if (notify) onClose?.({ reason, context: state.context });
      if (restoreFocus) state.opener?.focus?.({ preventScroll: true });
    }

    function refresh() {
      return state.context ? openSubject(state.context, { tab: state.currentTab }) : Promise.resolve(null);
    }

    function onClick(event) {
      const tab = event.target.closest?.("[data-archive-tab]");
      if (tab) openTab(tab.dataset.archiveTab);
      const quickTab = event.target.closest?.("[data-archive-open-tab]");
      if (quickTab) openTab(quickTab.dataset.archiveOpenTab);
    }

    function onKeydown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        close({ reason: "escape" });
        return;
      }
      const currentIndex = tabs.indexOf(event.target);
      if (currentIndex >= 0 && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const index = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (currentIndex + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
        openTab(tabs[index].dataset.archiveTab);
        tabs[index].focus();
      }
    }

    const closeHandler = () => close({ reason: "button" });
    elements.close?.addEventListener("click", closeHandler);
    root.addEventListener("click", onClick);
    root.addEventListener("keydown", onKeydown);

    return Object.freeze({
      close,
      destroy() {
        state.requestId += 1;
        state.resourceMount?.destroy?.();
        elements.close?.removeEventListener?.("click", closeHandler);
        root.removeEventListener("click", onClick);
        root.removeEventListener("keydown", onKeydown);
      },
      getArchive: () => state.archive,
      getCurrentTab: () => state.currentTab,
      openSubject,
      openTab,
      refresh,
    });
  }

  return Object.freeze({
    archiveCounts,
    archiveLinks,
    buildSubjectArchive,
    chooseRecentSubject,
    createUniverseArchiveController,
    matchSubjectRecord,
    normalizeSubjectId,
    subjectSearchTerms,
  });
});
