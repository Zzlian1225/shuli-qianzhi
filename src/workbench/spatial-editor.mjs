import { clamp, defaults, distance, fmt, round, sampleSurface, spatialSource, triangle } from './spatial-math.mjs';
import { drawSurface, drawTriangle } from './spatial-canvas.mjs';

const el = id => document.getElementById(id);
const kinds = ['surface', 'geometry'];
const angle = n => ((n+180)%360+360)%360-180;
const initial = (kind,source=defaults[kind],target=null) => ({
  draft: structuredClone(source), target, past: [], future: [], last: null, selected: 0,
});
const fixed = n => Math.round(n*100)/100;

export function createSpatialEditor({ commit, backToFunction }) {
  const form=el('spatialForm'), canvas=el('spatialPlot');
  const tabs=[...document.querySelectorAll('[data-math-kind]')];
  const fields=[...form.querySelectorAll('[data-key]')];
  const sessions={}, pointers=new Map();
  let kind='function', current, mesh, model, gesture, raf, inputGroup, wheelTime=0;
  const dark=()=>document.documentElement.dataset.theme==='dark';
  const button=el('spatialSubmit'), error=el('spatialError'), warning=el('spatialWarning');
  const surface=()=>kind==='surface';
  const data=()=>current.draft;
  const frame=()=>({ w:canvas.clientWidth,h:canvas.clientHeight,ratio:Math.min(2,window.devicePixelRatio||1),dark:dark() });
  function meshFor(s) {
    if(!mesh || mesh.expression!==s.expression || mesh.r!==s.radius) {
      mesh={ ...sampleSurface(s.expression,s.radius), expression:s.expression };
    }
    return mesh;
  }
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
    refresh();
  }
  function controls(skip) {
    const s=data();
    if(surface() && s.radius>0){
      const slider=el('surfaceSlice');
      slider.min=-s.radius;slider.max=s.radius;
      slider.step=s.radius/100;
    }
    for(const input of fields){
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
    el('sliceControl').hidden=!surface()||!s.showSlice;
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
  function render(){
    cancelAnimationFrame(raf);
    if(form.hidden||!canvas.clientWidth)return;
    try{
      const s=spatialSource(kind,data());
      const f=frame();
      let hint='';
      if(surface()){
        const m=meshFor(s), cuts=drawSurface(canvas,s,m,f);
        stats([['x、y 范围','±'+fmt(s.radius)],['采样 z 范围',fmt(m.lo)+' 到 '+fmt(m.hi)],
          ['视角',fmt(s.yaw)+'° / '+fmt(s.pitch)+'°']]);
        if(m.holes)hint='部分区域未定义或变化过快，已留空。';
        if(s.showSlice&&!cuts)hint+='当前截面没有连续交线。';
        canvas.setAttribute('aria-label','三维曲面 '+s.expression+'，拖动旋转，Ctrl 加滚轮缩放');
      }else{
        model=drawTriangle(canvas,s,current.selected,f);
        const items=[['面积',fmt(model.area)],['周长',fmt(model.perimeter)]];
        for(const [key,name,active] of [['G','重心',s.medians],['H','垂心',s.heights],['O','圆心',s.circle]]){
          if(!model.error && active)items.push([name+' '+key,'('+model.centers[key].map(fmt).join(', ')+')']);
        }
        stats(items);
        if(model.error)hint=model.error+'，已隐藏辅助构造。请移动一个顶点。';
        else if(model.vertices.some(([x,y])=>x<0||y<0||x>f.w||y>f.h))hint='有顶点在视野外，点击「适应图形」查看。';
        canvas.setAttribute('aria-label','三角形 ABC，拖动顶点或输入坐标。当前选中 '+'ABC'[current.selected]);
      }
      current.last=s;
      canvas.removeAttribute('data-stale');
      message(current.conflict?'原图已被修改或删除。你的修改可以另存为新图。':hint);error.hidden=true;button.disabled=Boolean(!surface()&&model.error);
      return button.disabled?null:s;
    }catch(e){
      canvas.dataset.stale='true';error.hidden=false;error.textContent=e.message;
      message(current.last?'保留上一次有效预览，修正后即可插入。':'请先修正输入。');
      if(current.last){
        const s=current.last;
        if(surface())drawSurface(canvas,s,meshFor(s),frame());
        else drawTriangle(canvas,s,current.selected,frame());
      }else{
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
    pointers.clear();gesture=null;inputGroup=null;wheelTime=0;mesh=null;model=null;
    for(const k of kinds)sessions[k]=initial(k);
  }
  function select(next){
    pointers.clear();gesture=null;inputGroup=null;wheelTime=0;
    cancelAnimationFrame(raf);
    kind=next;current=sessions[kind];
    el('workbenchMath').scrollTop=0;
    for(const tab of tabs)tab.setAttribute('aria-pressed',String(tab.dataset.mathKind===kind));
    el('workbenchMathForm').hidden=kind!=='function';form.hidden=kind==='function';
    if(form.hidden){backToFunction();return;}
    for(const area of form.querySelectorAll('[data-spatial]'))area.hidden=area.dataset.spatial!==kind;
    canvas.dataset.tool=kind;
    el('plotGesture').textContent=surface()?'拖动旋转 · 双指或 Ctrl + 滚轮缩放':'拖动顶点 · 方向键微调';
    el('scaleLabel').textContent=surface()?'各轴独立缩放':'横纵等比例';
    controls();render();
  }
  reset();
  for(const tab of tabs)tab.onclick=()=>select(tab.dataset.mathKind);
  for(const b of form.querySelectorAll('[data-example]'))b.onclick=()=>{
    remember();data().expression=b.dataset.example;refresh();
  };
  for(const b of form.querySelectorAll('[data-vertex]'))b.onclick=()=>{
    current.selected=Number(b.dataset.vertex);refresh();
  };
  for(const field of fields){
    field.addEventListener('input',()=>{
      if(inputGroup!==field || field.type==='checkbox')remember();
      inputGroup=field;
      const key=field.dataset.key, s=data();
      const n=field.type==='checkbox'?field.checked:field.type==='text'?field.value:field.valueAsNumber;
      if(key==='x'||key==='y')s.points[current.selected][Number(key==='y')]=n;
      else if(key==='cx'||key==='cy')s.center[Number(key==='cy')]=n;
      else s[key]=n;
      if(surface() && key==='radius' && n>0)s.slice=clamp(s.slice,-n,n);
      refresh(field);
    });
    field.addEventListener('change',()=>{inputGroup=null;});
    field.addEventListener('blur',()=>{inputGroup=null;});
  }
  el('resetCamera').onclick=()=>{
    remember();const {yaw,pitch,zoom}=defaults.surface;Object.assign(data(),{yaw,pitch,zoom});refresh();
  };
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
  el('spatialNew').onclick=()=>{sessions[kind]=initial(kind);select(kind);};
  form.addEventListener('submit',event=>{
    event.preventDefault();
    const source=render();if(!source)return;
    try{
      // Reproject at a fixed resolution so portable output is independent of the
      // device, display theme and transient editor overlays.
      const copy=document.createElement('canvas');
      const output={ w:720,h:450,ratio:2,dark:false };
      if(surface())drawSurface(copy,source,meshFor(source),output);
      else drawTriangle(copy,source,-1,output);
      const result=commit(source,current.conflict?null:current.target,copy.toDataURL('image/png'));
      if(result?.conflict){
        current.conflict=true;
        controls();
        render();
      }
    }catch(e){error.hidden=false;error.textContent=e.message;}
  });

  const local=e=>{const r=canvas.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top];};
  const zoomTo=z=>{data().zoom=fixed(clamp(z,.4,4));};
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==0||pointers.size>=2||canvas.hasAttribute('data-stale'))return;
    const p=local(e);
    if(!surface()){
      if(pointers.size||!model)return;
      const candidates=[0,1,2].filter(i=>distance(model.vertices[i],p)<(e.pointerType==='touch'?26:17));
      if(!candidates.length)return;
      current.selected=candidates.includes(current.selected)?current.selected:candidates.sort((a,b)=>distance(model.vertices[a],p)-distance(model.vertices[b],p))[0];
    }
    canvas.setPointerCapture(e.pointerId);e.preventDefault();
    pointers.set(e.pointerId,p);
    if(pointers.size===1){remember();gesture={ p, yaw:data().yaw,pitch:data().pitch }; }
    else gesture={ dist:Math.max(1,distance(...pointers.values())),zoom:data().zoom };
    refresh();
  });
  canvas.addEventListener('pointermove',e=>{
    if(!pointers.has(e.pointerId))return;
    const p=local(e);pointers.set(e.pointerId,p);
    if(!surface()){
      data().points[current.selected]=model.view.toWorld(p).map(n=>clamp(n,-1e6,1e6));
    }else if(pointers.size===2)zoomTo(gesture.zoom*distance(...pointers.values())/gesture.dist);
    else {
      data().yaw=fixed(angle(gesture.yaw+(p[0]-gesture.p[0])*.45));
      data().pitch=fixed(clamp(gesture.pitch+(p[1]-gesture.p[1])*.35,-89,89));
    }
    refresh();
  });
  function release(e){
    if(!pointers.delete(e.pointerId))return;
    gesture=pointers.size?{p:[...pointers.values()][0],yaw:data().yaw,pitch:data().pitch}:null;
  }
  for(const type of ['lostpointercapture','pointercancel','pointerup'])canvas.addEventListener(type,release);
  canvas.addEventListener('wheel',e=>{
    if(!surface()||!(e.ctrlKey||e.metaKey))return;
    e.preventDefault();
    if(!wheelTime || performance.now()-wheelTime>350)remember();
    wheelTime=performance.now();zoomTo(data().zoom*Math.exp(-e.deltaY*.002));refresh();
  },{passive:false});
  canvas.addEventListener('keydown',e=>{
    const k=e.key;
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(k))return;
    e.preventDefault();e.stopPropagation();
    const dx=Number(k==='ArrowRight')-Number(k==='ArrowLeft'),dy=Number(k==='ArrowUp')-Number(k==='ArrowDown');
    remember();
    if(surface()){
      data().yaw=fixed(angle(data().yaw+dx*5));data().pitch=clamp(data().pitch+dy*5,-89,89);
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
          const source=spatialSource(meta.kind,meta.source);
          sessions[meta.kind]=initial(meta.kind,source,{id:element.id,version:element.version,fileId:element.fileId});
          select(meta.kind);return;
        }catch{ /* Imported images with unknown parameters remain intact. */ }
      }
      select('function');
    },
    select,
  };
}
