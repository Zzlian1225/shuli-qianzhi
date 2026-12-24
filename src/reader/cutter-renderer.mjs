const STATE_COPY = Object.freeze({
  idle: "裁纸刀未启用",
  armed: "沿需要摘取的区域自由划线",
  drawing: "松开笔尖即可闭合轮廓",
  closed: "轮廓已闭合",
  preview: "确认后将无损保存到个人素材库",
  committing: "正在生成高清素材…",
  saved: "素材已保存，可在手账中贴入",
});

const VALIDATION_COPY = Object.freeze({
  "too-few-points": "轮廓点太少，请重新圈选",
  "too-short": "划线太短，请圈出完整区域",
  "too-small": "区域太小，请扩大裁剪范围",
  "self-intersecting": "轮廓交叉过多，请简化路径",
  "capture-lost": "输入中断，请重新划线",
});

const MAX_OVERLAY_DIMENSION = 16_384;
const MAX_OVERLAY_PIXELS = 16 * 1024 * 1024;

export function boundedOverlayScale({ width, height, devicePixelRatio = 1 } = {}) {
  const safeWidth = Math.max(1, Number(width) || 1);
  const safeHeight = Math.max(1, Number(height) || 1);
  const preferred = Math.max(1, Math.min(3, Number(devicePixelRatio) || 1));
  return Math.min(
    preferred,
    MAX_OVERLAY_DIMENSION / safeWidth,
    MAX_OVERLAY_DIMENSION / safeHeight,
    Math.sqrt(MAX_OVERLAY_PIXELS / (safeWidth * safeHeight)),
  );
}

function resizeOverlay(overlay, sourceSize) {
  const width = Math.max(1, Number(sourceSize.width));
  const height = Math.max(1, Number(sourceSize.height));
  const ratio = boundedOverlayScale({ width, height, devicePixelRatio: globalThis.devicePixelRatio || 1 });
  overlay.width = Math.round(width * ratio);
  overlay.height = Math.round(height * ratio);
  overlay.style.width = `${width}px`;
  overlay.style.height = `${height}px`;
  return { ratio, width, height };
}

function drawPath(context, path) {
  if (!Array.isArray(path) || path.length < 2) return;
  context.beginPath();
  path.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
}

export function createCutterRenderer({ overlay, actions, stage, sourceSurface, statusOutput } = {}) {
  if (!overlay || !actions || !stage || !sourceSurface) throw new TypeError("cutter renderer elements are required");
  let liftTimer = 0;

  function render(state) {
    const size = sourceSurface.getSourceSize();
    const { ratio, width, height } = resizeOverlay(overlay, size);
    const context = overlay.getContext("2d");
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const path = state.closedPath || state.rawPath || [];
    const active = ["armed", "drawing", "closed", "preview", "committing", "saved"].includes(state.status);
    overlay.hidden = !active;
    overlay.style.pointerEvents = ["armed", "drawing"].includes(state.status) ? "auto" : "none";

    if (path.length >= 2) {
      const edge = getComputedStyle(stage).getPropertyValue("--reader-cut-edge").trim() || "#00676b";
      context.lineCap = "round";
      context.lineJoin = "round";
      if (["closed", "preview", "committing", "saved"].includes(state.status)) {
        drawPath(context, path);
        context.closePath();
        context.fillStyle = "rgba(4, 18, 24, 0.08)";
        context.fill();
      }
      drawPath(context, path);
      context.strokeStyle = "rgba(255, 255, 255, 0.92)";
      context.lineWidth = 5;
      context.stroke();
      drawPath(context, path);
      context.strokeStyle = edge;
      context.lineWidth = 2.2;
      context.setLineDash(state.status === "drawing" ? [8, 5] : []);
      context.stroke();
      context.setLineDash([]);
    }

    const showActions = ["preview", "committing", "saved"].includes(state.status);
    actions.hidden = !showActions;
    actions.querySelectorAll("button").forEach((button) => { button.disabled = state.status === "committing"; });
    const previewActions = actions.querySelector("#readerCutPreviewActions");
    const resultActions = actions.querySelector("#readerCutResultActions");
    if (previewActions) previewActions.hidden = state.status === "saved";
    if (resultActions) resultActions.hidden = state.status !== "saved";
    if (statusOutput) statusOutput.textContent = state.error || VALIDATION_COPY[state.validationCode] || STATE_COPY[state.status] || "裁纸刀";
    stage.classList.toggle("is-cutting", ["armed", "drawing"].includes(state.status));
    stage.classList.toggle("reader-cut-preview", ["preview", "committing", "saved"].includes(state.status));
    if (state.status === "preview") {
      clearTimeout(liftTimer);
      stage.dataset.cutLift = "active";
      liftTimer = setTimeout(() => { stage.dataset.cutLift = "settled"; }, 240);
    }
    if (["idle", "armed"].includes(state.status)) delete stage.dataset.cutLift;
  }

  return Object.freeze({
    render,
    dispose() {
      clearTimeout(liftTimer);
      overlay.getContext("2d")?.clearRect(0, 0, overlay.width, overlay.height);
      stage.classList.remove("is-cutting", "reader-cut-preview");
      actions.hidden = true;
    },
  });
}
