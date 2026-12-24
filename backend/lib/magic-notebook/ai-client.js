/*
 * Provider request construction adapted from PenEcho 0.6.0.
 * Copyright (C) 2026 PenEcho authors and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Modified for 数理千知 on 2026-07-22: API-only provider, constrained answer
 * contract, deterministic quality gate, repair limit and privacy-safe output.
 */
"use strict";

const { verifyMathAnswer } = require("./answer-quality");

const SYSTEM_PROMPT = `你是固定纸张数学学习笔记中的严谨助教。只返回一个 JSON 对象，不要 Markdown 代码围栏或 HTML。
结构必须是：{"conclusion":"一句话结论","steps":[{"title":"短标题","content":"必要步骤","latex":"可选公式"}],"verification":{"status":"verified|warning|unverified","summary":"核验说明"},"mathChecks":[]}。
steps 必须为 1–5 条，总正文不超过 500 个中文字符；结论优先，禁止重复题意和空泛总结。
原始笔迹始终保留且位于上方，你只生成放在原笔迹下方的答案，绝不重绘、替换或删除原笔迹。
不确定、条件不足或证明无法确定性复核时必须明确 warning，禁止把可能错误的内容包装成已确认答案。`;

class MagicAiError extends Error {
  constructor(status, message, code, details) { super(message); this.name = "MagicAiError"; this.status = status; this.code = code; if (details) this.details = details; }
}

function configuredEndpoint(rawUrl, format) {
  let url;
  try { url = new URL(String(rawUrl || "")); } catch { throw new TypeError("AI_API_URL must be a valid URL"); }
  if (!/^https?:$/.test(url.protocol)) throw new TypeError("AI_API_URL must use HTTP or HTTPS");
  if (url.username || url.password) throw new TypeError("AI_API_URL must not contain credentials");
  url.search = ""; url.hash = "";
  const path = url.pathname.replace(/\/+$/, "");
  if (format === "openai") {
    if (/\/v1\/messages$/i.test(path)) throw new TypeError("AI_API_URL does not match openai format");
    url.pathname = /\/chat\/completions$/i.test(path) ? path : `${path}/chat/completions`.replace(/^\/\//, "/");
  } else {
    if (/\/chat\/completions$/i.test(path)) throw new TypeError("AI_API_URL does not match anthropic format");
    url.pathname = /\/v1\/messages$/i.test(path) ? path : `${path}/v1/messages`.replace(/^\/\//, "/");
  }
  return url.href;
}

function parseJsonAnswer(value) {
  const source = String(value || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(source); } catch { throw new MagicAiError(422, "AI response was not valid structured JSON.", "invalid_ai_json"); }
}

function responseText(format, payload) {
  if (format === "anthropic") return Array.isArray(payload?.content) ? payload.content.filter((block) => block?.type === "text").map((block) => block.text || "").join("\n") : "";
  return payload?.choices?.[0]?.message?.content || "";
}

function normalizeInput(input = {}) {
  const promptText = String(input.promptText || "").trim();
  if (!promptText || promptText.length > 6000) throw new MagicAiError(400, "promptText must contain 1–6000 characters.", "invalid_prompt");
  const sourceImageData = String(input.sourceImageData || "").trim();
  if (sourceImageData && (!/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(sourceImageData) || sourceImageData.length > 1_800_000)) {
    throw new MagicAiError(400, "sourceImageData must be a supported image under 1.8 MB.", "invalid_source_image");
  }
  return {
    promptText,
    promptMode: ["hint", "solution", "proof", "check", "plot"].includes(input.promptMode) ? input.promptMode : "solution",
    sourceObjectIds: Array.isArray(input.sourceObjectIds) ? input.sourceObjectIds.slice(0, 100).map(String) : [],
    sourceBox: input.sourceBox && typeof input.sourceBox === "object" ? input.sourceBox : null,
    sourceImageData,
  };
}

function createMagicNotebookAiClient({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  if (String(env.AI_PROVIDER || "").trim().toLowerCase() !== "api") throw new TypeError("AI_PROVIDER must be api for the public magic notebook service");
  const format = String(env.AI_API_FORMAT || "").trim().toLowerCase();
  if (!['openai', 'anthropic'].includes(format)) throw new TypeError("AI_API_FORMAT must be openai or anthropic");
  const apiKey = String(env.AI_API_KEY || "").trim(); const model = String(env.AI_API_MODEL || "").trim();
  if (!apiKey || !model) throw new TypeError("AI_API_KEY and AI_API_MODEL are required");
  if (typeof fetchImpl !== "function") throw new TypeError("fetch is required");
  const endpoint = configuredEndpoint(env.AI_API_URL, format);
  const seconds = Number(env.AI_TIMEOUT_SECONDS || 45);
  const timeoutMs = Math.round(Math.min(120, Math.max(0.01, Number.isFinite(seconds) ? seconds : 45)) * 1000);

  async function callProvider(input, { signal, repairErrors = [] } = {}) {
    const controller = new AbortController(); let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    const cancel = () => controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    const repair = repairErrors.length ? `\n上一次响应未通过质量闸门：${repairErrors.map((item) => item.code || "invalid").join(", ")}。只修正这些问题并重新返回完整 JSON。` : "";
    const userPrompt = `回答模式：${input.promptMode}\n题目转写：${input.promptText}${repair}`;
    const headers = { "Content-Type": "application/json" };
    let body;
    if (format === "anthropic") {
      headers["x-api-key"] = apiKey; headers["anthropic-version"] = "2023-06-01";
      const content = input.sourceImageData
        ? [{ type: "text", text: userPrompt }, { type: "image", source: { type: "base64", media_type: input.sourceImageData.slice(5, input.sourceImageData.indexOf(";")), data: input.sourceImageData.split(",", 2)[1] } }]
        : userPrompt;
      body = { model, max_tokens: 1400, system: SYSTEM_PROMPT, messages: [{ role: "user", content }] };
    } else {
      headers.Authorization = `Bearer ${apiKey}`;
      const content = input.sourceImageData
        ? [{ type: "text", text: userPrompt }, { type: "image_url", image_url: { url: input.sourceImageData, detail: "high" } }]
        : userPrompt;
      body = { model, temperature: 0.1, response_format: { type: "json_object" }, messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content }] };
    }
    try {
      const response = await fetchImpl(endpoint, { method: "POST", redirect: "error", headers, body: JSON.stringify(body), signal: controller.signal });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new MagicAiError(502, `AI provider returned ${response.status}.`, "ai_upstream_error", { upstreamStatus: response.status });
      return parseJsonAnswer(responseText(format, payload));
    } catch (error) {
      if (error?.name === "AbortError") throw new MagicAiError(timedOut ? 504 : 499, timedOut ? "AI request timed out." : "AI request was cancelled.", timedOut ? "ai_timeout" : "ai_cancelled");
      throw error;
    } finally {
      clearTimeout(timeout); signal?.removeEventListener("abort", cancel);
    }
  }

  async function requestAnswer(rawInput, { signal } = {}) {
    const input = normalizeInput(rawInput);
    let answer; let quality; let repaired = false;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try { answer = await callProvider(input, { signal, repairErrors: attempt ? quality?.errors || [{ code: "invalid_ai_json" }] : [] }); }
      catch (error) {
        if (error.code === "invalid_ai_json" && attempt === 0) { quality = { errors: [{ code: error.code }] }; repaired = true; continue; }
        throw error;
      }
      quality = verifyMathAnswer({ promptText: input.promptText, answer });
      if (quality.ok) return { answer, quality, repaired, provider: { format, model } };
      if (attempt === 0) { repaired = true; continue; }
    }
    throw new MagicAiError(422, "AI response did not pass the answer quality gate.", "answer_quality_failed", { errors: quality?.errors || [], checks: quality?.checks || [] });
  }

  return Object.freeze({ requestAnswer, configuration: () => ({ provider: "api", format, model, timeoutMs }) });
}

module.exports = { MagicAiError, SYSTEM_PROMPT, createMagicNotebookAiClient };
