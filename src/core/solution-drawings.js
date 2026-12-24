// The editable scene lives only in this tab. Submission includes pixels, captions and text.
(() => {
  "use strict";
  const drafts = new Map();
  const controllers = new WeakMap();
  const valid = value => typeof value === "string" && value.length < 1400000 && /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(value);
  let modal;

  function illustrate(scene, commit) {
    if (modal) return;
    const dialog = document.createElement("dialog");
    modal = dialog;
    dialog.className = "solution-drawing-dialog";
    dialog.setAttribute("aria-label", "绘制解法插图");
    dialog.innerHTML = `<header><strong>解法插图</strong>
      <span role="status">正在打开画布…</span>
      <button type="button" class="button ghost small">取消</button>
      <button type="button" class="button primary small" disabled>${scene ? "更新插图" : "插入解法"}</button></header>`;
    const [cancel, insert] = dialog.querySelectorAll("button");
    const message = dialog.querySelector('[role="status"]');
    const frame = document.createElement("iframe");
    frame.title = "解法绘图工作台";
    frame.dataset.solutionFrame = "";
    frame.solutionScene = scene && structuredClone(scene);
    frame.addEventListener("solution-ready", () => {
      message.textContent = "提交时只保留插图，草稿可继续编辑";
      insert.disabled = false;
    });
    frame.src = "./workspace.html?solution=1";
    cancel.onclick = () => dialog.close();
    dialog.onclose = () => {
      dialog.remove();
      modal = null;
    };
    insert.onclick = async () => {
      insert.disabled = true;
      message.textContent = "正在生成插图…";
      try {
        const output = await frame.contentWindow.ShuliWorkbench.exportIllustration();
        if (!dialog.open) return;
        if (!valid(output.image)) throw new Error("生成失败，请重试。");
        dialog.close();
        commit({ image: output.image, scene: structuredClone(output.scene) });
      } catch (error) {
        message.textContent = error.message;
        insert.disabled = false;
      }
    };
    dialog.append(frame);
    document.body.append(dialog);
    dialog.showModal();
  }

  function payload(draft) {
    const parts = draft.parts.map(p => p.trim());
    const content = parts.join("\n\n").trim();
    if (!draft.figures.length) return { content };
    return { content, parts, figures: draft.figures.map(({ caption, image }) => ({ caption: caption.trim(), image })) };
  }

  function render(item, format, escape) {
    if (!item.figures?.length || item.parts?.length !== item.figures.length + 1) return format(item.content);
    return item.parts.map((part, i) => {
      const figure = item.figures[i];
      if (!figure) return format(part);
      const local = valid(figure.image);
      return format(part) + `<figure class="solution-figure">
        <img alt="解法插图 ${i+1}" ${local ? 'src="'+figure.image+'"' : 'hidden data-figure="'+i+'"'} />
        ${local ? "" : '<span role="status">加载插图中…</span>'}
        <figcaption>图 ${i+1}${figure.caption ? "　" + escape(figure.caption) : ""}</figcaption></figure>`;
    }).join("");
  }

  function loadFigures(list, request) {
    for (const entry of list.querySelectorAll("details.discussion-entry")) {
      const show = () => {
        if (!entry.open) return;
        const id = entry.closest("[data-feed-row]").dataset.feedRow;
        for (const img of entry.querySelectorAll("img[data-figure]:not([data-loading])")) {
          img.dataset.loading = "";
          const status = img.nextElementSibling;
          status.textContent = "加载插图中…";
          request("/api/discussions/" + encodeURIComponent(id) + "/figures/" + img.dataset.figure)
            .then(({ image }) => {
              if (!valid(image)) throw new Error();
              if (!entry.isConnected) return;
              img.src = image;
              img.hidden = false;
              status.remove();
              delete img.dataset.figure;
            }).catch(() => {
              delete img.dataset.loading;
              status.textContent = "插图暂时不可用，重新展开可重试。";
            });
        }
      };
      entry.addEventListener("toggle", show);
      show();
    }
  }

  function bind(box, key, format, escape, typeset) {
    if (!box) return;
    const title = box.querySelector("#solutionTitleInput");
    const blocks = box.querySelector(".solution-blocks");
    const preview = box.querySelector(".solution-preview");
    const previewBtn = box.querySelector("[data-preview]");
    const add = box.querySelector("[data-illustrate]");
    const draft = drafts.get(key) || { title: "", parts: [""], figures: [] };
    const remember = () => { if (box.isConnected) drafts.set(key, draft); };
    let active = 0;
    title.value = draft.title;
    title.oninput = () => { draft.title = title.value; remember(); };
    const paint = (focusIndex, cursor) => {
      blocks.replaceChildren();
      draft.parts.forEach((part, index) => {
        const area = document.createElement("textarea");
        if (!index) area.id = "solutionContentInput";
        area.rows = draft.figures.length ? 3 : 6;
        area.setAttribute("aria-label", "解法内容，第 " + (index+1) + " 段");
        area.placeholder = index ? "继续写推导或结论…" : "写下思路与推导，支持 $公式$ 和 $$独立公式$$。";
        area.value = part;
        area.onfocus = () => { active = index; };
        area.oninput = () => { draft.parts[index] = area.value; remember(); };
        blocks.append(area);
        const figure = draft.figures[index];
        if (!figure) return;
        const card = document.createElement("figure");
        card.className = "solution-figure is-draft";
        card.innerHTML = `<img alt="解法插图 ${index+1}">
          <figcaption><strong>图 ${index+1}</strong><input aria-label="图 ${index+1} 图注" placeholder="添加图注（选填）" maxlength="120">
          <button type="button" class="button ghost small">编辑</button>
          <button type="button" class="button ghost small">移除</button></figcaption>`;
        const input = card.querySelector("input");
        input.value = figure.caption;
        input.oninput = () => { figure.caption = input.value; remember(); };
        card.querySelector("img").src = figure.image;
        const [edit, remove] = card.querySelectorAll("button");
        edit.onclick = () => illustrate(figure.scene, next => {
          Object.assign(figure, next);
          card.querySelector("img").src = figure.image;
          remember();
        });
        remove.onclick = () => {
          draft.figures.splice(index, 1);
          draft.parts.splice(index, 2, draft.parts.slice(index, index+2).join(""));
          remember();
          paint(index, part.length);
        };
        blocks.append(card);
      });
      add.disabled = draft.figures.length >= 4;
      add.textContent = add.disabled ? "已插入 4 幅图" : "插入绘图";
      if (focusIndex != null) {
        active = focusIndex;
        const area = blocks.querySelectorAll("textarea")[active];
        area.focus();
        area.setSelectionRange(cursor, cursor);
      }
    };
    add.onclick = () => {
      const index = active;
      const area = blocks.querySelectorAll("textarea")[index];
      const at = area.selectionStart;
      const text = area.value;
      illustrate(null, output => {
        draft.parts.splice(index, 1, text.slice(0, at), text.slice(at));
        draft.figures.splice(index, 0, { ...output, caption: "" });
        remember();
        paint(index+1, 0);
      });
    };
    const setPreview = visible => {
      preview.hidden = !visible;
      blocks.hidden = add.hidden = visible;
      previewBtn.textContent = visible ? "继续编辑" : "预览解法";
      previewBtn.setAttribute("aria-pressed", String(visible));
      if (visible) {
        preview.innerHTML = render(payload(draft), format, escape) || "写下解法或插入绘图后，即可在这里预览。";
        typeset(preview);
      } else preview.replaceChildren();
    };
    previewBtn.onclick = () => setPreview(preview.hidden);
    controllers.set(box, {
      read: () => payload(draft),
      reset() {
        drafts.delete(key);
        draft.title = title.value = "";
        draft.parts = [""];
        draft.figures = [];
        active = 0;
        setPreview(false);
        paint();
      },
    });
    paint();
  }

  window.ShuliSolutions = {
    bind, render, loadFigures,
    controller: box => controllers.get(box),
    clear() { modal?.close(); drafts.clear(); },
  };
})();
