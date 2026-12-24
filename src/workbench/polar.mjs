import { compileMathExpression } from '../magic-notebook/tools/function-sampler.mjs';
import { normalizeFunctionInput } from './math-assets.mjs';

export const polarDefault = { expression:'r = 3cos(4θ)', start:0, end:2, radius:3.6, grid:true };

export function polarFormula(raw) {
  if(typeof raw!=='string' || raw.length>240)throw new SyntaxError('极坐标公式最多 240 个字符。');
  const body=raw.trim().replace(/^r(?:\s*\((?:\\?theta|θ|t)\))?\s*=\s*/i,'');
  if(!body || /[=x]/i.test(body.replace(/exp/gi,'')))throw new SyntaxError('以 θ 为变量，例如 r = 2sin(3θ)。');
  const expression=body.replace(/\\?theta|θ|\bt\b|(?<=\d)t(?![a-z])/gi,'x');
  try {return compileMathExpression(normalizeFunctionInput(expression));}
  catch {throw new SyntaxError('请检查角度变量 θ 和括号，例如 r = 1 + cos(θ)。');}
}

export function polarSource(draft) {
  const {expression,start,end,radius,grid}=draft;
  polarFormula(expression);
  if(![start,end,radius].every(Number.isFinite) || start>=end || start< -100 || end>100 || end-start>40)
    throw new RangeError('起点需小于终点，角度范围在 ±100π 内，跨度最多 40π。');
  if(radius<.001 || radius>1e5)throw new RangeError('视野半径应在 0.001 到 100000 之间。');
  return {kind:'polar',schemaVersion:1,expression:expression.trim(),start,end,radius,grid:grid===true};
}

export function samplePolar(source) {
  const {expression,start,end,radius}=source, evaluate=polarFormula(expression);
  const steps=Math.max(1200,Math.ceil((end-start)*360));
  const paths=[];
  let current=[], max=0, clipped=false;
  const finish=()=>{ if(current.length>1)paths.push(current);current=[]; };
  for(let i=0;i<=steps;i++){
    const t=Math.PI*(start+(end-start)*i/steps),r=evaluate(t);
    if(Number.isFinite(r))max=Math.max(max,Math.abs(r));
    if(!Number.isFinite(r) || Math.abs(r)>radius*2){finish();clipped=true;continue;}
    const p=[r*Math.cos(t),r*Math.sin(t)];
    if(current.length && Math.hypot(p[0]-current.at(-1)[0],p[1]-current.at(-1)[1])>radius*.16)finish();
    current.push(p);
  }
  finish();
  if(!paths.length)throw new RangeError('未找到可见曲线，请调整角度或增大视野半径。');
  return {paths, max, clipped:clipped || max>radius*1.1};
}
