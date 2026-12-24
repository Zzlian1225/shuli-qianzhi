import { buildFunctionAsset, curveColors } from './math-assets.mjs';

const names = ['f', 'g', 'h', 'p'];
const format = value => String(Number(value.toPrecision(5)));
const ns = 'http://www.w3.org/2000/svg';
const $ = id => document.getElementById(id);
const fieldIds = ['workbenchXMin', 'workbenchXMax', 'workbenchYMin', 'workbenchYMax'];
function node(tag, attrs = {}, text = '') {
  const el = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  el.textContent = text;
  return el;
}

function draw(asset, preview, active) {
  const { domain, range } = asset.source;
  const svg = node('svg', { viewBox:'-52 -24 720 466', role:'img', 'aria-label':'函数图像与构造' });
  const grid = node('g', { stroke:'currentColor', opacity:'.14' });
  const labels = node('g', { fill:'currentColor', 'font-size':15 });
  for (let i=0; i<=4; i++) {
    const x = i * 160, y = i * 100;
    grid.append(node('line',{ x1:x,x2:x,y1:0,y2:400 }), node('line',{ x1:0,x2:640,y1:y,y2:y }));
    labels.append(node('text',{ x,y:426,'text-anchor':'middle' }, format(domain[0]+i*(domain[1]-domain[0])/4)),
      node('text',{ x:-10,y:y+5,'text-anchor':'end' },format(range[1]-i*(range[1]-range[0])/4)));
  }
  svg.append(grid, labels);
  const dots = [];
  const placed = [];
  for (const e of asset.elements) {
    const { role, guide, end } = e.customData.shuli;
    if (e.type === 'line') {
      svg.append(node('polyline', { points:e.points.map(p=>p.join(',')).join(' '), fill:'none', stroke:e.strokeColor,
        'stroke-width':role==='curve'?3:role==='axis'?1.4:2, 'stroke-dasharray':e.strokeStyle==='dashed'?'9 6':'none' }));
    }
    if (role === 'point') {
      const g = node('g', { 'data-guide':guide, 'data-end':end });
      const cx = e.x+5, cy = e.y+5;
      const overlaps = placed.some(p => Math.hypot(p.cx-cx, p.cy-cy) < 36);
      placed.push({cx,cy});
      const left = overlaps || cx > 605;
      g.append(node('circle',{ cx,cy,r:20,fill:'transparent' }),
        node('circle',{ cx,cy,r:active===guide?8:6,fill:e.strokeColor,stroke:'white','stroke-width':2 }),
        node('text',{ x:cx+(left?-12:12),y:cy<22?cy+25:cy-12,'text-anchor':left?'end':'start',fill:e.strokeColor,'font-size':15,'font-weight':600 },(asset.guides[guide].type==='tangent'?'P':end?'B':'A')+(guide+1)));
      dots.push(g);
    }
  }
  dots.sort((a,b)=>Number(+a.dataset.guide===active)-Number(+b.dataset.guide===active));
  svg.append(...dots);
  preview.replaceChildren(svg);
}

export function createPlotEditor() {
  const preview = $('workbenchMathPreview'), target = $('plotTarget'), error = $('workbenchMathError');
  const first = $('workbenchExpression'), insert = $('workbenchMathInsert');
  const extra = [], guides = [];
  let active = -1, drag = null, last = null;

  function values() {
    const [xmin,xmax,ymin,ymax] = fieldIds.map(id => $(id).valueAsNumber);
    return { expression:first.value, extraExpressions:extra.map(el=>el.value), domain:[xmin,xmax], range:[ymin,ymax],
      constructions:guides.map(g => ({type:g.type,curve:g.curve,a:g.a.valueAsNumber,...(g.b?{b:g.b.valueAsNumber}:{})})) };
  }
  function update() {
    try {
      const data = values();
      const asset = buildFunctionAsset(data);
      draw(asset,preview,active);
      last = asset;
      const guide = asset.guides[active];
      $('plotReadout').textContent = guide ? [
        guide.type==='secant'?'割线':'切线', '斜率 ≈ '+format(guide.slope), 'y ≈ '+format(guide.slope)+'x '+(guide.intercept<0?'− ':'+ ')+format(Math.abs(guide.intercept)),
        guide.points.some(p=>!p.visible)?'点在视野外，可调整范围':'拖动圆点调整横坐标'
      ].join('   ·   ') : '选择函数，添加切点或割线。';
      error.hidden = true; insert.disabled = false;
      preview.removeAttribute('data-stale');
      return data;
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false; insert.disabled = true;
      preview.dataset.stale = 'true';
      $('plotReadout').textContent = last ? '保留上一次有效预览' : '';
      return null;
    }
  }
  function refreshTargets(selected = 0) {
    target.replaceChildren(...names.slice(0,extra.length+1).map((name,i)=>new Option(name+'(x)',i)));
    target.selectedIndex = selected;
    $('plotAdd').disabled = extra.length === names.length-1;
    document.querySelectorAll('#plotFunctions label').forEach((label,i)=>{
      label.style.setProperty('--curve',curveColors[i]);
      label.firstElementChild.textContent = names[i]+'(x)';
      if (i) label.querySelector('input').setAttribute('aria-label',names[i]+' 的函数表达式');
    });
  }
  function removeButton(label, remove) {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.textContent = '×'; btn.setAttribute('aria-label',label);
    btn.onclick = remove;
    return btn;
  }
  function addExpression(value) {
    const label = document.createElement('label');
    label.className = 'workbench-field';
    const input = document.createElement('input');
    input.value = value; input.maxLength=240; input.spellcheck=false;
    extra.push(input);
    const remove = removeButton('移除函数',()=>{
      const index = extra.indexOf(input)+1;
      if (guides.some(g=>g.curve===index) && !confirm('同时移除这条函数上的切点与割线？')) return;
      for (const guide of [...guides]) {
        if (guide.curve===index) removeGuide(guide);
        else if (guide.curve>index) guide.curve--;
      }
      extra.splice(index-1,1); label.remove(); refreshTargets(); refreshGuides(); update();
    });
    label.append(document.createElement('span'),input,remove);
    $('plotFunctions').append(label);
    refreshTargets(extra.length);
    return input;
  }
  function refreshGuides() {
    guides.forEach((guide,i)=>{
      guide.heading.textContent = (guide.b?'割线 ':'切点 ')+(i+1)+' · '+names[guide.curve]+'(x)';
      guide.row.classList.toggle('active',i===active);
    });
    $('plotTangent').disabled = $('plotSecant').disabled = guides.length>=12;
  }
  function removeGuide(guide) {
    guides.splice(guides.indexOf(guide),1); guide.row.remove(); active=guides.length-1;
    refreshGuides();
  }
  function addGuide({type,curve,a,b}) {
    const row = document.createElement('section'), heading = document.createElement('strong');
    const guide = {type,curve,row,heading};
    const field = (text, value)=>{
      const label = document.createElement('label'); label.textContent=text;
      const input=document.createElement('input'); input.type='number'; input.step='any'; input.value=value;
      label.append(input); row.append(label);
      return input;
    };
    row.append(heading,removeButton('移除构造',()=>{removeGuide(guide);update();}));
    guide.a=field(type==='tangent'?'切点横坐标':'横坐标 a',a);
    if (type==='secant') guide.b=field('横坐标 b',b);
    row.addEventListener('focusin',()=>{active=guides.indexOf(guide); refreshGuides();update();});
    $('plotGuides').append(row);
    active=guides.push(guide)-1;
    refreshGuides();
  }
  function add(type) {
    const {domain:[a,b]} = values(), span = b-a;
    const start = a<=0 && b>=0 ? 0 : (a+b)/2;
    const step = span>2 ? 1 : span/4;
    addGuide({type,curve:target.selectedIndex,a:type==='tangent'?Math.min(b,start+step):start,b:start+step>b?start-step:start+step});
    update();
  }
  $('plotTangent').onclick=()=>add('tangent');
  $('plotSecant').onclick=()=>add('secant');
  $('plotAdd').onclick=()=>{addExpression('cos(x)').select();update();};
  $('workbenchMathForm').addEventListener('input',update);
  preview.addEventListener('pointerdown',event=>{
    const hit=event.target.closest('[data-guide]');
    if (!hit || !last || drag || event.button!==0) return;
    active=Number(hit.dataset.guide);
    drag={pointer:event.pointerId,field:guides[active][Number(hit.dataset.end)?'b':'a']};
    preview.setPointerCapture(event.pointerId); refreshGuides(); event.preventDefault();
  });
  preview.addEventListener('pointermove',event=>{
    if (event.pointerId!==drag?.pointer) return;
    const svg=preview.firstElementChild;
    const pos=new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse());
    const [a,b]=last.source.domain;
    drag.field.value=Number((a+Math.min(1,Math.max(0,pos.x/640))*(b-a)).toPrecision(6));
    update();
  });
  preview.addEventListener('lostpointercapture',()=>{drag=null;});
  return {
    update,
    load(source) {
      preview.replaceChildren(); last=null; drag=null; active=-1;
      $('plotGuides').replaceChildren(); guides.length=0;
      extra.forEach(input=>input.parentElement.remove()); extra.length=0;
      first.value=source?.expression || 'sin(x)';
      const limits=source ? [...source.domain,...source.range] : [-6.28,6.28,-2,2];
      fieldIds.forEach((id,i)=>{$(id).value=limits[i];});
      for (const expression of source?.extraExpressions || []) addExpression(expression);
      for (const guide of source?.constructions || []) addGuide(guide);
      refreshTargets(); refreshGuides(); update();
    }
  };
}
