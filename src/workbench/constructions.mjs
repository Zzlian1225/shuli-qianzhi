// Only the explicit function parser supplies evaluate(). No expression is executed as JS.
function derivativeAt(evaluate, a, y) {
  const h = Math.cbrt(Number.EPSILON) * Math.max(1, Math.abs(a));
  const left = (y - evaluate(a - h)) / h;
  const right = (evaluate(a + h) - y) / h;
  const central = (evaluate(a + h / 2) - evaluate(a - h / 2)) / h;
  const scale = Math.max(1, Math.abs(left), Math.abs(right));
  if (![left, right, central].every(Number.isFinite) || Math.abs(left - right) > 0.002 * scale ||
      Math.abs(central - (left + right) / 2) > 0.001 * scale) {
    throw new RangeError('此点未得到有限导数，请移动切点或调整横坐标。');
  }
  return central;
}

function visibleLine([xa, xb], [ya, yb], slope, intercept) {
  if (slope === 0) return intercept < ya || intercept > yb ? [] : [[xa, intercept], [xb, intercept]];
  const low = (ya - intercept) / slope;
  const high = (yb - intercept) / slope;
  const start = Math.max(xa, Math.min(low, high));
  const end = Math.min(xb, Math.max(low, high));
  return start >= end ? [] : [start, end].map(x => [x, slope * x + intercept]);
}

export function buildGuide(item, functions, domain, range) {
  const { type, curve, a, b } = item;
  if (!Number.isInteger(curve) || !functions[curve] || !['tangent', 'secant'].includes(type)) throw new TypeError('请选择构造所对应的函数。');
  const evaluate = functions[curve];
  const points = (type === 'tangent' ? [a] : [a, b]).map(x => {
    if (!Number.isFinite(x)) throw new TypeError('请填入有限的横坐标。');
    const y = evaluate(x);
    if (!Number.isFinite(y)) throw new RangeError('函数在所选点无定义，请调整横坐标。');
    return { x, y, visible: x >= domain[0] && x <= domain[1] && y >= range[0] && y <= range[1] };
  });
  if (type === 'secant' && a === b) throw new RangeError('割线两端横坐标重合，请移动其中一个端点。');
  const slope = type === 'tangent' ? derivativeAt(evaluate, a, points[0].y) : (points[1].y - points[0].y) / (b - a);
  const intercept = points[0].y - a * slope;
  if (![slope, intercept].every(Number.isFinite)) throw new RangeError('直线参数超出计算范围。');
  return { type, curve, slope, intercept, points, line: visibleLine(domain, range, slope, intercept) };
}
