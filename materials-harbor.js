(function exposeMaterialsHarbor(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ShuliMaterials = api;
})(typeof globalThis !== "undefined" ? globalThis : window, function createMaterialsHarbor() {
  const SECTION_IDS = ["shelves", "notes", "chapters"];
  const SECTION_LABELS = {
    shelves: "教材书架",
    notes: "笔记档案",
    chapters: "章节索引",
  };
  const COURSE_STORAGE_KEY = "shuliMaterialsCourse";
  const SECTION_STORAGE_KEY = "shuliMaterialsSection";
  const PROGRESS_KEY = "mathStudyProgress";
  const MATERIAL_GALAXY_DEFINITIONS = [
    { id: "mathematics", name: "数学与统计", pattern: /数学|高数|实变|概率|统计|代数|分析|微积分|几何|建模/ },
    { id: "computing", name: "计算与数据", pattern: /计算机|编程|程序|算法|数据|人工智能|机器学习|软件|网络|python|java|代码/i },
    { id: "natural-science", name: "自然科学", pattern: /物理|化学|生物|天文|地理|力学|电磁|光学|热学/ },
    { id: "languages", name: "语言与表达", pattern: /英语|语言|写作|翻译|日语|法语|德语|四六级|雅思|托福/ },
    { id: "humanities", name: "人文与社会", pattern: /历史|史纲|政治|哲学|文学|法学|社会|经济|管理|艺术/ },
    { id: "exam-prep", name: "升学与考试", pattern: /考研|考试|真题|复试|公考|竞赛/ },
  ];

  function inferMaterialGalaxy(course = {}) {
    const explicit = String(course.subjectGroup || "").trim();
    if (explicit) return { id: `custom-${hashCourse(explicit).replace(/^course-/, "")}`, name: explicit };
    const source = `${course.courseTitle || ""} ${course.track || ""}`;
    const exam = MATERIAL_GALAXY_DEFINITIONS.find((item) => item.id === "exam-prep");
    if (course.track === "postgraduate" || exam.pattern.test(source)) return { id: exam.id, name: exam.name };
    const matched = MATERIAL_GALAXY_DEFINITIONS.find((item) => item.id !== "exam-prep" && item.pattern.test(source));
    return matched ? { id: matched.id, name: matched.name } : { id: "open-courses", name: "开放课程" };
  }

  function buildMaterialGalaxies(courses = []) {
    const groups = new Map();
    (Array.isArray(courses) ? courses : []).forEach((course) => {
      if (!course?.courseId) return;
      const galaxy = inferMaterialGalaxy(course);
      if (!groups.has(galaxy.id)) groups.set(galaxy.id, { ...galaxy, chapters: [] });
      const uniqueMaterials = new Set(
        SECTION_IDS.flatMap((section) => Array.isArray(course[section]) ? course[section].map((item) => item?.id).filter(Boolean) : []),
      );
      groups.get(galaxy.id).chapters.push({
        id: course.courseId,
        courseId: course.courseId,
        label: course.courseTitle,
        title: course.courseTitle,
        materialCount: uniqueMaterials.size,
        masteryPercent: 0,
        nodeSubtitle: `${uniqueMaterials.size} 份资料`,
        keywords: [course.courseTitle, course.courseId],
      });
    });
    return [...groups.values()].map((galaxy) => ({
      ...galaxy,
      title: galaxy.name,
      course: galaxy.name,
      materialCount: galaxy.chapters.reduce((sum, course) => sum + course.materialCount, 0),
      nodeSubtitle: `${galaxy.chapters.length} 门课程`,
    }));
  }

  function resolveMaterialSection(input) {
    return SECTION_IDS.includes(input) ? input : "shelves";
  }

  function normalizeDialAngle(angle) {
    const numeric = Number(angle);
    if (!Number.isFinite(numeric)) return 0;
    return ((numeric % 360) + 360) % 360;
  }

  function courseIndexFromAngle(angle, courseCount) {
    const count = Math.max(0, Math.floor(Number(courseCount) || 0));
    if (!count) return -1;
    const step = 360 / count;
    return Math.round(normalizeDialAngle(angle) / step) % count;
  }

  function resolveReaderPaperForTheme(theme) {
    return theme === "dark" ? "night" : "modern";
  }

  function normalizeSections(input, text = "") {
    const explicit = Array.isArray(input) ? input.filter((section) => SECTION_IDS.includes(section)) : [];
    if (explicit.length) return [...new Set(explicit)];
    const source = String(text || "").toLowerCase();
    const sections = [];
    if (/教材|书目|参考|试卷|真题|历年|资料|公式|textbook|exam/.test(source)) sections.push("shelves");
    if (/笔记|复习|指南|攻略|速记|总结|解析|模板|讲义|lecture|note/.test(source)) sections.push("notes");
    if (/章节|第[一二三四五六七八九十\d]+讲|路线|专题|索引|chapter/.test(source)) sections.push("chapters");
    return sections.length ? [...new Set(sections)] : ["shelves"];
  }

  function groupMaterials(materials = []) {
    const courses = new Map();
    materials.forEach((material) => {
      if (!material || typeof material !== "object") return;
      const courseId = String(material.courseId || material.courseTitle || "uncategorized").trim() || "uncategorized";
      const courseTitle = String(material.courseTitle || material.courseId || "未分类课程").trim() || "未分类课程";
      if (!courses.has(courseId)) {
        courses.set(courseId, {
          courseId,
          courseTitle,
          track: material.track || "undergraduate",
          subjectGroup: material.subjectGroup || "",
          shelves: [],
          notes: [],
          chapters: [],
        });
      }
      const sections = normalizeSections(
        material.sections,
        `${material.title || ""} ${material.summary || ""} ${material.type || ""}`,
      );
      sections.forEach((section) => courses.get(courseId)[section].push(material));
    });
    return [...courses.values()];
  }

  function searchMaterials(materials = [], options = {}) {
    const query = String(options.query || "").trim().toLowerCase();
    const section = resolveMaterialSection(options.section);
    return materials.filter((material) => {
      if (!options.crossCourse && options.courseId && material.courseId !== options.courseId) return false;
      const sections = normalizeSections(
        material.sections,
        `${material.title || ""} ${material.summary || ""} ${material.type || ""}`,
      );
      if (!sections.includes(section)) return false;
      if (!query) return true;
      return `${material.courseTitle || ""} ${material.title || ""} ${material.summary || ""} ${material.type || ""} ${material.book || ""} ${material.chapter || ""} ${material.sourceAttribution || ""}`
        .toLowerCase()
        .includes(query);
    }).sort((a, b) => {
      const groupA = `${a.courseTitle || a.courseId || ""}\u0000${a.book || ""}`;
      const groupB = `${b.courseTitle || b.courseId || ""}\u0000${b.book || ""}`;
      const groupOrder = groupA.localeCompare(groupB, "zh-CN", { numeric: true });
      if (groupOrder) return groupOrder;
      const orderA = Number.isSafeInteger(a.order) ? a.order : Number.MAX_SAFE_INTEGER;
      const orderB = Number.isSafeInteger(b.order) ? b.order : Number.MAX_SAFE_INTEGER;
      return orderA - orderB;
    });
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function hashCourse(value) {
    let hash = 0;
    [...String(value || "")].forEach((character) => {
      hash = (hash * 31 + character.codePointAt(0)) >>> 0;
    });
    return `course-${hash.toString(36)}`;
  }

  function inferMaterialId(card, index) {
    const href = card.querySelector("a[href]")?.getAttribute("href") || "";
    try {
      const url = new URL(href, "https://materials.local/");
      return url.searchParams.get("id") || url.pathname.split("/").pop()?.replace(/\.[^.]+$/, "") || `material-${index}`;
    } catch {
      return `material-${index}`;
    }
  }

  function collectDomMaterials(documentRef) {
    return [...documentRef.querySelectorAll(".material-card[data-material-course]")].map((card, index) => {
      const courseTitle = card.dataset.materialCourse || card.closest("[data-material-column]")?.dataset.materialColumn || "未分类课程";
      const title = card.querySelector("h2, h3")?.textContent?.trim() || `资料 ${index + 1}`;
      const summary = card.querySelector("p:not(.post-meta)")?.textContent?.trim() || "打开资料查看完整内容。";
      const type = card.querySelector(".post-meta, .material-tag")?.textContent?.trim() || "在线资料";
      const link = card.querySelector("a.button.primary, a[href*='material-reader'], a[href*='review-note']")?.getAttribute("href") || "";
      const track = card.closest("[data-material-track]")?.dataset.materialTrack || "undergraduate";
      const subjectGroup = card.dataset.subjectGroup || card.closest("[data-material-column]")?.dataset.subjectGroup || "";
      return {
        id: inferMaterialId(card, index),
        courseId: hashCourse(courseTitle),
        courseTitle,
        title,
        summary,
        type,
        track,
        subjectGroup,
        link,
        sections: normalizeSections(card.dataset.materialSection?.split(","), `${title} ${summary} ${type}`),
      };
    });
  }

  function collectCourses(documentRef, materials) {
    // The archive is a view of available material, not the old page's empty
    // placeholders. Adding a material automatically makes its course appear.
    // Keep the argument for callers; no course or learning data is deleted.
    return groupMaterials(materials);
  }

  function materialsForSubject(materials = [], subjectContext = {}) {
    const courseIds = new Set((subjectContext.courseIds || []).map((value) => String(value)));
    const terms = (subjectContext.terms || []).map((value) => String(value).trim().toLocaleLowerCase("zh-CN")).filter(Boolean);
    return (Array.isArray(materials) ? materials : []).filter((material) => {
      if (courseIds.has(String(material.courseId || ""))) return true;
      const haystack = `${material.courseTitle || ""} ${material.course || ""} ${material.subjectId || ""}`.toLocaleLowerCase("zh-CN");
      return terms.some((term) => term.length >= 2 && haystack.includes(term));
    });
  }

  function readProgress(storage) {
    try {
      const progress = JSON.parse(storage?.getItem(PROGRESS_KEY) || "{}") || {};
      return {
        recentMaterials: Array.isArray(progress.recentMaterials) ? progress.recentMaterials : [],
        materialBookmarks: Array.isArray(progress.materialBookmarks) ? progress.materialBookmarks : [],
      };
    } catch {
      return { recentMaterials: [], materialBookmarks: [] };
    }
  }

  function renderMaterialCard(material, section) {
    const action = material.link
      ? `<a class="button primary small" href="${escapeHtml(material.link)}">阅读资料</a>`
      : `<span class="material-harbor-pending">等待资料补充</span>`;
    return `
      <article class="material-harbor-card" data-material-id="${escapeHtml(material.id)}" data-material-source="${escapeHtml(material.sourceType || material.source || "builtin")}">
        <div class="material-harbor-card-signal" aria-hidden="true"></div>
        <div>
          <p class="post-meta">${escapeHtml(material.courseTitle)} · ${escapeHtml(material.type || SECTION_LABELS[section])}</p>
          <h3>${escapeHtml(material.title)}</h3>
          <p>${escapeHtml(material.summary)}</p>
        </div>
        <div class="material-harbor-card-actions">
          ${action}
          <a class="button ghost small" href="#practice" data-jump-course="${escapeHtml(material.courseTitle)}">配套题目</a>
        </div>
      </article>
    `;
  }

  function normalizeEmbeddedMaterial(material = {}, index = 0) {
    const courseTitle = String(material.courseTitle || material.course || material.subject || "未分类课程").trim() || "未分类课程";
    const title = String(material.title || material.name || `资料 ${index + 1}`).trim();
    const summary = String(material.summary || material.description || "打开资料查看完整内容。").trim();
    const type = String(material.type || "在线资料").trim();
    const sourceHint = String(material.sourceType || material.sourceKind || material.source || "builtin").toLowerCase();
    const sourceType = sourceHint.includes("obsidian") ? "obsidian" : sourceHint.includes("community") ? "community" : sourceHint.includes("personal") ? "personal" : "builtin";
    return {
      ...material,
      id: String(material.id || `embedded-${index}`),
      courseId: String(material.courseId || hashCourse(courseTitle)),
      courseTitle,
      title,
      summary,
      type,
      chapter: String(material.chapter || material.chapterTitle || "综合").trim(),
      sourceType,
      favorite: Boolean(material.favorite),
      link: material.link || material.readerHref || material.href || (material.id ? `material-reader.html?id=${encodeURIComponent(material.id)}` : ""),
      sections: normalizeSections(material.sections, `${title} ${summary} ${type}`),
    };
  }

  function mountEmbeddedResourceBay(options = {}) {
    const documentRef = options.document || (typeof document !== "undefined" ? document : null);
    const host = options.host;
    if (!documentRef || !host) return null;
    if (host.__shuliMaterialsHarbor) {
      host.__shuliMaterialsHarbor.updateSubject?.(options.subjectContext || {}, options.materials || []);
      return host.__shuliMaterialsHarbor;
    }

    const domMaterials = collectDomMaterials(documentRef);
    const initialMaterials = [...domMaterials, ...(Array.isArray(options.materials) ? options.materials : [])]
      .map(normalizeEmbeddedMaterial)
      .reduce((records, record) => {
        if (!records.some((item) => item.id === record.id)) records.push(record);
        return records;
      }, []);
    let subjectContext = options.subjectContext || {};
    let materials = initialMaterials;
    let selectedSection = "shelves";
    let query = "";
    let crossCourse = false;

    host.innerHTML = `
      <section class="material-resource-bay" aria-labelledby="materialResourceBayTitle">
        <header class="material-resource-bay-heading">
          <div>
            <p class="eyebrow">ORBITAL RESOURCE BAY</p>
            <h3 id="materialResourceBayTitle">学科资料舱</h3>
            <p data-resource-bay-subject>资料已按当前星球自动归档。</p>
          </div>
          <a class="button primary small" href="material-submit.html">投稿资料</a>
        </header>
        <div class="material-resource-bay-controls">
          <label>
            <span>检索资料</span>
            <input type="search" data-resource-bay-search placeholder="教材、笔记或章节关键词" autocomplete="off">
          </label>
          <label class="material-resource-bay-cross">
            <input type="checkbox" data-harbor-cross-course>
            <span>跨学科搜索</span>
          </label>
        </div>
        <nav class="material-harbor-sections" aria-label="学科资料分类">
          <button type="button" class="is-active" data-harbor-section="shelves" aria-current="page">教材书架 <span></span></button>
          <button type="button" data-harbor-section="notes" aria-current="false">笔记档案 <span></span></button>
          <button type="button" data-harbor-section="chapters" aria-current="false">章节索引 <span></span></button>
        </nav>
        <div class="material-resource-bay-summary"><span data-resource-bay-code>SUBJECT / SHELVES</span><strong data-resource-bay-count>0 项</strong></div>
        <div class="material-harbor-result-list" data-resource-bay-results></div>
        <details class="material-resource-bay-aux" data-resource-bay-aux>
          <summary>书架、投稿与资料维护</summary>
          <div data-resource-bay-shelf></div>
          <div data-resource-bay-community></div>
          <div data-resource-bay-admin></div>
        </details>
      </section>
    `;
    host.dataset.mounted = "true";
    host.dataset.embedded = "true";

    const search = host.querySelector("[data-resource-bay-search]");
    const cross = host.querySelector("[data-harbor-cross-course]");
    const resultList = host.querySelector("[data-resource-bay-results]");
    const count = host.querySelector("[data-resource-bay-count]");
    const code = host.querySelector("[data-resource-bay-code]");
    const subjectLabel = host.querySelector("[data-resource-bay-subject]");

    function scopedMaterials() {
      return crossCourse ? materials : materialsForSubject(materials, subjectContext);
    }

    function render() {
      const scoped = scopedMaterials();
      const results = searchMaterials(scoped, { section: selectedSection, query, crossCourse: true });
      const subjectTitle = subjectContext.title || subjectContext.course || "当前学科";
      if (subjectLabel) subjectLabel.textContent = crossCourse
        ? `正在从全部学科中检索，关闭开关可返回「${subjectTitle}」。`
        : `已锁定「${subjectTitle}」，资料与星球选择同步。`;
      if (count) count.textContent = `${results.length} 项`;
      if (code) code.textContent = `${crossCourse ? "ALL SUBJECTS" : subjectTitle} / ${selectedSection.toUpperCase()}`;
      host.querySelectorAll("[data-harbor-section]").forEach((button) => {
        const active = button.dataset.harborSection === selectedSection;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-current", active ? "page" : "false");
        const badge = button.querySelector("span");
        if (badge) badge.textContent = String(searchMaterials(scoped, { section: button.dataset.harborSection, crossCourse: true }).length).padStart(2, "0");
      });
      if (resultList) resultList.innerHTML = results.length
        ? results.map((material) => renderMaterialCard(material, selectedSection)).join("")
        : `<div class="material-harbor-empty"><span aria-hidden="true">◇</span><div><h3>这一舱暂时是空的</h3><p>${query ? "没有匹配的资料，请缩短关键词或开启跨学科搜索。" : `当前星球还没有${SECTION_LABELS[selectedSection]}。`}</p></div></div>`;
    }

    const onSearch = () => { query = String(search?.value || "").trim(); render(); };
    const onCross = () => { crossCourse = Boolean(cross?.checked); render(); };
    search?.addEventListener("input", onSearch);
    cross?.addEventListener("change", onCross);
    host.querySelectorAll("[data-harbor-section]").forEach((button) => {
      button.addEventListener("click", () => { selectedSection = resolveMaterialSection(button.dataset.harborSection); render(); });
    });

    const repository = documentRef.querySelector("#materialsView");
    const shelf = repository?.querySelector(".reference-shelf");
    const community = repository?.querySelector(".community-material-section");
    const admin = repository?.querySelector("#materialAdminPanel");
    if (shelf) host.querySelector("[data-resource-bay-shelf]")?.append(shelf);
    if (community) host.querySelector("[data-resource-bay-community]")?.append(community);
    if (admin) host.querySelector("[data-resource-bay-admin]")?.append(admin);

    const controller = {
      pause() {},
      resume() {},
      render,
      updateSubject(nextSubject = {}, additionalMaterials = []) {
        subjectContext = nextSubject;
        materials = [...initialMaterials, ...(Array.isArray(additionalMaterials) ? additionalMaterials : [])]
          .map(normalizeEmbeddedMaterial)
          .reduce((records, record) => {
            if (!records.some((item) => item.id === record.id)) records.push(record);
            return records;
          }, []);
        host.dataset.subjectId = String(subjectContext.id || "");
        render();
      },
      destroy() {
        search?.removeEventListener("input", onSearch);
        cross?.removeEventListener("change", onCross);
      },
    };
    host.__shuliMaterialsHarbor = controller;
    controller.updateSubject(subjectContext, options.materials || []);
    return controller;
  }

  function mountLegacyMaterialsHarbor(options = {}) {
    const documentRef = options.document || (typeof document !== "undefined" ? document : null);
    const storage = options.storage || (typeof localStorage !== "undefined" ? localStorage : null);
    if (!documentRef) return null;
    if (options.embedded || options.host) return mountEmbeddedResourceBay(options);
    const host = options.host || documentRef.querySelector("#materialHarborApp");
    const library = documentRef.querySelector(".material-layout.material-library");
    if (!host || !library || host.dataset.mounted === "true") return null;

    const materials = [...(Array.isArray(options.materials) ? options.materials : []), ...collectDomMaterials(documentRef)]
      .map(normalizeEmbeddedMaterial)
      .reduce((records, record) => {
        if (!records.some((item) => item.id === record.id)) records.push(record);
        return records;
      }, []);
    const courses = collectCourses(documentRef, materials);
    if (!courses.length) return null;
    const materialById = new Map(materials.map((material) => [material.id, material]));
    const progress = readProgress(storage);
    const bookmarked = new Set(progress.materialBookmarks.map(String));
    materials.forEach((material) => { material.favorite = Boolean(material.favorite || bookmarked.has(String(material.id))); });
    const recentRecords = progress.recentMaterials.map((id) => materialById.get(id)).filter(Boolean);

    let selectedCourseId = storage?.getItem(COURSE_STORAGE_KEY) || recentRecords[0]?.courseId || courses[0].courseId;
    if (!courses.some((course) => course.courseId === selectedCourseId)) selectedCourseId = courses[0].courseId;
    let selectedSection = resolveMaterialSection(storage?.getItem(SECTION_STORAGE_KEY));
    let crossCourse = false;
    let query = "";
    const facets = { chapter: "", type: "", source: "", favorite: false };
    const materialGalaxies = buildMaterialGalaxies(courses);

    host.innerHTML = `
      <section class="material-cosmos-shell" aria-labelledby="materialCourseDirectoryTitle">
        <header class="material-harbor-heading material-cosmos-heading">
          <div>
            <p class="eyebrow">COURSE COSMOS DIRECTORY</p>
            <h2 id="materialCourseDirectoryTitle">进入课程星系</h2>
            <p>拖拽星球调整位置，滚轮缩放；先聚焦学科星系，再选择课程行星。</p>
          </div>
          <span class="material-harbor-coordinate">${materialGalaxies.length} GALAXIES · ${courses.length} COURSES</span>
        </header>
        <div id="materialCosmosRoot" class="material-cosmos-stage" aria-busy="true">
          <canvas id="materialCosmosCanvas" class="material-cosmos-canvas" tabindex="0"
            aria-label="3D 课程星系：可拖拽星球、滚轮缩放并点击聚焦"></canvas>
          <div class="material-cosmos-toolbar">
            <button type="button" data-material-cosmos-back hidden>← 星系总览</button>
            <button type="button" data-material-cosmos-reset>重置视角</button>
            <span>拖拽星球 · 滚轮缩放 · 点击聚焦</span>
          </div>
          <p class="material-cosmos-status" aria-live="polite">正在接入课程星图…</p>
          <div class="material-cosmos-tooltip" hidden>
            <span data-cosmos-tooltip-kind></span>
            <strong data-cosmos-tooltip-title></strong>
            <small data-cosmos-tooltip-meta></small>
          </div>
          <div class="material-cosmos-fallback" hidden>
            <p>当前设备无法显示 3D 星图，仍可通过课程列表进入资料。</p>
            <ul data-material-cosmos-fallback-list></ul>
          </div>
          <ul class="sr-only" data-material-cosmos-galaxies aria-label="学科星系列表"></ul>
          <ul class="sr-only" data-material-cosmos-courses aria-label="课程行星列表"></ul>
        </div>
      </section>

      <section class="material-harbor-workspace" aria-live="polite">
        <div class="material-harbor-command">
          <div>
            <p class="post-meta">CURRENT COURSE</p>
            <h2 id="materialHarborCourseTitle"></h2>
          </div>
          <label class="material-harbor-search">
            <span>搜索当前课程</span>
            <input id="materialHarborSearch" type="search" placeholder="输入教材、笔记或章节关键词" autocomplete="off">
          </label>
          <label class="material-harbor-cross">
            <input type="checkbox" data-harbor-cross-course>
            <span>跨课程高级搜索</span>
          </label>
          <a class="button primary" href="material-submit.html">投稿资料</a>
          <div class="material-harbor-facets" aria-label="资料筛选">
            <label><span>章节</span><select id="materialHarborChapter"><option value="">全部章节</option></select></label>
            <label><span>类型</span><select id="materialHarborType"><option value="">全部类型</option></select></label>
            <label><span>来源</span><select id="materialHarborSource"><option value="">全部来源</option><option value="obsidian">Obsidian</option><option value="builtin">内置资料</option><option value="community">社区</option><option value="personal">个人素材</option></select></label>
            <label class="material-harbor-favorite"><input id="materialHarborFavorite" type="checkbox"><span>仅看收藏</span></label>
          </div>
        </div>

        <section class="material-recent-learning" aria-labelledby="materialRecentTitle">
          <div class="material-recent-radar" aria-hidden="true"><span></span></div>
          <div class="material-recent-copy">
            <p class="eyebrow">RECENT LEARNING</p>
            <h2 id="materialRecentTitle">最近学习</h2>
            <div id="materialRecentContent"></div>
          </div>
          <div class="material-progress-dial"><strong id="materialCourseProgress">0%</strong><span>航程恢复度</span></div>
        </section>

        <nav class="material-harbor-sections" aria-label="课程资料分类">
          <button type="button" data-harbor-section="shelves">教材书架 <span></span></button>
          <button type="button" data-harbor-section="notes">笔记档案 <span></span></button>
          <button type="button" data-harbor-section="chapters">章节索引 <span></span></button>
        </nav>

        <section class="material-harbor-results">
          <header>
            <div><p class="post-meta" id="materialHarborSectionCode"></p><h2 id="materialHarborSectionTitle"></h2></div>
            <span id="materialHarborResultCount"></span>
          </header>
          <div id="harborShelfPortal"></div>
          <div id="materialHarborResultList" class="material-harbor-result-list"></div>
          <div id="harborCommunityPortal"></div>
        </section>

        <details id="materialHarborAdminDock" class="material-harbor-admin-dock" hidden>
          <summary><span>站长资料维护</span><small>上传 Markdown 与维护推荐书目</small></summary>
          <div id="harborAdminPortal"></div>
        </details>
      </section>
    `;

    const shelf = library.querySelector(".reference-shelf");
    const adminPanel = documentRef.querySelector("#materialAdminPanel");
    const community = library.querySelector(".community-material-section");
    if (shelf) host.querySelector("#harborShelfPortal")?.append(shelf);
    if (adminPanel) host.querySelector("#harborAdminPortal")?.append(adminPanel);
    if (community) host.querySelector("#harborCommunityPortal")?.append(community);
    library.classList.add("is-harbor-mounted");
    host.dataset.mounted = "true";

    const adminDock = host.querySelector("#materialHarborAdminDock");
    const syncAdminVisibility = () => {
      if (adminDock && adminPanel) adminDock.hidden = adminPanel.hidden;
    };
    syncAdminVisibility();
    if (adminPanel && typeof MutationObserver !== "undefined") {
      new MutationObserver(syncAdminVisibility).observe(adminPanel, { attributes: true, attributeFilter: ["hidden"] });
    }

    function selectedCourse() {
      return courses.find((course) => course.courseId === selectedCourseId) || courses[0];
    }

    function syncLegacyFilters(course) {
      const trackButton = [...documentRef.querySelectorAll("[data-material-track-filter]")].find(
        (button) => button.dataset.materialTrackFilter === course.track,
      );
      if (trackButton && !trackButton.classList.contains("is-active")) trackButton.click();
      const courseButton = [...documentRef.querySelectorAll("[data-material-course]")].find(
        (button) => button.classList.contains("material-course-chip") && button.dataset.materialCourse === course.courseTitle,
      );
      if (courseButton && !courseButton.classList.contains("is-active")) courseButton.click();
    }

    function renderRecent(course) {
      const recentForCourse = recentRecords.filter((material) => material.courseId === course.courseId).slice(0, 3);
      const content = host.querySelector("#materialRecentContent");
      if (!content) return;
      if (recentForCourse.length) {
        content.innerHTML = recentForCourse
          .map(
            (material, index) => `
              <a href="${escapeHtml(material.link || "#materials")}">
                <span>${index === 0 ? "继续" : "最近"}</span>
                <strong>${escapeHtml(material.title)}</strong>
                <small>${escapeHtml(material.summary)}</small>
              </a>
            `,
          )
          .join("");
      } else {
        const startingPoint = [...course.notes, ...course.shelves, ...course.chapters][0];
        content.innerHTML = startingPoint
          ? `<a href="${escapeHtml(startingPoint.link || "#materials")}"><span>推荐起点</span><strong>${escapeHtml(
              startingPoint.title,
            )}</strong><small>这门课程还没有阅读记录，从这份资料开始建立航线。</small></a>`
          : `<div class="material-harbor-empty-inline"><strong>这颗课程行星尚无资料</strong><span>可通过投稿入口补充教材、笔记或章节。</span></div>`;
      }
      const total = Math.max(1, new Set([...course.shelves, ...course.notes, ...course.chapters].map((item) => item.id)).size);
      const opened = recentForCourse.length;
      const progressValue = Math.min(96, Math.round((opened / total) * 100));
      const dial = host.querySelector("#materialCourseProgress");
      if (dial) dial.textContent = `${progressValue}%`;
    }

    function renderResults() {
      const course = selectedCourse();
      const sectionRecords = searchMaterials(materials, {
        courseId: course.courseId,
        section: selectedSection,
        query: "",
        crossCourse,
      });
      const canonicalFilter = globalThis.ShuliMaterialCatalog?.filterMaterials;
      const filter = { query, chapter: facets.chapter, type: facets.type, source: facets.source, ...(facets.favorite ? { favorite: true } : {}) };
      const results = typeof canonicalFilter === "function"
        ? canonicalFilter(sectionRecords, filter)
        : sectionRecords.filter((material) => {
          const haystack = `${material.courseTitle || ""} ${material.title || ""} ${material.summary || ""} ${material.chapter || ""} ${material.type || ""}`.toLowerCase();
          return (!query || haystack.includes(query))
            && (!facets.chapter || material.chapter === facets.chapter)
            && (!facets.type || material.type === facets.type)
            && (!facets.source || material.sourceType === facets.source)
            && (!facets.favorite || material.favorite);
        });
      const title = host.querySelector("#materialHarborCourseTitle");
      const sectionTitle = host.querySelector("#materialHarborSectionTitle");
      const sectionCode = host.querySelector("#materialHarborSectionCode");
      const count = host.querySelector("#materialHarborResultCount");
      const list = host.querySelector("#materialHarborResultList");
      const shelfPortal = host.querySelector("#harborShelfPortal");
      const communityPortal = host.querySelector("#harborCommunityPortal");
      if (title) title.textContent = course.courseTitle;
      if (sectionTitle) sectionTitle.textContent = SECTION_LABELS[selectedSection];
      if (sectionCode) sectionCode.textContent = `${selectedSection.toUpperCase()} / ${crossCourse ? "ALL COURSES" : course.courseTitle}`;
      if (count) count.textContent = `${results.length} 条记录`;
      if (list) {
        list.innerHTML = results.length
          ? results.map((material) => renderMaterialCard(material, selectedSection)).join("")
          : `<div class="material-harbor-empty"><span aria-hidden="true">◇</span><div><h3>这一舱暂时是空的</h3><p>${
              query ? "没有匹配的资料，请缩短关键词或切换跨课程搜索。" : `当前课程还没有${SECTION_LABELS[selectedSection]}。`
            }</p></div></div>`;
      }
      if (shelfPortal) shelfPortal.hidden = selectedSection !== "shelves" || Boolean(query);
      if (communityPortal) communityPortal.hidden = selectedSection !== "notes";
      host.querySelectorAll("[data-harbor-section]").forEach((button) => {
        const active = button.dataset.harborSection === selectedSection;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-current", active ? "page" : "false");
        const badge = button.querySelector("span");
        if (badge) badge.textContent = String(course[button.dataset.harborSection]?.length || 0).padStart(2, "0");
      });
      renderRecent(course);
    }

    function chooseCourse(courseId, focusWorkspace = true) {
      if (!courses.some((course) => course.courseId === courseId)) return;
      selectedCourseId = courseId;
      storage?.setItem(COURSE_STORAGE_KEY, selectedCourseId);
      host.querySelectorAll("[data-harbor-course]").forEach((button) => {
        const active = button.dataset.harborCourse === selectedCourseId;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", String(active));
      });
      host.querySelectorAll("[data-harbor-course-index]").forEach((button) => {
        const active = button.dataset.harborCourseIndex === selectedCourseId;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-current", active ? "true" : "false");
      });
      syncLegacyFilters(selectedCourse());
      const scoped = crossCourse ? materials : materials.filter((material) => material.courseId === selectedCourseId);
      const syncOptions = (selector, values, fallbackLabel) => {
        const select = host.querySelector(selector);
        if (!select) return;
        const previous = select.value;
        select.replaceChildren(new Option(fallbackLabel, ""), ...[...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, "zh-CN")).map((value) => new Option(value, value)));
        select.value = [...select.options].some((option) => option.value === previous) ? previous : "";
      };
      syncOptions("#materialHarborChapter", scoped.map((material) => material.chapter), "全部章节");
      syncOptions("#materialHarborType", scoped.map((material) => material.type), "全部类型");
      renderResults();
      if (focusWorkspace) host.querySelector(".material-harbor-workspace")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    host.querySelectorAll("[data-harbor-course]").forEach((button) => {
      button.addEventListener("click", () => chooseCourse(button.dataset.harborCourse));
    });
    host.querySelectorAll("[data-harbor-course-index]").forEach((button) => {
      button.addEventListener("click", () => chooseCourse(button.dataset.harborCourseIndex));
    });
    host.querySelectorAll("[data-harbor-section]").forEach((button) => {
      button.addEventListener("click", () => {
        selectedSection = resolveMaterialSection(button.dataset.harborSection);
        storage?.setItem(SECTION_STORAGE_KEY, selectedSection);
        renderResults();
      });
    });
    host.querySelector("#materialHarborSearch")?.addEventListener("input", (event) => {
      query = event.target.value.trim().toLowerCase();
      renderResults();
    });
    host.querySelector("[data-harbor-cross-course]")?.addEventListener("change", (event) => {
      crossCourse = event.target.checked;
      chooseCourse(selectedCourseId, false);
      renderResults();
    });
    [["#materialHarborChapter", "chapter"], ["#materialHarborType", "type"], ["#materialHarborSource", "source"]].forEach(([selector, key]) => {
      host.querySelector(selector)?.addEventListener("change", (event) => { facets[key] = event.target.value; renderResults(); });
    });
    host.querySelector("#materialHarborFavorite")?.addEventListener("change", (event) => { facets.favorite = event.target.checked; renderResults(); });
    host.addEventListener("click", (event) => {
      const jump = event.target.closest("[data-jump-course]");
      if (!jump) return;
      const legacy = [...documentRef.querySelectorAll("[data-jump-course]")].find(
        (candidate) =>
          candidate !== jump &&
          candidate.closest("#materialHarborApp") === null &&
          candidate.dataset.jumpCourse === jump.dataset.jumpCourse,
      );
      if (legacy) {
        event.preventDefault();
        legacy.click();
      }
    });

    chooseCourse(selectedCourseId, false);
    const cosmosRoot = host.querySelector("#materialCosmosRoot");
    const cosmosCanvas = host.querySelector("#materialCosmosCanvas");
    const materialsView = documentRef.querySelector("#materialsView");
    const cosmosStatus = host.querySelector(".material-cosmos-status");
    let cosmosController = null;
    let routeObserver = null;
    let themeObserver = null;
    let waitingForScene = false;

    const currentAppearance = () => documentRef.documentElement.dataset.theme === "dark" ? "dark" : "light";
    const syncCosmosRoute = () => {
      if (!cosmosController) return;
      if (!materialsView || materialsView.classList.contains("is-active")) cosmosController.resume?.();
      else cosmosController.pause?.();
    };
    const mountMaterialCosmos = () => {
      if (cosmosController || !cosmosCanvas || !cosmosRoot) return cosmosController;
      const sceneApi = globalThis.ShuliLearningCosmos3D;
      if (!sceneApi?.createView) {
        if (!waitingForScene) {
          waitingForScene = true;
          globalThis.addEventListener("shuli:learning-cosmos-3d-ready", mountMaterialCosmos, { once: true });
        }
        return null;
      }
      waitingForScene = false;
      try {
        cosmosController = sceneApi.createView({
          canvas: cosmosCanvas,
          root: cosmosRoot,
          galaxies: materialGalaxies,
          visualMode: "materials",
          appearance: currentAppearance(),
          elements: {
            back: host.querySelector("[data-material-cosmos-back]"),
            reset: host.querySelector("[data-material-cosmos-reset]"),
            tooltip: host.querySelector(".material-cosmos-tooltip"),
            fallback: host.querySelector(".material-cosmos-fallback"),
            fallbackList: host.querySelector("[data-material-cosmos-fallback-list]"),
            galaxyList: host.querySelector("[data-material-cosmos-galaxies]"),
            chapterList: host.querySelector("[data-material-cosmos-courses]"),
          },
          onSelectChapter(payload) {
            const courseId = payload?.chapter?.courseId || payload?.chapterId;
            chooseCourse(courseId, false);
            if (cosmosStatus) cosmosStatus.textContent = `已选择 ${selectedCourse().courseTitle}，下方资料工作区已同步。`;
          },
        });
        host.dataset.cosmosMounted = "true";
        if (cosmosStatus) cosmosStatus.textContent = "选择学科星系，进入后可拖拽并聚焦课程行星。";
        syncCosmosRoute();
      } catch (error) {
        cosmosRoot.classList.add("is-fallback");
        const fallback = host.querySelector(".material-cosmos-fallback");
        if (fallback) fallback.hidden = false;
        if (cosmosStatus) cosmosStatus.textContent = "3D 星图未能启动，请使用下方课程列表。";
        console.warn("Materials cosmos failed to mount", error);
      }
      return cosmosController;
    };

    if (typeof MutationObserver === "function") {
      if (materialsView) {
        routeObserver = new MutationObserver(syncCosmosRoute);
        routeObserver.observe(materialsView, { attributes: true, attributeFilter: ["class"] });
      }
      themeObserver = new MutationObserver(() => cosmosController?.setAppearance?.(currentAppearance()));
      themeObserver.observe(documentRef.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    }
    mountMaterialCosmos();

    return {
      courses,
      materials,
      render: renderResults,
      chooseCourse,
      get cosmosController() { return cosmosController; },
      destroy() {
        routeObserver?.disconnect();
        themeObserver?.disconnect();
        cosmosController?.destroy?.();
      },
    };
  }

  function mountMaterialsHarbor(options = {}) {
    const documentRef = options.document || (typeof document !== "undefined" ? document : null);
    const storage = options.storage || (typeof localStorage !== "undefined" ? localStorage : null);
    if (!documentRef) return null;
    if (options.embedded || options.host) return mountEmbeddedResourceBay(options);
    const host = documentRef.querySelector("#materialHarborApp");
    const library = documentRef.querySelector(".material-layout.material-library");
    if (!host || !library || host.dataset.mounted === "true") return null;

    const materials = [...(Array.isArray(options.materials) ? options.materials : []), ...collectDomMaterials(documentRef)]
      .map(normalizeEmbeddedMaterial)
      .reduce((records, record) => {
        if (!records.some((item) => item.id === record.id)) records.push(record);
        return records;
      }, []);
    const courses = collectCourses(documentRef, materials);
    if (!courses.length) return null;
    const progress = readProgress(storage);
    const bookmarked = new Set(progress.materialBookmarks.map(String));
    materials.forEach((material) => { material.favorite = Boolean(material.favorite || bookmarked.has(String(material.id))); });

    let selectedCourseId = storage?.getItem(COURSE_STORAGE_KEY) || courses[0].courseId;
    if (!courses.some((course) => course.courseId === selectedCourseId)) selectedCourseId = courses[0].courseId;
    let selectedSection = resolveMaterialSection(storage?.getItem(SECTION_STORAGE_KEY));
    let query = "";
    const facets = { chapter: "", type: "", source: "", favorite: false };

    const courseChips = courses.map((course) => `<button type="button" data-harbor-course-index="${escapeHtml(course.courseId)}">${escapeHtml(course.courseTitle)}</button>`).join("");

    host.innerHTML = `
      <section class="material-archive" aria-labelledby="materialsArchiveTitle">
        <header class="material-archive-bar">
          <div class="material-archive-heading">
            <h1 id="materialsArchiveTitle">资料档案馆</h1>
          </div>
          <label class="material-archive-search">
            <span class="sr-only">搜索全部资料</span>
            <input id="materialHarborSearch" type="search" placeholder="搜索教材、笔记、章节或公式" autocomplete="off">
            <kbd>Ctrl K</kbd>
          </label>
          <a class="button primary material-archive-submit" href="material-submit.html">导入资料</a>
        </header>

        <div class="material-archive-dashboard">
          <div class="material-course-dial-wrap">
            <div class="material-course-dial" data-material-archive-dial tabindex="0" role="slider" aria-label="拖动圆环切换课程" aria-valuemin="1" aria-valuemax="${courses.length}" aria-valuenow="1">
              <div class="material-course-dial-bezel" aria-hidden="true"></div>
              <div class="material-course-dial-track" aria-hidden="true"></div>
              <div class="material-course-dial-scale" aria-hidden="true"></div>
              <span class="material-course-dial-pointer" aria-hidden="true"></span>
              <button class="material-course-dial-center" type="button" data-material-course-selector-toggle aria-expanded="false" aria-controls="materialCourseSelector">
                <span>当前课程</span>
                <strong id="materialHarborCourseTitle"></strong>
                <small id="materialCourseCount"></small>
                <em>更换学科</em>
              </button>
              <span class="material-course-dial-handle" aria-hidden="true"></span>
            </div>
            <div id="materialCourseSelector" class="material-course-selector" data-material-course-selector hidden>
              <header><span>选择学科</span><button type="button" data-material-course-selector-close aria-label="关闭学科选择器">×</button></header>
              <div class="material-course-selector-grid">${courseChips}</div>
            </div>
          </div>

          <div class="material-archive-controls">
            <nav class="material-harbor-sections" aria-label="资料分类">
              <button type="button" data-harbor-section="shelves">教材 <span></span></button>
              <button type="button" data-harbor-section="notes">笔记 <span></span></button>
              <button type="button" data-harbor-section="chapters">章节 <span></span></button>
            </nav>
            <div class="material-harbor-facets" aria-label="资料筛选">
              <label><span>章节</span><select id="materialHarborChapter"><option value="">全部章节</option></select></label>
              <label><span>类型</span><select id="materialHarborType"><option value="">全部类型</option></select></label>
              <label><span>来源</span><select id="materialHarborSource"><option value="">全部来源</option><option value="obsidian">Obsidian</option><option value="builtin">内置资料</option><option value="community">社区</option><option value="personal">个人素材</option></select></label>
              <label class="material-harbor-favorite"><input id="materialHarborFavorite" type="checkbox"><span>收藏</span></label>
            </div>
            <p class="material-archive-search-mode" id="materialArchiveSearchMode">当前课程内浏览；输入关键词后自动搜索全部课程。</p>
          </div>
        </div>

        <section class="material-harbor-results" aria-labelledby="materialHarborSectionTitle">
          <header>
            <div><p class="post-meta" id="materialHarborSectionCode"></p><h2 id="materialHarborSectionTitle"></h2></div>
            <span id="materialHarborResultCount"></span>
          </header>
          <div id="materialHarborResultList" class="material-harbor-result-list material-archive-list"></div>
        </section>

        <details class="material-archive-aux">
          <summary>书架、投稿与资料维护</summary>
          <div id="harborShelfPortal"></div>
          <div id="harborCommunityPortal"></div>
          <div id="harborAdminPortal"></div>
        </details>
      </section>`;

    const shelf = library.querySelector(".reference-shelf");
    const community = library.querySelector(".community-material-section");
    const adminPanel = documentRef.querySelector("#materialAdminPanel");
    if (shelf) host.querySelector("#harborShelfPortal")?.append(shelf);
    if (community) host.querySelector("#harborCommunityPortal")?.append(community);
    if (adminPanel) host.querySelector("#harborAdminPortal")?.append(adminPanel);
    library.classList.add("is-harbor-mounted", "is-direct-archive");
    host.dataset.mounted = "true";

    const selectedCourse = () => courses.find((course) => course.courseId === selectedCourseId) || courses[0];
    const syncOptions = (selector, values, fallbackLabel) => {
      const select = host.querySelector(selector);
      if (!select) return;
      const previous = select.value;
      select.replaceChildren(new Option(fallbackLabel, ""), ...[...new Set(values.filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, "zh-CN"))
        .map((value) => new Option(value, value)));
      select.value = [...select.options].some((option) => option.value === previous) ? previous : "";
    };

    function archiveCard(material) {
      const href = material.link || "#materials";
      return `<article class="material-archive-row material-harbor-card" data-material-id="${escapeHtml(material.id)}" data-material-source="${escapeHtml(material.sourceType)}">
        <span class="material-archive-filemark" aria-hidden="true">${selectedSection === "notes" ? "记" : selectedSection === "chapters" ? "章" : "册"}</span>
        <div class="material-archive-row-main">
          <p><span data-material-result-course>${escapeHtml(material.courseTitle)}</span><span>${escapeHtml(material.chapter || "综合")}</span><span>${escapeHtml(material.type || SECTION_LABELS[selectedSection])}</span></p>
          <h3>${escapeHtml(material.title)}</h3>
          <small>${escapeHtml(material.summary)}</small>
        </div>
        <a class="material-archive-open" href="${escapeHtml(href)}" aria-label="阅读 ${escapeHtml(material.title)}">打开 <span aria-hidden="true">↗</span></a>
      </article>`;
    }

    function renderResults() {
      const course = selectedCourse();
      const crossCourse = Boolean(query);
      const sectionRecords = searchMaterials(materials, { courseId: course.courseId, section: selectedSection, query: "", crossCourse });
      const canonicalFilter = globalThis.ShuliMaterialCatalog?.filterMaterials;
      const filter = { query, chapter: facets.chapter, type: facets.type, source: facets.source, ...(facets.favorite ? { favorite: true } : {}) };
      const results = typeof canonicalFilter === "function"
        ? canonicalFilter(sectionRecords, filter)
        : sectionRecords.filter((material) => {
          const haystack = `${material.courseTitle} ${material.title} ${material.summary} ${material.chapter} ${material.type}`.toLocaleLowerCase("zh-CN");
          return (!query || haystack.includes(query))
            && (!facets.chapter || material.chapter === facets.chapter)
            && (!facets.type || material.type === facets.type)
            && (!facets.source || material.sourceType === facets.source)
            && (!facets.favorite || material.favorite);
        });
      host.querySelector("#materialHarborCourseTitle").textContent = course.courseTitle;
      host.querySelector("#materialCourseCount").textContent = `${new Set([...course.shelves, ...course.notes, ...course.chapters].map((item) => item.id)).size} 份归档`;
      host.querySelector("#materialHarborSectionTitle").textContent = query ? `“${query}”的搜索结果` : SECTION_LABELS[selectedSection];
      host.querySelector("#materialHarborSectionCode").textContent = query ? "全部课程" : course.courseTitle;
      host.querySelector("#materialHarborResultCount").textContent = `${results.length} 条记录`;
      host.querySelector("#materialArchiveSearchMode").textContent = query ? "正在搜索全部课程；清空关键词即可返回当前课程。" : "当前课程内浏览；输入关键词后自动搜索全部课程。";
      host.querySelector("#materialHarborResultList").innerHTML = results.length
        ? results.map(archiveCard).join("")
        : `<div class="material-harbor-empty"><span aria-hidden="true">◇</span><div><h3>没有找到资料</h3><p>${query ? "试试更短的关键词，或切换资料分类。" : `当前课程还没有${SECTION_LABELS[selectedSection]}。`}</p></div></div>`;
      host.querySelectorAll("[data-harbor-section]").forEach((button) => {
        const active = button.dataset.harborSection === selectedSection;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-current", active ? "page" : "false");
        button.querySelector("span").textContent = String(searchMaterials(materials, { courseId: course.courseId, section: button.dataset.harborSection }).length).padStart(2, "0");
      });
    }

    function chooseCourse(courseId, focusResults = false) {
      const index = courses.findIndex((course) => course.courseId === courseId);
      if (index < 0) return;
      selectedCourseId = courseId;
      storage?.setItem(COURSE_STORAGE_KEY, selectedCourseId);
      const dial = host.querySelector("[data-material-archive-dial]");
      dial.style.setProperty("--dial-angle", `${(360 / courses.length) * index}deg`);
      dial.setAttribute("aria-valuenow", String(index + 1));
      dial.setAttribute("aria-valuetext", courses[index].courseTitle);
      host.querySelectorAll("[data-harbor-course-index]").forEach((button) => {
        const active = button.dataset.harborCourseIndex === selectedCourseId;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", String(active));
      });
      const scoped = materials.filter((material) => material.courseId === selectedCourseId);
      syncOptions("#materialHarborChapter", scoped.map((material) => material.chapter), "全部章节");
      syncOptions("#materialHarborType", scoped.map((material) => material.type), "全部类型");
      renderResults();
      if (focusResults) host.querySelector(".material-harbor-results")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    const courseSelector = host.querySelector("[data-material-course-selector]");
    const courseSelectorToggle = host.querySelector("[data-material-course-selector-toggle]");
    const setCourseSelectorOpen = (open) => {
      const next = Boolean(open);
      courseSelector.hidden = !next;
      courseSelectorToggle.setAttribute("aria-expanded", String(next));
      host.querySelector(".material-course-dial-wrap")?.classList.toggle("is-selector-open", next);
      if (next) courseSelector.querySelector(".is-active")?.focus();
    };
    courseSelectorToggle.addEventListener("pointerdown", (event) => event.stopPropagation());
    courseSelectorToggle.addEventListener("click", (event) => {
      event.stopPropagation();
      setCourseSelectorOpen(courseSelector.hidden);
    });
    host.querySelector("[data-material-course-selector-close]")?.addEventListener("click", () => setCourseSelectorOpen(false));
    host.querySelectorAll("[data-harbor-course-index]").forEach((button) => button.addEventListener("click", () => {
      chooseCourse(button.dataset.harborCourseIndex);
      setCourseSelectorOpen(false);
      courseSelectorToggle.focus();
    }));
    host.querySelectorAll("[data-harbor-section]").forEach((button) => button.addEventListener("click", () => {
      selectedSection = resolveMaterialSection(button.dataset.harborSection);
      storage?.setItem(SECTION_STORAGE_KEY, selectedSection);
      renderResults();
    }));
    host.querySelector("#materialHarborSearch")?.addEventListener("input", (event) => { query = event.target.value.trim().toLocaleLowerCase("zh-CN"); renderResults(); });
    [["#materialHarborChapter", "chapter"], ["#materialHarborType", "type"], ["#materialHarborSource", "source"]].forEach(([selector, key]) => host.querySelector(selector)?.addEventListener("change", (event) => { facets[key] = event.target.value; renderResults(); }));
    host.querySelector("#materialHarborFavorite")?.addEventListener("change", (event) => { facets.favorite = event.target.checked; renderResults(); });

    const dial = host.querySelector("[data-material-archive-dial]");
    let dragging = false;
    const chooseFromPointer = (event) => {
      const bounds = dial.getBoundingClientRect();
      const x = event.clientX - (bounds.left + bounds.width / 2);
      const y = event.clientY - (bounds.top + bounds.height / 2);
      const angle = normalizeDialAngle((Math.atan2(y, x) * 180) / Math.PI + 90);
      const index = courseIndexFromAngle(angle, courses.length);
      if (index >= 0) chooseCourse(courses[index].courseId);
    };
    dial.addEventListener("pointerdown", (event) => { dragging = true; dial.setPointerCapture?.(event.pointerId); dial.classList.add("is-dragging"); chooseFromPointer(event); });
    dial.addEventListener("pointermove", (event) => { if (dragging) chooseFromPointer(event); });
    const endDial = () => { dragging = false; dial.classList.remove("is-dragging"); };
    dial.addEventListener("pointerup", endDial);
    dial.addEventListener("pointercancel", endDial);
    dial.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const current = courses.findIndex((course) => course.courseId === selectedCourseId);
      const delta = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1;
      chooseCourse(courses[(current + delta + courses.length) % courses.length].courseId);
    });
    dial.addEventListener("wheel", (event) => {
      event.preventDefault();
      const current = courses.findIndex((course) => course.courseId === selectedCourseId);
      chooseCourse(courses[(current + (event.deltaY >= 0 ? 1 : -1) + courses.length) % courses.length].courseId);
    }, { passive: false });
    documentRef.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !courseSelector.hidden) {
        setCourseSelectorOpen(false);
        courseSelectorToggle.focus();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && documentRef.querySelector("#materialsView")?.classList.contains("is-active")) {
        event.preventDefault();
        host.querySelector("#materialHarborSearch")?.focus();
      }
    });

    chooseCourse(selectedCourseId);
    return { courses, materials, render: renderResults, chooseCourse, destroy() {} };
  }

  return {
    buildMaterialGalaxies,
    collectCourses,
    collectDomMaterials,
    courseIndexFromAngle,
    groupMaterials,
    inferMaterialGalaxy,
    mountMaterialsHarbor,
    mountEmbeddedResourceBay,
    materialsForSubject,
    normalizeDialAngle,
    resolveMaterialSection,
    resolveReaderPaperForTheme,
    searchMaterials,
  };
});
