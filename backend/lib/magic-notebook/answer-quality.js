"use strict";

const HTML_PATTERN = /<\/?[a-z][^>]*>/i;
const FUNCTIONS = Object.freeze({ sin: Math.sin, cos: Math.cos, tan: Math.tan, sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, log: Math.log });
const CONSTANTS = Object.freeze({ pi: Math.PI, e: Math.E });

function tokenize(expression) {
  const source = String(expression || "");
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    const whitespace = rest.match(/^\s+/);
    if (whitespace) { index += whitespace[0].length; continue; }
    const number = rest.match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i);
    if (number) { tokens.push({ type: "number", value: Number(number[0]) }); index += number[0].length; continue; }
    const name = rest.match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (name) { tokens.push({ type: "name", value: name[0] }); index += name[0].length; continue; }
    const symbol = rest[0];
    if ("+-*/^(),".includes(symbol)) { tokens.push({ type: symbol, value: symbol }); index += 1; continue; }
    throw new TypeError(`unsupported token at position ${index}`);
  }
  return tokens;
}

function evaluateSafeExpression(expression, variables = {}) {
  const tokens = tokenize(expression);
  let cursor = 0;
  const peek = () => tokens[cursor];
  const take = (type) => {
    const token = tokens[cursor];
    if (!token || token.type !== type) throw new TypeError(`expected ${type}`);
    cursor += 1;
    return token;
  };
  function primary() {
    const token = peek();
    if (!token) throw new TypeError("expression ended unexpectedly");
    if (token.type === "number") { cursor += 1; return token.value; }
    if (token.type === "(") { cursor += 1; const value = expressionRule(); take(")"); return value; }
    if (token.type === "name") {
      cursor += 1;
      const name = token.value;
      if (peek()?.type === "(") {
        cursor += 1;
        const argument = expressionRule();
        take(")");
        if (!Object.hasOwn(FUNCTIONS, name)) throw new TypeError(`unsupported function: ${name}`);
        return FUNCTIONS[name](argument);
      }
      if (Object.hasOwn(variables, name)) return Number(variables[name]);
      if (Object.hasOwn(CONSTANTS, name)) return CONSTANTS[name];
      throw new TypeError(`unsupported variable: ${name}`);
    }
    throw new TypeError(`unsupported token: ${token.type}`);
  }
  function unary() {
    if (peek()?.type === "+") { cursor += 1; return unary(); }
    if (peek()?.type === "-") { cursor += 1; return -unary(); }
    return primary();
  }
  function power() {
    const left = unary();
    if (peek()?.type === "^") { cursor += 1; return left ** power(); }
    return left;
  }
  function term() {
    let value = power();
    while (["*", "/"].includes(peek()?.type)) {
      const operator = tokens[cursor++].type;
      const right = power();
      value = operator === "*" ? value * right : value / right;
    }
    return value;
  }
  function expressionRule() {
    let value = term();
    while (["+", "-"].includes(peek()?.type)) {
      const operator = tokens[cursor++].type;
      const right = term();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  }
  const result = expressionRule();
  if (cursor !== tokens.length) throw new TypeError("unsupported trailing token");
  if (!Number.isFinite(result)) throw new RangeError("expression result must be finite");
  return result;
}

function structuralErrors(answer) {
  const errors = [];
  if (!answer || typeof answer !== "object" || Array.isArray(answer)) return [{ code: "invalid-answer" }];
  const conclusion = String(answer.conclusion || "").trim();
  const steps = Array.isArray(answer.steps) ? answer.steps : [];
  if (!conclusion) errors.push({ code: "missing-conclusion" });
  if (steps.length < 1 || steps.length > 5) errors.push({ code: "invalid-step-count" });
  const texts = [conclusion, String(answer.verification?.summary || "")];
  steps.slice(0, 5).forEach((step) => texts.push(String(step?.title || ""), String(step?.content || ""), String(step?.latex || "")));
  if (texts.some((value) => HTML_PATTERN.test(value))) errors.push({ code: "raw-html" });
  if (texts.reduce((sum, value) => sum + value.trim().length, 0) > 500) errors.push({ code: "answer-too-long" });
  if (steps.some((step) => !String(step?.title || "").trim() || !String(step?.content || "").trim())) errors.push({ code: "invalid-step" });
  return errors;
}

function checkNumeric(check) {
  const tolerance = Math.max(1e-9, Math.min(0.1, Number(check.tolerance) || (check.kind === "derivative" ? 0.001 : 1e-7)));
  const expected = Number(check.expected);
  if (!Number.isFinite(expected)) throw new TypeError("math check expected value must be finite");
  let actual;
  if (check.kind === "arithmetic") actual = evaluateSafeExpression(check.expression);
  else if (check.kind === "equation") actual = evaluateSafeExpression(check.expression, check.variables || {});
  else if (check.kind === "derivative") {
    const variable = String(check.variable || "x");
    const at = Number(check.at);
    if (!Number.isFinite(at)) throw new TypeError("derivative point must be finite");
    const h = 1e-5 * Math.max(1, Math.abs(at));
    const variables = { ...(check.variables || {}) };
    actual = (evaluateSafeExpression(check.expression, { ...variables, [variable]: at + h })
      - evaluateSafeExpression(check.expression, { ...variables, [variable]: at - h })) / (2 * h);
  } else throw new TypeError(`unsupported math check: ${check.kind}`);
  return { kind: check.kind, ok: Math.abs(actual - expected) <= tolerance, actual, expected, tolerance };
}

function verifyMathAnswer({ promptText = "", answer } = {}) {
  const errors = structuralErrors(answer);
  const checks = [];
  const warnings = [];
  const sourceChecks = Array.isArray(answer?.mathChecks) ? answer.mathChecks.slice(0, 8) : [];
  for (const source of sourceChecks) {
    try { checks.push(checkNumeric(source)); }
    catch (error) { checks.push({ kind: String(source?.kind || "unknown"), ok: false, error: error.message }); }
  }
  const proofLike = /证明|推导|show that|prove/i.test(String(promptText));
  if (proofLike && !sourceChecks.length) warnings.push({ code: "proof-not-deterministically-verified", message: "证明未经过确定性复算，请人工核验定理条件。" });
  if (answer?.verification?.status === "warning" && !warnings.some((item) => item.code === "proof-not-deterministically-verified")) {
    warnings.push({ code: "answer-self-reported-warning", message: String(answer.verification.summary || "答案需要人工核验。") });
  }
  return Object.freeze({ ok: errors.length === 0 && checks.every((check) => check.ok), errors: Object.freeze(errors), warnings: Object.freeze(warnings), checks: Object.freeze(checks) });
}

module.exports = { verifyMathAnswer, evaluateSafeExpression };
