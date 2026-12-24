(function initLearningWorkspace(globalScope) {
  "use strict";

  const DAY_MS = 86_400_000;
  const MAX_AVATAR_LENGTH = 280_000;
  const IMAGE_DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i;

  function text(value, maxLength) {
    return String(value ?? "").trim().slice(0, maxLength);
  }

  function normalizeNickname(value) {
    const readable = String(value ?? "")
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .replace(/\s+/g, " ");
    return Array.from(readable).slice(0, 12).join("");
  }

  function finiteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function normalizeAvatar(input) {
    const value = text(input?.value, MAX_AVATAR_LENGTH);
    if (input?.kind === "image" && value.length <= MAX_AVATAR_LENGTH && IMAGE_DATA_URL.test(value)) {
      return { kind: "image", value };
    }
    return { kind: "default", value: "" };
  }

  function normalizeNote(input, index) {
    if (!input || typeof input !== "object") return null;
    const id = text(input.id, 80) || `note-${index}`;
    const title = text(input.title, 80);
    const body = text(input.body, 800);
    if (!title && !body) return null;
    const tags = (Array.isArray(input.tags) ? input.tags : [])
      .map((tag) => text(tag, 40))
      .filter(Boolean)
      .slice(0, 12);
    return {
      id,
      title,
      body,
      subjectId: text(input.subjectId, 80),
      courseId: text(input.courseId, 80),
      course: text(input.course, 80),
      chapterId: text(input.chapterId, 80),
      chapter: text(input.chapter, 80),
      tags,
      updatedAt: Math.max(0, finiteNumber(input.updatedAt, 0)),
    };
  }

  function normalizeCard(input, index) {
    if (!input || typeof input !== "object") return null;
    const front = text(input.front, 300);
    const back = text(input.back, 600);
    if (!front && !back) return null;
    return {
      id: text(input.id, 80) || `card-${index}`,
      front,
      back,
      dueAt: Math.max(0, finiteNumber(input.dueAt, 0)),
      intervalDays: Math.max(0, Math.min(3650, finiteNumber(input.intervalDays, 0))),
      repetitions: Math.max(0, Math.min(999, Math.trunc(finiteNumber(input.repetitions, 0)))),
      updatedAt: Math.max(0, finiteNumber(input.updatedAt, 0)),
    };
  }

  function normalizeWorkspace(input) {
    const source = input && typeof input === "object" ? input : {};
    return {
      avatar: normalizeAvatar(source.avatar),
      notes: (Array.isArray(source.notes) ? source.notes : []).slice(0, 80).map(normalizeNote).filter(Boolean),
      cards: (Array.isArray(source.cards) ? source.cards : []).slice(0, 120).map(normalizeCard).filter(Boolean),
    };
  }

  function snapToolboxPosition({ x = 0, y = 0, width = 320, height = 390, viewportWidth = 0, viewportHeight = 0, margin = 12 } = {}) {
    const maxX = Math.max(margin, finiteNumber(viewportWidth) - finiteNumber(width) - margin);
    const maxY = Math.max(margin, finiteNumber(viewportHeight) - finiteNumber(height) - margin);
    const clampedY = Math.max(margin, Math.min(maxY, finiteNumber(y, margin)));
    const leftX = margin;
    const rightX = maxX;
    const edge = finiteNumber(x) + finiteNumber(width) / 2 < finiteNumber(viewportWidth) / 2 ? "left" : "right";
    return { x: edge === "left" ? leftX : rightX, y: clampedY, edge };
  }

  function reviewMemoryCard(card, rating, now = Date.now()) {
    const normalized = normalizeCard(card, 0) || normalizeCard({ id: card?.id, front: "", back: "" }, 0);
    if (!normalized) return null;
    if (rating === "later") {
      return { ...normalized, repetitions: 0, intervalDays: 0, dueAt: now + 10 * 60_000, updatedAt: now };
    }
    const repetitions = normalized.repetitions + 1;
    const intervalDays = repetitions === 1 ? 2 : Math.max(4, Math.round((normalized.intervalDays || 2) * 1.8));
    return { ...normalized, repetitions, intervalDays, dueAt: now + intervalDays * DAY_MS, updatedAt: now };
  }

  const api = { normalizeNickname, normalizeWorkspace, snapToolboxPosition, reviewMemoryCard, MAX_AVATAR_LENGTH };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (globalScope) globalScope.ShuliLearningWorkspace = api;
})(typeof window !== "undefined" ? window : globalThis);
