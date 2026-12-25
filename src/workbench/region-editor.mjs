import { planarRegion } from './planar-region.mjs';
import { pen } from './spatial-canvas.mjs';
import { clamp, fmt } from './spatial-math.mjs';
import { curveColors } from './math-assets.mjs';

const el=id=>document.getElementById(id);
const examples={
  disk:{expressions:['x^2+y^2=1'],bounds:[[-2,2],[-1.4,1.4]],seeds:[[0,0]]},
  lens:{expressions:['(x+0.5)^2+y^2=1','(x-0.5)^2+y^2=1'],bounds:[[-2,2],[-1.3,1.3]],seeds:[[0,0]]},
  ring:{expressions:['x^2+y^2=1','x^2+y^2=4'],bounds:[[-3.6,3.6],[-2.4,2.4]],seeds:[[1.5,0]]},
  parabola:{expressions:['x^2','x'],bounds:[[-.6,1.6],[-.25,1.4]],seeds:[[.5,.4]]},
  sine:{expressions:['sin(x)'],bounds:[[-4,4],[-1.5,1.5]],seeds:[],interval:{a:0,b:Math.PI,first:0,second:-1}},
};
export const initialRegion={...examples.lens,interval:null};

// Only persist mathematical inputs. Screen coordinates and tessellations are transient.
export function regionSource(draft) {
  const {expressions,bounds,seeds,interval}=draft;
  const point=p=>Array.isArray(p)&&p.length===2&&p.every(n=>Number.isFinite(n)&&Math.abs(n)<=1e6);
  if(!Array.isArray(expressions)||!expressions.length||expressions.length>4||
     expressions.some(s=>typeof s!=='string'||!s.trim()||s.length>240))throw new RangeError('每条曲线需要 1 至 240 个字符');
  if(!Array.isArray(bounds)||bounds.length!==2||!bounds.every(p=>point(p)&&p[1]-p[0]>=1e-6))
    throw new RangeError('坐标范围应递增，绝对值不超过 10⁶');
  if(!Array.isArray(seeds)||seeds.length>32||!seeds.every(point))throw new RangeError('最多选取 32 个区域');
  let limits=null;
  if(interval!=null) {
    const {a,b,first,second}=interval;
    if(!point([a,b])||![first,second].every(i=>Number.isInteger(i)&&i>=-1&&i<expressions.length)||first===-1||first===second)
      throw new RangeError('请检查上下限，并选择不同的边界');
    limits={a,b,first,second};
  }
  return {kind:'region',schemaVersion:1,expressions:expressions.map(e=>e.trim()),bounds:bounds.map(p=>[...p]),
    interval:limits,seeds:limits?[]:seeds.map(p=>[...p])};
}

function draw(canvas,source,m,{w,h,ratio,dark}) {
  const {ctx,path,label,colors:c}=pen(canvas,w,h,ratio,dark);
  const [[x0,x1],[y0,y1]]=source.bounds;
  const scale=Math.min((w-36)/(x1-x0),(h-56)/(y1-y0));
  const midX=(x0+x1)/2,midY=(y0+y1)/2;
  const screen=([x,y])=>[w/2+(x-midX)*scale,h/2-(y-midY)*scale];
  const invert=([x,y])=>[midX+(x-w/2)/scale,midY-(y-h/2)/scale];
  const [left,top]=screen([x0,y1]),[right,bottom]=screen([x1,y0]);
  const [ox,oy]=screen([clamp(0,x0,x1),clamp(0,y0,y1)]);
  const size=45/scale,unit=10**Math.floor(Math.log10(size));
  const step=unit*[1,2,5,10].find(n=>n*unit>=size);
  ctx.fillStyle=c.grid+'50';ctx.fillRect(0,0,w,h);
  ctx.fillStyle=c.paper;ctx.fillRect(left,top,right-left,bottom-top);
  for(let i=Math.ceil(x0/step);i<=Math.floor(x1/step);i++) {
    const x=screen([i*step,0])[0];
    path([[x,top],[x,bottom]],i?c.grid:c.axis,i?.9:1.3);
    if(i&&x<right-11)label(fmt(i*step),[x,oy+13],c.ink,11);
  }
  for(let i=Math.ceil(y0/step);i<=Math.floor(y1/step);i++){
    const y=screen([0,i*step])[1];
    path([[left,y],[right,y]],i?c.grid:c.axis,i?.9:1.3);
    if(i&&y>top+9)label(fmt(i*step),[ox<30?ox+6:ox-6,y],c.ink,11,ox<30?'left':'right');
  }
  label('x',[right+9,oy],c.ink);label('y',[ox,top-11],c.ink);
  ctx.save();ctx.beginPath();ctx.rect(left,top,right-left,bottom-top);ctx.clip();
  ctx.beginPath();
  for(const loop of m.polygons) {
    if(!loop.length)continue;
    ctx.moveTo(...screen(loop[0]));
    for(let i=1;i<loop.length;i++)ctx.lineTo(...screen(loop[i]));
    ctx.closePath();
  }
  ctx.fillStyle=c.jade+'45';ctx.fill('evenodd');
  ctx.strokeStyle=c.jade;ctx.lineWidth=1.35;ctx.stroke();
  if(m.interval)for(const x of [m.interval.a,m.interval.b])
    path([screen([x,y0]),screen([x,y1])],c.jade,1.3,null,[4,4]);
  m.curves.forEach((curve,i)=>{
    for(const line of curve.paths)if(line.length)path(line.map(screen),dark?[c.blue,c.jade,c.amber,c.sky][i]:curveColors[i],2);
  });
  ctx.restore();
  if (!canvas.isConnected && m.area!=null && (m.interval||source.seeds.length)) {
    const signed=m.integral==null?'':'     ∫ ≈ '+fmt(m.integral);
    label((m.clipped&&!m.interval?'可见面积':'S')+' ≈ '+fmt(m.area)+signed,[w-14,14],c.jade,13,'right');
  }
  canvas.dataset.area=m.area==null?'':String(m.area);
  return p=>p[0]<left||p[0]>right||p[1]<top||p[1]>bottom?null:invert(p);
}

export function createRegionEditor({canvas,data,remember,refresh,stats,message}) {
  const list=el('regionCurves');
  let lastKey,model,locate,focusGroup;
  const edit=fn=>{remember();fn(data());refresh();};
  function bind(input,fn) {
    input.addEventListener('input',()=>{
      if(focusGroup!==input||input.tagName==='SELECT')remember();
      focusGroup=input;
      fn(data(),input.type==='number'?input.valueAsNumber:input.value);
      refresh(input);
    });
    input.onblur=()=>{focusGroup=null;};
  }
  const fields=['regionX0','regionX1','regionY0','regionY1'].map(el);
  fields.forEach((field,i)=>bind(field,(s,n)=>{s.bounds[i>>1][i%2]=n;}));
  for(const name of ['A','B','First','Second']){
    bind(el('region'+name),(s,n)=>{s.interval[name.toLowerCase()]=Number(n);});
  }
  function ranges(s) {
    const [[lo,hi]]=s.bounds;
    const a=clamp(0,lo,hi),b=clamp(1,lo,hi);
    const indices=model?.curves.flatMap((c,i)=>c.explicit?[i]:[])||[];
    return {a:a===b?lo:a,b:a===b?hi:b,first:indices[0]??0,second:indices[1]??-1};
  }
  el('regionPick').onclick=()=>edit(s=>{s.interval=null;});
  el('regionInterval').onclick=()=>edit(s=>{s.interval??=ranges(s);});
  el('regionClear').onclick=()=>edit(s=>{s.seeds=[];});
  el('regionExample').onchange=e=>{
    const preset=examples[e.target.value];
    if(preset)edit(s=>Object.assign(s,{interval:null},structuredClone(preset)));
    e.target.value='';
  };
  el('regionAdd').onclick=()=>{
    if(data().expressions.length>=4)return;
    edit(s=>s.expressions.push(''));
    list.lastElementChild.querySelector('input').focus();
  };
  function rebuild(count) {
    list.replaceChildren();
    const first=el('regionFirst'),second=el('regionSecond');
    first.replaceChildren();second.replaceChildren(new Option('x 轴','-1'));
    for(let i=0;i<count;i++){
      const row=document.createElement('div'),input=document.createElement('input');
      const name='C'+'₁₂₃₄'[i];
      row.className='region-row';row.style.setProperty('--curve',curveColors[i]);
      const tag=document.createElement('label');
      input.id='regionExpr'+i;tag.htmlFor=input.id;tag.textContent=name;
      input.setAttribute('aria-label','边界曲线 '+(i+1));
      input.maxLength=240;input.autocomplete='off';input.spellcheck=false;
      input.placeholder='y = f(x) 或 F(x,y) = 0';
      bind(input,(s,value)=>{s.expressions[i]=value;});
      row.append(tag,input);
      if(count>1) {
        const remove=document.createElement('button');
        remove.type='button';remove.textContent='×';remove.setAttribute('aria-label','删除曲线 '+(i+1));
        remove.onclick=()=>edit(s=>{
          s.expressions.splice(i,1);
          if(s.interval) {
            const t=s.interval;
            for(const k of ['first','second'])t[k]=t[k]===i?(k==='first'?0:-1):t[k]>i?t[k]-1:t[k];
            if(t.first===t.second)t.second=-1;
          }
        });
        row.append(remove);
      }
      list.append(row);first.add(new Option(name,i));second.add(new Option(name,i));
    }
  }
  function sync(s,skip) {
    if(list.children.length!==s.expressions.length)rebuild(s.expressions.length);
    const set=(field,v)=>{if(field!==skip)field.value=Number.isNaN(v)?'':v;};
    s.expressions.forEach((text,i)=>set(el('regionExpr'+i),text));
    fields.forEach((f,i)=>set(f,s.bounds[i>>1][i%2]));
    el('regionInterval').disabled=false;
    el('regionAdd').disabled=s.expressions.length>=4;
    el('regionClear').hidden=!!s.interval;
    el('regionClear').disabled=!s.seeds.length;
    el('regionPick').setAttribute('aria-pressed',String(!s.interval));
    el('regionInterval').setAttribute('aria-pressed',String(!!s.interval));
    el('regionLimits').hidden=!s.interval;
    if(s.interval)for(const key of ['A','B','First','Second'])set(el('region'+key),s.interval[key.toLowerCase()]);
    canvas.classList.toggle('is-picking',!s.interval);
    el('plotGesture').textContent=s.interval?'∫ (f − g) dx':'点击区域选取或取消';
  }
  function project(target,s,frame) {
    const key=JSON.stringify(s);
    if(key!==lastKey){model=planarRegion(s);lastKey=key;}
    const inverse=draw(target,s,model,frame);
    if(target===canvas)locate=inverse;
    return model;
  }
  function render(s,frame) {
    const m=project(canvas,s,frame);
    const noExplicit=!m.curves.some(c=>c.explicit);
    el('regionInterval').disabled=noExplicit&&!s.interval;
    el('regionInterval').title=noExplicit?'按区间需要显式函数 y = f(x)':'选择函数与积分上下限';
    for(const [i,curve] of m.curves.entries()){
      el('regionFirst').options[i].disabled=!curve.explicit;
      el('regionSecond').options[i+1].disabled=!curve.explicit;
    }
    const items=[[m.clipped&&!m.interval?'可见面积':'面积 S',m.area==null?'—':'≈ '+fmt(m.area)]];
    if(m.interval)items.push(['定积分',m.integral==null?'—':'≈ '+fmt(m.integral)]);
    stats(items);
    canvas.setAttribute('aria-label','积分区域，'+s.expressions.join('，')+'，'+items.flat().join(' '));
    return {hint:m.warning||'',disabled:!!m.interval && m.area==null};
  }
  function pick(p) {
    if(!model||!locate||data().interval)return;
    const point=locate(p);
    if(!point){message('请在坐标范围内选取');return;}
    try{
      const seeds=model.toggle(point);
      edit(s=>{s.seeds=seeds;});
    }catch(error){message(error.message);}
  }
  return {sync,project,render,pick};
}
