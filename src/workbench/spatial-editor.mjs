import { blankConstruction, constructionSource } from './geometry.mjs';
import { createConstructionEditor } from './construction-editor.mjs';
import { drawConstruction } from './construction-canvas.mjs';
import { createRegionEditor, initialRegion, regionSource } from './region-editor.mjs';
import { surfaceFrame } from './section-canvas.mjs';
import { sectionAxis, sectionExamples } from './section-settings.mjs';
import { isImplicit } from './implicit.mjs';
import { createSectionModel } from './section-model.mjs';
import { createSectionControls } from './section-controls.mjs';
import { clamp, defaults, distance, fmt, round, spatialSource, triangle } from './spatial-math.mjs';
import { drawSurface, drawTriangle, drawPolar } from './spatial-canvas.mjs';

const el = id => document.getElementById(id);
const kinds = ['surface', 'region', 'geometry', 'construction', 'polar'];
const normalize=(kind,draft)=>kind==='region'?regionSource(draft):kind==='construction'?constructionSource(draft):spatialSource(kind,draft);
const angle = n => ((n+180)%360+360)%360-180;
const initial = (kind,source=kind==='region'?initialRegion:kind==='construction'?blankConstruction:defaults[kind],target=null) => ({
  draft: structuredClone(source), target, past: [], future: [], last: null, selected: 0,
});
const fixed = n => Math.round(n*100)/100;

export function createSpatialEditor({ commit, backToFunction }) {
  const form=el('spatialForm'), canvas=el('spatialPlot');
  const tabs=[...document.querySelectorAll('[data-math-kind]')];
  const fields=[...form.querySelectorAll('[data-key]')];
  const sessions={}, pointers=new Map();
  let kind='function', current, meshFor, model, gesture, raf, inputGroup, wheelTime=0;
  const dark=()=>document.documentElement.dataset.theme==='dark';
  const button=el('spatialSubmit'), error=el('spatialError'), warning=el('spatialWarning');
  const surface=()=>kind==='surface';
  const data=()=>current.draft;
  const building=()=>kind==='construction';
  const polar=()=>kind==='polar';
  const region=()=>kind==='region';
  let pan=false;
  const regions=createRegionEditor({canvas,data,remember,refresh,stats,message});
  let geometryMode='construction';
  const free=createConstructionEditor({canvas,active:building,data,remember,refresh,stats});
  const frame=()=>({ w:canvas.clientWidth,h:canvas.clientHeight,ratio:Math.min(2,window.devicePixelRatio||1),dark:dark() });
  const sections=createSectionControls({form,data,remember,refresh});
  function updateHistory() {
    el('spatialUndo').disabled=!current.past.length;
    el('spatialRedo').disabled=!current.future.length;
  }
  function remember(){
    current.past.push(structuredClone(data()));
    if(current.past.length>60)current.past.shift();
    current.future=[];updateHistory();
  }
  function historyStep(undo){
    const from=undo?current.past:current.future, to=undo?current.future:current.past;
    if(!from.length)return;
    inputGroup=null;wheelTime=0;to.push(data());current.draft=from.pop();
    if(building())free.reset();
    refresh();
  }
  function controls(skip) {
    const s=data();
    for(const input of fields){
      if(input.closest('#sliceControl')&&!surface())continue;
      if(input===skip || input.closest('[data-spatial]')?.hidden)continue;
      const key=input.dataset.key;
      let value=s[key];
      if(key==='x'||key==='y')value=s.points[current.selected][Number(key==='y')];
      if(key==='cx'||key==='cy')value=s.center[Number(key==='cy')];
      if(input.type==='checkbox')input.checked=value;
      else input.value=Number.isNaN(value)?'':value;
    }
    for(const b of form.querySelectorAll('[data-vertex]'))b.setAttribute('aria-pressed',String(+b.dataset.vertex===current.selected));
    for(const b of form.querySelectorAll('[data-example]'))b.setAttribute('aria-pressed',String(b.dataset.example===s.expression));
    if(region())regions.sync(s,skip);
    if(surface())sections.sync(s);
    else{
      el('clipActions').hidden=el('sliceControl').hidden=el('sectionLegend').hidden=el('regionNote').hidden=true;
      canvas.classList.remove('has-views');
    }
    if(surface())el('surfaceZoom').textContent=Math.round(s.zoom*100)+'%';
    button.textContent=current.conflict?'另存为新图':current.target?'更新图形':'插入图形';
    updateHistory();
  }
  function message(text){
    warning.hidden=!text;warning.textContent=text;
  }
  function stats(items){
    const list=el('spatialStats');
    list.replaceChildren(...items.map(([name,value])=>{
      const item=document.createElement('div'), heading=document.createElement('span'), n=document.createElement('strong');
      heading.textContent=name;n.textContent=value;item.append(heading,n);return item;
    }));
  }
  function project(target,s,f){
    if(region())return regions.project(target,s,f);
    if(surface())return drawSurface(target,s,meshFor(s),f);
    if(polar())return drawPolar(target,s,f);
    if(building())return drawConstruction(target,s,f);
    return drawTriangle(target,s,-1,f);
  }
  function render(){
    cancelAnimationFrame(raf);
    if(form.hidden||!canvas.clientWidth)return;
    try{
      const s=normalize(kind,data());
      const f=frame();
      let hint='', disabled=false;
      if(surface()){
        const m=meshFor(s), cuts=drawSurface(canvas,s,m,f);
        sections.describe(s,m);
        const cube=m.first.implicit||m.other?.implicit;
        el('rangeTitle').textContent=cube?'x、y、z 范围 ±r':'x、y 范围 ±r';
        el('equalOption').hidden=!!cube;
        el('scaleLabel').textContent=cube?'三元隐式 · 三轴等比例':s.equalScale?'三轴等比例':'高度独立缩放';
        stats([['z',m.bounds[2].map(fmt).join(' … ')],['视角',fmt(s.yaw)+'° / '+fmt(s.pitch)+'°']]);
        if(m.first.holes || m.other?.holes)hint='部分区域未定义或变化过快，已留空。';
        if(m.cut.coincident)hint+='两面重合，没有唯一交线。';
        else if(s.showSlice&&!cuts)hint+='当前视框内未检测到连续交线。';
        if(!m.faces.length && m.trim && !m.section?.area)hint+='所选区域在视框内没有可见边界。';
        canvas.setAttribute('aria-label','三维曲面 '+s.expression+'，'+el('sectionLegend').textContent+'，拖动旋转，Shift 拖动平移，滚轮缩放');
      }else if(region()){
        ({hint,disabled}=regions.render(s,f));
      }else if(building()){
        ({hint,disabled}=free.render(s,f));
        canvas.setAttribute('aria-label','自由作图，选择工具后点击画布构造，移动工具可拖动点和图形');
      }else if(polar()){
        const {max,clipped}=drawPolar(canvas,s,f);
        stats([['角度范围',fmt(s.start)+'π 到 '+fmt(s.end)+'π'],['采样 |r| 最大值',fmt(max)]]);
        if(clipped)hint='曲线可能超出视野，试着增大视野半径。';
        canvas.setAttribute('aria-label','极坐标曲线 '+s.expression);
      }else{
        model=drawTriangle(canvas,s,current.selected,f);
        const items=[['面积',fmt(model.area)],['周长',fmt(model.perimeter)]];
        for(const [key,name,active] of [['G','重心',s.medians],['H','垂心',s.heights],['O','圆心',s.circle]]){
          if(!model.error && active)items.push([name+' '+key,'('+model.centers[key].map(fmt).join(', ')+')']);
        }
        stats(items);
        disabled=!!model.error;
        if(model.error)hint=model.error+'，已隐藏辅助构造。请移动一个顶点。';
        else if(model.vertices.some(([x,y])=>x<0||y<0||x>f.w||y>f.h))hint='有顶点在视野外，点击「适应图形」查看。';
        canvas.setAttribute('aria-label','三角形 ABC，拖动顶点或输入坐标。当前选中 '+'ABC'[current.selected]);
      }
      current.last=s;current.lastFrame=f;
      canvas.dataset.content=kind;canvas.removeAttribute('data-stale');
      message(current.conflict?'原图已被修改或删除。你的修改可以另存为新图。':hint);error.hidden=true;button.disabled=disabled;
      return button.disabled?null:s;
    }catch(e){
      if(surface())sections.clipping(e);
      canvas.dataset.stale='true';error.hidden=false;error.textContent=e.message;
      message(current.last?'保留上一次有效预览，修正后即可插入。':'请先修正输入。');
      if(current.last){
        const s=current.last;
        // Keep the last valid pixels while error rows resize the workspace.
        // A different tool may have borrowed this same canvas in the meantime.
        if(canvas.dataset.content!==kind)project(canvas,s,current.lastFrame||frame());
      }else{
        delete canvas.dataset.content;
        canvas.getContext('2d').clearRect(0,0,canvas.width,canvas.height);
        stats([]);
      }
      button.disabled=true;
      return null;
    }
  }
  function refresh(skip){
    controls(skip);
    cancelAnimationFrame(raf);raf=requestAnimationFrame(render);
  }
  function reset(){
    pointers.clear();gesture=null;inputGroup=null;wheelTime=0;meshFor=createSectionModel();model=null;
    for(const k of kinds)sessions[k]=initial(k);
    geometryMode='construction';free.reset();setPan(false);
  }
  function select(next){
    pointers.clear();gesture=null;inputGroup=null;wheelTime=0;
    cancelAnimationFrame(raf);
    kind=next;current=sessions[kind];
    const geo=building()||kind==='geometry';
    if(geo)geometryMode=kind;
    canvas.classList.remove('constructing','is-picking');
    if(canvas.dataset.tool!==kind)delete canvas.dataset.content;
    if(building())free.activate();
    el('geoModes').hidden=!geo;
    for(const b of form.querySelectorAll('[data-geometry-mode]'))b.setAttribute('aria-pressed',String(b.dataset.geometryMode===kind));
    el('workbenchMath').scrollTop=0;
    form.querySelector('.studio-inspector').scrollTop=0;
    form.querySelector('.spatial-stage').scrollTop=0;
    for(const tab of tabs)tab.setAttribute('aria-pressed',String(tab.dataset.mathKind===(geo?'geometry':kind)));
    el('workbenchMathForm').hidden=kind!=='function';form.hidden=kind==='function';
    if(form.hidden){backToFunction();return;}
    for(const area of form.querySelectorAll('[data-spatial]'))area.hidden=area.dataset.spatial!==kind;
    canvas.dataset.tool=kind;
    form.dataset.kind=kind;
    el('plotGesture').textContent=surface()?'Shift 平移 · 滚轮缩放':'拖动顶点 · 方向键微调';
    el('scaleLabel').textContent=surface()?'各轴独立缩放':'横纵等比例';
    if(building())el('plotGesture').textContent='点击已有点即可共用 · Ctrl + 滚轮缩放';
    if(polar())el('plotGesture').textContent='从正横轴逆时针计角';
    controls();render();
  }
  el('plotToRegion').onclick=()=>{
    const expressions=Array.from(document.querySelectorAll('#plotFunctions input'),f=>f.value);
    const bounds=['X','Y'].map(axis=>['Min','Max'].map(end=>el('workbench'+axis+end).valueAsNumber));
    // This is a copy, never replace the source plot or another board element.
    const draft={expressions,bounds,seeds:[],interval:null};
    if(sessions.region.target)sessions.region=initial('region',draft);
    else{
      sessions.region.past.push(sessions.region.draft);
      if(sessions.region.past.length>60)sessions.region.past.shift();
      sessions.region.draft=draft;sessions.region.future=[];sessions.region.last=null;
    }
    select('region');
  };
  reset();
  for(const tab of tabs)tab.onclick=()=>select(tab.dataset.mathKind==='geometry'?geometryMode:tab.dataset.mathKind);
  for(const b of form.querySelectorAll('[data-geometry-mode]'))b.onclick=()=>select(b.dataset.geometryMode);
  function showPresets(show){
    el('moreSurfaces').setAttribute('aria-expanded',String(show));
    el('moreSurfaces').textContent=show?'收起 ⌃':'更多 ⌄';
    el('extraSurfaces').hidden=!show;
  }
  el('moreSurfaces').onclick=()=>showPresets(el('extraSurfaces').hidden);
  for(const b of form.querySelectorAll('[data-example]'))b.onclick=()=>{
    showPresets(false);
    remember();data().expression=b.dataset.example;
    if(polar()){data().start=0;data().end=Number(b.dataset.turns||2);data().radius=3.6;}
    if(surface()){data().panX=data().panY=0;data().radius=2;data().slice=0;data().zoom=isImplicit(data().expression)?1.08:1;}
    refresh();
  };
  for(const b of form.querySelectorAll('[data-vertex]'))b.onclick=()=>{
    current.selected=Number(b.dataset.vertex);refresh();
  };
  for(const field of fields){
    field.addEventListener('input',()=>{
      if(inputGroup!==field || field.type==='checkbox')remember();
      inputGroup=field;
      const key=field.dataset.key, s=data();
      let n=field.type==='checkbox'?field.checked:field.type==='text'?field.value:field.valueAsNumber;
      if(field.tagName==='SELECT')n=['pairCut','projectionMode'].includes(key)?field.value:Number(field.value);
      if(surface() && field.id==='surfaceSlice')n=round(n);
      if(key==='x'||key==='y')s.points[current.selected][Number(key==='y')]=n;
      else if(key==='cx'||key==='cy')s.center[Number(key==='cy')]=n;
      else s[key]=n;
      if(surface()) {
        if (key==='pairCut')s.slice=0;
        if (key==='projectionMode' && !s.xy && !s.xz && !s.yz)s.xy=true;
        if (key==='radius' && n>0 && ['x','y'].includes(sectionAxis(s)))s.slice=clamp(s.slice,-n,n);
        sections.fixMode(s);
      }
      refresh(field);
    });
    field.addEventListener('change',()=>{inputGroup=null;});
    field.addEventListener('blur',()=>{inputGroup=null;});
  }
  function setPan(on) {
    pan=on;
    el('panSurface').setAttribute('aria-pressed',String(on));
    el('turnSurface').setAttribute('aria-pressed',String(!on));
    canvas.classList.toggle('is-panning',on);
  }
  el('turnSurface').onclick=()=>setPan(false);
  el('panSurface').onclick=()=>setPan(true);
  function camera(patch){
    remember();Object.assign(data(),patch);refresh();
  }
  el('resetCamera').onclick=()=>{
    const {yaw,pitch,zoom}=defaults.surface;
    setPan(false);camera({yaw,pitch,zoom,panX:0,panY:0});
  };
  el('cameraPreset').onchange=e=>{
    const angles={xy:[0,-90],xz:[0,0],yz:[-90,0]}[e.target.value];
    if(angles)camera({yaw:angles[0],pitch:angles[1],panX:0,panY:0});
    e.target.value='';
  };
  for(const [id,k] of [['zoomOutSurface',.8],['zoomOneSurface',0],['zoomInSurface',1.25]]){
    el(id).onclick=()=>camera({zoom:fixed(clamp(k?data().zoom*k:1,.4,4))});
  }
  el('fitTriangle').onclick=()=>{
    const {points}=data();
    if(!points.flat().every(n=>Number.isFinite(n)&&Math.abs(n)<=1e6))return;
    remember();
    const {centers,radius}=triangle(points);
    const ends=points.slice();
    if(centers && data().circle && radius<=1e6)ends.push(centers.O.map(x=>x-radius),centers.O.map(x=>x+radius));
    const bounds=[0,1].map(i=>[Math.min(...ends.map(p=>p[i])),Math.max(...ends.map(p=>p[i]))]);
    data().center=bounds.map(([a,b])=>clamp((a+b)/2,-1e6,1e6));
    data().radius=clamp(Math.max(...bounds.map(([a,b])=>(b-a)*.54)),.1,2e6);
    refresh();
  };
  el('spatialUndo').onclick=()=>historyStep(true);
  el('spatialRedo').onclick=()=>historyStep(false);
  el('spatialNew').onclick=()=>{sessions[kind]=initial(kind);if(building())free.reset();select(kind);};
  form.addEventListener('submit',event=>{
    event.preventDefault();
    const source=render();if(!source)return;
    try{
      // Reproject at a fixed resolution so portable output is independent of the
      // device, display theme and transient editor overlays.
      const copy=document.createElement('canvas');
      const output={ w:720,h:450,ratio:2,dark:false };
      project(copy,source,output);
      const result=commit(source,current.conflict?null:current.target,copy.toDataURL('image/png'));
      if(result?.conflict){
        current.conflict=true;
        controls();
        render();
      }
    }catch(e){error.hidden=false;error.textContent=e.message;}
  });

  const local=e=>{const r=canvas.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top];};
  const plotSize=()=>surfaceFrame(canvas.clientWidth,canvas.clientHeight,canvas.classList.contains('has-views'));
  const startDrag=(p,move)=>({p,move,yaw:data().yaw,pitch:data().pitch,panX:data().panX||0,panY:data().panY||0});
  const zoomTo=z=>{data().zoom=fixed(clamp(z,.4,4));};
  canvas.addEventListener('click',e=>{
    if(region()&&!canvas.hasAttribute('data-stale')&&e.detail)regions.pick(local(e));
  });
  canvas.addEventListener('pointerdown',e=>{
    if((e.button!==0&&!(surface()&&e.button===1))||pointers.size>=2||canvas.hasAttribute('data-stale'))return;
    const p=local(e);
    if(polar())return;
    if(region())return;
    if(surface()){
      const {width,height}=plotSize();
      if(p[0]>width||p[1]>height)return;
      canvas.focus({preventScroll:true});
    }
    if(building()){e.preventDefault();canvas.focus({preventScroll:true});free.down(e,p);return;}
    if(!surface()){
      if(pointers.size||!model)return;
      const candidates=[0,1,2].filter(i=>distance(model.vertices[i],p)<(e.pointerType==='touch'?26:17));
      if(!candidates.length)return;
      current.selected=candidates.includes(current.selected)?current.selected:candidates.sort((a,b)=>distance(model.vertices[a],p)-distance(model.vertices[b],p))[0];
    }
    canvas.setPointerCapture(e.pointerId);e.preventDefault();
    pointers.set(e.pointerId,p);
    if(pointers.size===1){remember();gesture=startDrag(p,pan||e.shiftKey||e.button===1); }
    else gesture={ dist:Math.max(1,distance(...pointers.values())),zoom:data().zoom };
    refresh();
  });
  canvas.addEventListener('pointermove',e=>{
    if(building()){free.move(e,local(e));return;}
    if(!pointers.has(e.pointerId))return;
    const p=local(e);pointers.set(e.pointerId,p);
    if(!surface()){
      data().points[current.selected]=model.view.toWorld(p).map(n=>clamp(n,-1e6,1e6));
    }else if(pointers.size===2)zoomTo(gesture.zoom*distance(...pointers.values())/gesture.dist);
    else if(gesture.move){
      const {width,height}=plotSize();
      data().panX=round(clamp(gesture.panX+(p[0]-gesture.p[0])/width,-4,4));
      data().panY=round(clamp(gesture.panY+(p[1]-gesture.p[1])/height,-4,4));
    }else {
      data().yaw=fixed(angle(gesture.yaw+(p[0]-gesture.p[0])*.45));
      data().pitch=fixed(clamp(gesture.pitch+(p[1]-gesture.p[1])*.35,-90,90));
    }
    refresh();
  });
  function release(e){
    if(building())free.up(e);
    if(!pointers.delete(e.pointerId))return;
    gesture=pointers.size?startDrag([...pointers.values()][0],pan):null;
  }
  for(const type of ['lostpointercapture','pointercancel','pointerup'])canvas.addEventListener(type,release);
  canvas.addEventListener('wheel',e=>{
    if(!surface()&&(!(building()||polar())||!(e.ctrlKey||e.metaKey)))return;
    e.preventDefault();
    if(!wheelTime || performance.now()-wheelTime>350)remember();
    wheelTime=performance.now();
    if(surface())zoomTo(data().zoom*Math.exp(-e.deltaY*.002));
    else data().radius=clamp(data().radius*Math.exp(e.deltaY*.002),.001,1e5);
    refresh();
  },{passive:false});
  canvas.addEventListener('keydown',e=>{
    if(polar()||region())return;
    if(building()){
      if(free.key(e)){e.stopPropagation();e.preventDefault();}
      return;
    }
    const k=e.key;
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(k))return;
    e.preventDefault();e.stopPropagation();
    const dx=Number(k==='ArrowRight')-Number(k==='ArrowLeft'),dy=Number(k==='ArrowUp')-Number(k==='ArrowDown');
    remember();
    if(surface()){
      if(pan||e.shiftKey){
        data().panX=round(clamp((data().panX||0)+dx*.03,-4,4));
        data().panY=round(clamp((data().panY||0)-dy*.03,-4,4));
      }else{
        data().yaw=fixed(angle(data().yaw+dx*5));data().pitch=clamp(data().pitch+dy*5,-90,90);
      }
    }else{
      const step=data().radius*(e.shiftKey ? .1 : .01);
      data().points[current.selected]=data().points[current.selected].map((n,i)=>round(n+(i?dy:dx)*step));
    }
    refresh();
  });
  form.addEventListener('keydown',e=>{
    if(e.key==='Escape')return;
    e.stopPropagation();
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'&&e.target.tagName!=='INPUT'){
      e.preventDefault();historyStep(!e.shiftKey);
    }
  });
  new ResizeObserver(()=>{if(canvas.clientWidth && !form.hidden)refresh(document.activeElement);}).observe(canvas);
  return {
    reset,
    open(element) {
      reset();
      const meta=element?.customData?.shuli;
      if(kinds.includes(meta?.kind) && element.type==='image' && meta.source?.schemaVersion===1){
        try{
          const source=normalize(meta.kind,meta.source);
          sessions[meta.kind]=initial(meta.kind,source,{id:element.id,version:element.version,fileId:element.fileId});
          select(meta.kind);return;
        }catch{ /* Imported images with unknown parameters remain intact. */ }
      }
      select('function');
    },
    select,
    openSurface(lesson){
      if(Object.hasOwn(sectionExamples,lesson)) {
        Object.assign(sessions.surface.draft,defaults.surface,sectionExamples[lesson]);
      }
      select('surface');
    },
    openImplicit(){
      select('surface');
      data().expression='x^2+y^2+z^2=2.25';
      data().zoom=1.08;
      controls();render();
    },
  };
}
