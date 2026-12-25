import { cuttingPlane, offsetLimits, planeEquation, sectionAxis, sectionExamples } from './section-settings.mjs';
import { defaults, fmt } from './spatial-math.mjs';
import { isImplicit } from './implicit.mjs';

const el=id=>document.getElementById(id);
const planes=['xy','xz','yz'];
const direction={x:'yOz',y:'xOz',z:'xOy'};
const anyProjection=s=>planes.some(key=>s[key]);

function modes(s) {
  const pair=s.showSlice && s.sliceMode==='pair';
  const custom=s.showSlice && sectionAxis(s)==='oblique';
  const projecting=anyProjection(s);
  const solid=projecting && s.projectionMode==='solid';
  const filling=s.showSlice && !pair && (s.showFill || (projecting && s.projectionMode==='section') || s.trim);
  return {pair,custom,projecting,solid,filling};
}

// The only persisted input for each parallel or oblique cut is its actual
// right-hand side. The slider shows the portion of that range in the viewport.
export function syncLimits(s,bounds) {
  const plane=cuttingPlane(s);
  if (!plane) return;
  const [lo,hi]=offsetLimits(plane.normal,bounds);
  const range=el('surfaceSlice');
  range.min=lo;range.max=hi;
  range.step='any';range.value=s.slice;
  range.setAttribute('aria-valuetext',planeEquation(plane));
}

export function createSectionControls({form,data,remember,refresh}) {
  el('surfaceSlice').addEventListener('keydown',e=>{
    if(!['ArrowLeft','ArrowDown','ArrowUp','ArrowRight'].includes(e.key))return;
    e.preventDefault();
    const bar=e.currentTarget;
    const direction=['ArrowUp','ArrowRight'].includes(e.key)?1:-1;
    const step=(Number(bar.max)-Number(bar.min))/(e.shiftKey?20:200);
    bar.value=Number(bar.value)+direction*step;
    bar.dispatchEvent(new Event('input'));
  });
  const buttons=group=>[...form.querySelectorAll(group)];
  const cuts=buttons('[data-cut]'),views=buttons('[data-view]');
  const change=fn=>{remember();fn(data());fixMode(data());refresh();};
  function fixMode(s) {
    if(!s.showSlice || (sectionAxis(s)==='none' && s.projectionMode==='section')) s.projectionMode='solid';
    if(!s.showSlice || sectionAxis(s)==='none'){
      if(!Number.isFinite(s.slice) || (['x','y'].includes(sectionAxis(s)) && Math.abs(s.slice)>s.radius)) s.slice=0;
    }
  }
  for (const b of cuts) b.onclick=()=>change(s=>{
    if(s.sliceMode!==b.dataset.cut){
      s.sliceMode=b.dataset.cut;
      s.slice=0;
      if(s.sliceMode==='pair') {
        s.trim=false;
        if(!s.secondExpression)s.secondExpression=defaults.surface.secondExpression;
      }
      if(s.sliceMode==='oblique' && !Math.hypot(s.planeA,s.planeB,s.planeC)) {
        Object.assign(s,{planeA:-.6,planeB:-.3,planeC:1});
      }
    }
    s.showSlice=true;
  });
  for (const b of views) b.onclick=()=>change(s=>{s[b.dataset.view]=!s[b.dataset.view];});
  el('allProjections').onclick=()=>change(s=>{
    const value=!planes.every(k=>s[k]);
    for(const k of planes)s[k]=value;
  });
  el('sectionLesson').onchange=e=>{
    const lesson=sectionExamples[e.target.value];
    if(!lesson)return;
    change(s=>Object.assign(s,defaults.surface,lesson));
    e.target.value='';
  };
  el('switchSurfaces').onclick=()=>change(s=>{
    [s.expression,s.secondExpression]=[s.secondExpression,s.expression];
    [s.primarySide,s.secondarySide]=[s.secondarySide,s.primarySide];
  });
  const labels=(select,expr,plane)=>{
    const options=select.options;
    const plain=plane || !isImplicit(expr);
    for (let i=0;i<2;i++) options[i].textContent=plane?['左式 ≤ d','左式 ≥ d'][i]:
      plain?['下方  z ≤ f','上方  z ≥ f'][i]:expr.includes('=')?['左式 ≤ 右式','左式 ≥ 右式'][i]:['F ≤ 0','F ≥ 0'][i];
  };
  function sync(s) {
    const {pair,custom,solid,filling}=modes(s);
    for (const b of cuts)b.setAttribute('aria-pressed',String(s.showSlice && s.sliceMode===b.dataset.cut));
    for (const b of views)b.setAttribute('aria-pressed',String(s[b.dataset.view]));
    el('allProjections').textContent=planes.every(k=>s[k])?'清空':'全选';
    el('secondSurface').hidden=!pair;
    el('switchSurfaces').hidden=!pair;
    el('planeParameters').hidden=!custom;
    const axis=sectionAxis(s);
    el('pairCutRow').hidden=!pair;
    el('sliceControl').hidden=!s.showSlice||axis==='none';
    el('sliceHeading').textContent=custom?'常数 d':'截面 '+axis;
    el('sliceValue').setAttribute('aria-label',custom?'平面常数 d':'截面坐标 '+axis);
    el('sectionFill').hidden=!s.showSlice||pair;
    const fill=el('sectionFill').querySelector('input');
    fill.disabled=!!(s.trim || (anyProjection(s) && s.projectionMode==='section'));
    fill.checked=s.showFill || fill.disabled;
    el('trimSurface').hidden=!s.showSlice;
    el('trimSurface').querySelector('span').textContent=pair?'只看公共体':'按平面裁切';
    const projection=el('projectionMode');
    projection.disabled=!s.showSlice;
    projection.querySelector('[value=section]').disabled=axis==='none';
    el('solidOptions').hidden=!solid && !filling && !(pair && (s.trim || axis!=='none'));
    el('otherRegion').hidden=!pair && !(s.trim && s.showSlice);
    el('otherRegion').querySelector('span').textContent=pair?'第二曲面':'截平面';
    labels(el('primaryRegion').querySelector('select'),s.expression,false);
    labels(el('otherRegion').querySelector('select'),s.secondExpression,!pair);
    if (!pair && !custom && direction[s.sliceMode]) {
      const a=el('otherRegion').querySelector('select').options;
      a[0].textContent=s.sliceMode+' ≤ k';a[1].textContent=s.sliceMode+' ≥ k';
    }
    el('spatialPlot').classList.toggle('has-views',anyProjection(s));
  }
  function describe(s,m) {
    syncLimits(s,m.bounds);
    const {pair,custom,projecting,solid}=modes(s);
    const legend=el('sectionLegend'), note=el('regionNote');
    const tokens=[];
    if (m.plane) tokens.push(custom?'ax + by + cz = d':'平行 '+direction[sectionAxis(s)]+' 平面');
    if (pair) tokens.push('两曲面相交');
    if (m.cut.lines.length)tokens.push('交线 '+m.cut.lines.length+' 条');
    if (m.section)tokens.push('截面积 ≈ '+fmt(m.section.area));
    legend.hidden=!tokens.length;
    legend.textContent=tokens.join('   ·   ');
    const text=[];
    if (pair && m.plane) text.push('青色为公共体截面，亮线为两曲面交线。');
    if (solid && !(pair && m.plane)) text.push(pair?'投影取两个所选区域的交集。':m.trim?'投影取裁切后保留的区域。':'投影取主曲面所选一侧，移动截面不改变立体。');
    if (projecting || m.section) text.push('按视框内区域数值近似，细小结构可能省略。');
    note.textContent=text.join('');
    note.hidden=!text.length;
  }
  return {sync,describe,fixMode};
}
