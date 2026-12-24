import { compileMathExpression, sampleFunction } from '../magic-notebook/tools/function-sampler.mjs';
import { buildGuide } from './constructions.mjs';

export const curveColors = ['#276eac', '#14766f', '#b7641d', '#774c9d'];

const pair = (value, fallback, label) => {
  const result = Array.isArray(value) ? value.map(Number) : fallback;
  if (result.length !== 2 || !result.every(Number.isFinite) || result[0] >= result[1] || !Number.isFinite(result[1] - result[0])) throw new RangeError(label + '需要两个递增的有限数值。');
  return result;
};

export function normalizeFunctionInput(value) {
  let expression = String(value || '').trim().replaceAll('²','^2').replaceAll('³','^3').replaceAll('π','pi').replaceAll('−','-').replaceAll('·','*').replaceAll('×','*').replace(/^y\s*=\s*/i, '').replace(/\s/g, '');
  if (expression.length > 240) throw new RangeError('单个函数最多 240 个字符。');
  expression = expression.replace(/\\(?:left|right)/g, '').replace(/\\(?:cdot|times)/g, '*').replace(/\\pi\b/g, 'pi').replace(/\\(sin|cos|tan|log|sqrt|abs|exp)\b/g, '$1');
  for (let i = 0; i < 16 && expression.includes('{'); i++) {
    expression = expression.replace(/\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)')
      .replace(/\^\{([^{}]+)\}/g, '^($1)').replace(/(sqrt|abs|sin|cos|tan|log|exp)\{([^{}]+)\}/g, '$1($2)');
    if (!/\\(?:d|t)?frac/.test(expression)) expression = expression.replace(/\{([^{}]+)\}/g, '($1)');
  }
  expression = expression.replace(/(\d|\))(?=x|pi|sin|cos|tan|log|sqrt|abs|exp|\()/g, '$1*').replace(/x(?=\()/g, 'x*');
  return expression;
}

export function buildFunctionAsset(input = {}) {
  const expression = normalizeFunctionInput(input.expression ?? 'sin(x)');
  const others = input.extraExpressions ?? [];
  if (!Array.isArray(others) || others.length >= curveColors.length) throw new RangeError('同一坐标系最多绘制四条函数。');
  const extraExpressions = others.map(normalizeFunctionInput);
  const constructions = input.constructions ?? [];
  if (!Array.isArray(constructions) || constructions.length > 12) throw new RangeError('同一图形最多添加 12 个构造。');
  let functions;
  try { functions = [expression, ...extraExpressions].map(compileMathExpression); }
  catch { throw new SyntaxError('函数表达式无效。可使用 x、四则运算、幂和 sin、cos、tan、log、sqrt、abs、exp。'); }
  const domain = pair(input.domain, [-6.28, 6.28], '横坐标范围');
  const range = pair(input.range, [-2, 2], '纵坐标范围');
  const id = String(input.id || `function-${globalThis.crypto?.randomUUID?.() || Date.now()}`);
  const x = Number(input.x) || 0; const y = Number(input.y) || 0;
  const width = Number(input.width) || 640; const height = Number(input.height) || 400;
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) throw new RangeError('图形尺寸无效。');
  const guides = constructions.map(c => buildGuide(c, functions, domain, range));
  const source = { schemaVersion: 2, id, expression, extraExpressions, constructions: structuredClone(constructions), domain, range, x, y, width, height };
  const elements = [{ type: 'rectangle', id: `${id}-bounds`, x, y, width, height, strokeColor: '#c5d0dc', backgroundColor: 'transparent', strokeWidth: 1, roughness: 0, groupIds: [id], customData: { shuli: { kind: 'function-2d', role: 'bounds', source } } }];
  const line = (points, role, color, index, strokeWidth = 1) => ({
    type: 'line', id: `${id}-${role}-${index}`, x, y, width, height, points,
    strokeColor: color, strokeWidth, roughness: 0, opacity: role === 'axis' ? 65 : 100,
    groupIds: [id], customData: { shuli: { kind: 'function-2d', role, source } },
  });
  if (range[0] <= 0 && range[1] >= 0) {
    const axisY = height - (0 - range[0]) / (range[1] - range[0]) * height;
    elements.push(line([[0, axisY], [width, axisY]], 'axis', '#6b7d90', 0));
  }
  if (domain[0] <= 0 && domain[1] >= 0) {
    const axisX = (0 - domain[0]) / (domain[1] - domain[0]) * width;
    elements.push(line([[axisX, 0], [axisX, height]], 'axis', '#6b7d90', 1));
  }
  const pixel = (u, v) => [(u-domain[0])/(domain[1]-domain[0])*width, (range[1]-v)/(range[1]-range[0])*height];
  functions.forEach((evaluate, curve) => {
    const segments = sampleFunction({ expression: evaluate, domain, range, width, height, samples: 400 });
    if (!segments.length) throw new RangeError('当前坐标范围内没有可显示的曲线，请调整函数或范围。');
    segments.forEach((segment, index) => elements.push(line(segment.map(p => [p.x, p.y]), 'curve', curveColors[curve], curve + '-' + index, 2.5)));
  });
  guides.forEach(({ type, points, line: ends }, i) => {
    const color = type === 'tangent' ? '#15776f' : '#b35918';
    if (ends.length) elements.push({ ...line(ends.map(p => pixel(...p)), type, color, i, 1.8), strokeStyle: 'dashed' });
    points.forEach(({ x: u, y: v, visible }, j) => {
      if (!visible) return;
      const [px, py] = pixel(u,v);
      elements.push({ type: 'ellipse', id: id + '-point-' + i + '-' + j, x:x+px-5, y:y+py-5, width:10, height:10, roughness:0, strokeWidth:1, strokeColor:color, backgroundColor:color, fillStyle:'solid', groupIds:[id], customData: { shuli: { kind: 'function-2d', role: 'point', source, guide:i, end:j } } });
    });
  });
  return { source, elements, guides };
}

export function functionFromElement(element) {
  const data = element?.customData?.shuli;
  if (data?.kind !== 'function-2d' || !data.source) return null;
  try { return buildFunctionAsset(data.source).source; } catch { return null; }
}
