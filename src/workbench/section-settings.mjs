// Only scalar inputs belong in saved scenes. Derived meshes and sampled
// contours stay local to the editor and are rebuilt after import.
export const sectionDefaults = {
  sliceMode:'x', pairCut:'none', planeA:-.6, planeB:-.3, planeC:1, secondExpression:'x^2+y^2=1',
  primarySide:-1, secondarySide:-1, showFill:false, trim:false,
  xy:false, xz:false, yz:false, projectionMode:'solid',
};

export const sectionExamples = {
  ball: { expression:'x^2+y^2+z^2=2.25', sliceMode:'oblique', slice:.72, showFill:true,
    planeA:.4, planeB:-.65, planeC:1, projectionMode:'section', xy:true, xz:true, yz:true },
  bowl: { expression:'x^2 + y^2', sliceMode:'oblique', planeA:-.6,planeB:-.4,planeC:1,
    slice:1.5, pitch:9, yaw:-66, primarySide:1, showFill:true, trim:true, xy:true, xz:true, yz:true, radius:1.7 },
  saddle: { expression:'x^2 - y^2', sliceMode:'oblique', slice:.45, xy:true, projectionMode:'curve' },
  tube: { expression:'x^2+y^2=1.44', sliceMode:'oblique', slice:.2, showFill:true,
    planeA:-.75, planeB:.2, planeC:1, xy:true, xz:true, projectionMode:'section' },
  ellipsoid: { expression:'x^2/3+y^2/2+z^2=1', sliceMode:'oblique', slice:.25,
    showFill:true, xy:true, xz:true, yz:true },
  pair: { expression:'x^2+y^2+z^2=2.25', sliceMode:'pair', secondExpression:'(x-0.35)^2+y^2=1',
    xy:true, xz:true, yz:true, trim:true, yaw:-57, pitch:23 },
  crossed: { expression:'x^2+y^2=1', sliceMode:'pair', secondExpression:'y^2+z^2=1',
    trim:true, xy:true, xz:true, yz:true, radius:1.45, yaw:-30 },
};

export const projectionAxes = {xy:[0,1],xz:[0,2],yz:[1,2]};
export const planeName = {xy:'xOy',xz:'xOz',yz:'yOz'};

// Probe a few larger boxes before proposing a radius. Never resize a saved
// scene automatically, or chase the ends of an unbounded cylinder forever.
export function largerRadius(radius, touches) {
  if (radius>=1e5) return null;
  const next=factor=>Math.min(1e5,Number((factor*radius).toPrecision(5)));
  if (touches) for (const factor of [1.25,1.6,2,3,4,6,8]) {
    const r=next(factor);
    if (!touches(r)) return r;
    if (r===1e5) break;
  }
  return next(1.6);
}

export function sectionSettings(draft) {
  const src = { ...sectionDefaults };
  for (const key of Object.keys(src)) if (Object.hasOwn(draft,key)) src[key]=draft[key];
  if (!['none','x','y','z','oblique'].includes(src.pairCut) ||
      !['x','y','z','oblique','pair'].includes(src.sliceMode) ||
      !['solid','section','curve'].includes(src.projectionMode)) throw new RangeError('请选择截面与投影方式。');
  for (const k of ['showFill','trim','xy','xz','yz']) src[k]=src[k]===true;
  for (const k of ['primarySide','secondarySide']) {
    if (src[k]!==1 && src[k]!==-1) throw new RangeError('请选择保留的区域。');
  }
  if (typeof src.secondExpression!=='string' || src.secondExpression.length>240) throw new SyntaxError('第二曲面最多 240 个字符。');
  src.secondExpression=src.secondExpression.trim();
  const custom=draft.showSlice && sectionAxis(src)==='oblique';
  for (const k of ['planeA','planeB','planeC']) {
    if (Number.isFinite(src[k]) && Math.abs(src[k])<=1e6) continue;
    if (custom) throw new RangeError('请填写平面系数，绝对值最多为 10⁶。');
    src[k]=sectionDefaults[k];
  }
  if (custom && Math.hypot(src.planeA,src.planeB,src.planeC)<1e-10) throw new RangeError('平面法向量不能为零，请至少填写一个非零系数。');
  return src;
}

export const sectionAxis=s=>s.sliceMode==='pair'?s.pairCut:s.sliceMode;

export function cuttingPlane(s) {
  const axis=sectionAxis(s);
  if (!s.showSlice || axis==='none') return null;
  const normal=axis==='oblique' ? [s.planeA,s.planeB,s.planeC] :
    ['x','y','z'].map(name=>Number(name===axis));
  return {normal,offset:s.slice};
}

export function planeEquation({normal,offset}, sign='=') {
  let text='';
  normal.forEach((v,i)=>{
    if (!v) return;
    text+=v<0?(text?' − ':'−'):(text?' + ':'');
    text+=(Math.abs(v)===1?'':String(Math.abs(v)))+'xyz'[i];
  });
  return text+' '+sign+' '+Number(offset.toPrecision(7));
}
export function offsetLimits(normal,bounds) {
  const ends=[0,0];
  normal.forEach((v,i)=>{
    const [a,b]=bounds[i];
    ends[0]+=v*(v<0?b:a);
    ends[1]+=v*(v<0?a:b);
  });
  return ends;
}

export function displayBounds(first,second) {
  const r=first.r;
  let z=[-r,r];
  // An implicit mesh is sampled only in its cube. Explicit surfaces can extend
  // outside that cube when neither equation is implicit.
  if (!first.implicit && !second?.implicit) {
    const lo=Math.min(first.lo,second?.lo??Infinity),hi=Math.max(first.hi,second?.hi??-Infinity);
    z=lo===hi?[lo-r,hi+r]:[lo,hi];
    if (!(z[1]>z[0])) throw new RangeError('高度超出可显示的精度，请调整范围。');
  }
  return [[-r,r],[-r,r],z];
}
