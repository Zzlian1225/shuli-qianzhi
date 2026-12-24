import { createNotebook } from "../model.mjs";
import { CANVAS_ENGINE_VERSION } from "./contracts.mjs";

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])]));
}

function semanticRecord(source) {
  const notebook = createNotebook(source);
  return {
    schemaVersion: notebook.schemaVersion,
    id: notebook.id,
    title: notebook.title,
    subjectId: notebook.subjectId,
    revision: notebook.revision,
    pages: notebook.pages.map((page) => ({
      schemaVersion: page.schemaVersion,
      id: page.id,
      order: page.order,
      sizeName: page.sizeName,
      orientation: page.orientation,
      size: page.size,
      template: page.template,
      objects: page.objects,
      revision: page.revision,
    })),
  };
}

function semanticJson(source) {
  return JSON.stringify(ordered(semanticRecord(source)));
}

function fnv1a64(text) {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, "0");
}

export function notebookSemanticDigest(source) {
  return `fnv1a64:${fnv1a64(semanticJson(source))}`;
}

export function migrateNotebookToCanvasV1(source) {
  const normalized = createNotebook(source);
  const migratedFromRevision = source?.canvasEngineVersion === CANVAS_ENGINE_VERSION
    ? Number(source.migratedFromRevision ?? normalized.revision)
    : normalized.revision;
  return deepFreeze({
    ...normalized,
    canvasEngineVersion: CANVAS_ENGINE_VERSION,
    migratedFromRevision: Number.isInteger(migratedFromRevision) && migratedFromRevision >= 0 ? migratedFromRevision : normalized.revision,
  });
}

export function validateMigratedNotebook(source, migrated) {
  if (!migrated || typeof migrated !== "object" || !Array.isArray(migrated.pages) || !migrated.pages.length) {
    throw new TypeError("migrated notebook requires explicit pages");
  }
  if (Number(migrated.canvasEngineVersion) !== CANVAS_ENGINE_VERSION) {
    throw new TypeError(`migrated notebook requires canvas engine version ${CANVAS_ENGINE_VERSION}`);
  }
  const sourceSemantic = semanticJson(source);
  const targetSemantic = semanticJson(migrated);
  return Object.freeze({
    ok: sourceSemantic === targetSemantic && Number(migrated?.canvasEngineVersion) === CANVAS_ENGINE_VERSION,
    sourceDigest: `fnv1a64:${fnv1a64(sourceSemantic)}`,
    targetDigest: `fnv1a64:${fnv1a64(targetSemantic)}`,
    canvasEngineVersion: Number(migrated?.canvasEngineVersion || 0),
  });
}
