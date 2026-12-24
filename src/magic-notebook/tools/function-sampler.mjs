const FUNCTIONS = Object.freeze({
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  log: Math.log,
  sqrt: Math.sqrt,
  abs: Math.abs,
  exp: Math.exp,
});

function tokenize(source) {
  const text = String(source || "").trim();
  if (!text || text.length > 240) throw new TypeError("function expression length must be between 1 and 240 characters");
  const tokens = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (/\s/.test(char)) { index += 1; continue; }
    if (/[0-9.]/.test(char)) {
      const match = text.slice(index).match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i);
      if (!match) throw new SyntaxError(`invalid number at ${index}`);
      const value = Number(match[0]);
      if (!Number.isFinite(value)) throw new SyntaxError("expression number must be finite");
      tokens.push({ type: "number", value });
      index += match[0].length;
      continue;
    }
    if (/[a-z]/i.test(char)) {
      const match = text.slice(index).match(/^[a-z]+/i);
      tokens.push({ type: "identifier", value: match[0].toLowerCase() });
      index += match[0].length;
      continue;
    }
    if ("+-*/^()".includes(char)) { tokens.push({ type: char, value: char }); index += 1; continue; }
    throw new SyntaxError(`invalid expression token at ${index}`);
  }
  tokens.push({ type: "eof" });
  return tokens;
}

function compile(source, dimensions) {
  const tokens = tokenize(source);
  let cursor = 0;
  const current = () => tokens[cursor];
  const consume = (type) => {
    if (current().type !== type) throw new SyntaxError(`expected ${type} in function expression`);
    return tokens[cursor++];
  };

  function primary() {
    if (current().type === "number") { const value = consume("number").value; return () => value; }
    if (current().type === "(") { consume("("); const expression = additive(); consume(")"); return expression; }
    if (current().type === "identifier") {
      const identifier = consume("identifier").value;
      if (identifier === "x") return (x) => x;
      if (dimensions >= 2 && identifier === "y") return (x, y) => y;
      if (dimensions === 3 && identifier === "z") return (x, y, z) => z;
      if (identifier === "pi") return () => Math.PI;
      if (identifier === "e") return () => Math.E;
      const operation = Object.hasOwn(FUNCTIONS, identifier) && FUNCTIONS[identifier];
      if (!operation) throw new SyntaxError(`unapproved identifier in function expression: ${identifier}`);
      consume("(");
      const argument = additive();
      consume(")");
      return (x, y, z) => operation(argument(x, y, z));
    }
    throw new SyntaxError("expected a number, x, approved function, or parentheses in expression");
  }

  function power() {
    const left = primary();
    if (current().type !== "^") return left;
    consume("^");
    const right = unary();
    return (x, y, z) => left(x, y, z) ** right(x, y, z);
  }

  function unary() {
    if (current().type === "+") { consume("+"); const value = unary(); return (x, y, z) => value(x, y, z); }
    if (current().type === "-") { consume("-"); const value = unary(); return (x, y, z) => -value(x, y, z); }
    return power();
  }

  function multiplicative() {
    let value = unary();
    while (current().type === "*" || current().type === "/") {
      const operator = tokens[cursor++].type;
      const right = unary();
      const left = value;
      value = operator === "*" ? (x, y, z) => left(x, y, z) * right(x, y, z) : (x, y, z) => left(x, y, z) / right(x, y, z);
    }
    return value;
  }

  function additive() {
    let value = multiplicative();
    while (current().type === "+" || current().type === "-") {
      const operator = tokens[cursor++].type;
      const right = multiplicative();
      const left = value;
      value = operator === "+" ? (x, y, z) => left(x, y, z) + right(x, y, z) : (x, y, z) => left(x, y, z) - right(x, y, z);
    }
    return value;
  }

  const evaluate = additive();
  if (current().type !== "eof") throw new SyntaxError("unexpected syntax after function expression");
  if (dimensions === 3) return Object.freeze((x,y,z) => evaluate(Number(x),Number(y),Number(z)));
  if (dimensions === 2) return Object.freeze((x,y) => evaluate(Number(x),Number(y)));
  return Object.freeze(x => evaluate(Number(x)));
}

export function compileMathExpression(source) {
  return compile(source, 1);
}

export function compileSurfaceExpression(source) {
  return compile(source, 2);
}

export function compileImplicitExpression(source) {
  return compile(source, 3);
}

function increasingPair(value, label) {
  if (!Array.isArray(value) || value.length !== 2) throw new TypeError(`${label} requires two values`);
  const pair = value.map(Number);
  if (!pair.every(Number.isFinite) || pair[0] >= pair[1]) throw new RangeError(`${label} must be finite and increasing`);
  return pair;
}

function freezeSegments(segments) {
  segments.forEach((segment) => { segment.forEach(Object.freeze); Object.freeze(segment); });
  return Object.freeze(segments);
}

export function sampleFunction({ expression, domain, range, width, height = Number(width) * 0.625, samples = Math.max(128, Math.ceil(Number(width) * 2)) } = {}) {
  const evaluate = typeof expression === "function" ? expression : compileMathExpression(expression);
  const [domainMinimum, domainMaximum] = increasingPair(domain, "domain");
  const [rangeMinimum, rangeMaximum] = increasingPair(range, "range");
  const pixelWidth = Number(width);
  const pixelHeight = Number(height);
  const sampleCount = Math.floor(Number(samples));
  if (!Number.isFinite(pixelWidth) || pixelWidth <= 0 || !Number.isFinite(pixelHeight) || pixelHeight <= 0) throw new RangeError("plot dimensions must be positive");
  if (!Number.isInteger(sampleCount) || sampleCount < 16 || sampleCount > 20_000) throw new RangeError("samples must be between 16 and 20000");
  const segments = [];
  let segment = [];
  const flush = () => { if (segment.length >= 2) segments.push(segment); segment = []; };
  for (let index = 0; index <= sampleCount; index += 1) {
    const valueX = domainMinimum + (domainMaximum - domainMinimum) * index / sampleCount;
    const valueY = evaluate(valueX);
    if (!Number.isFinite(valueY) || valueY < rangeMinimum || valueY > rangeMaximum) { flush(); continue; }
    const point = {
      x: (valueX - domainMinimum) / (domainMaximum - domainMinimum) * pixelWidth,
      y: pixelHeight - (valueY - rangeMinimum) / (rangeMaximum - rangeMinimum) * pixelHeight,
      valueX,
      valueY,
    };
    const previous = segment.at(-1);
    if (previous && Math.abs(point.y - previous.y) > pixelHeight * 0.6) flush();
    segment.push(point);
  }
  flush();
  return freezeSegments(segments);
}
