import { blankConstruction, constructionSource, tools, intersectable, intersections, isPoint, withoutObject } from './geometry.mjs';
import { drawConstruction } from './construction-canvas.mjs';
import { distance, fmt, clamp } from './spatial-math.mjs';

const el=id=>document.getElementById(id);
const point=(x,y)=>[x,y].map(v=>clamp(+v.toFixed(7),-1e6,1e6));
const demo=()=>({...structuredClone(blankConstruction),items:[
  {id:1,type:'point',refs:[],xy:[-1.6,0]},{id:2,type:'point',refs:[],xy:[1.6,0]},
  {id:3,type:'circle',refs:[1,2]},{id:4,type:'circle',refs:[2,1]},
  {id:5,type:'intersection',refs:[3,4],branch:0},{id:6,type:'intersection',refs:[3,4],branch:1},
  {id:7,type:'polygon',refs:[1,5,2,6]},{id:8,type:'line',refs:[5,6]},{id:9,type:'segment',refs:[1,2]},
]});

export function createConstructionEditor({canvas,active,data,remember,refresh,stats}) {
  const bar=el('geoTools'),list=el('geoList'),instruction=el('geoInstruction');
  let tool='move',pending=[],selected=null,model,drag,hover,notice='',stamp='';
  const buttons=new Map();
  const selectedObject=()=>model?.objects.find(o=>o.id===selected);
  const choose=t=>{
    tool=t;pending=[];hover=null;drag=null;notice='';
    for(const [key,b] of buttons)b.setAttribute('aria-pressed',String(key===tool));
    el('geoSidesRow').hidden=t!=='regular';
    el('geoClose').hidden=t!=='polygon';
    canvas.classList.toggle('constructing',active()&&t!=='move');
  };
  const icons=[
    'M5 3v15l4-4 4 7 3-2-4-7 6-1Z','M12 8a4 4 0 1 0 .01 8A4 4 0 0 0 12 8Z',
    'M5 18 19 6M4 17h2v2H4ZM18 5h2v2h-2Z','M2 20 22 4M7 14h2v2H7Zm8-6h2v2h-2Z',
    'M4 18 22 3M3 17h2v2H3Z','M3 19 20 5M13 5h7v7',
    'M12 3a9 9 0 1 0 .01 18A9 9 0 0 0 12 3M12 12l7-5',
    'M2 12a10 6 0 1 0 20 0 10 6 0 1 0-20 0','M3 5h18v14H3Z',
    'M3 18 7 4 20 8 16 20Z','M12 2 21 7v10l-9 5-9-5V7Z',
    'M12 3a9 9 0 1 0 .01 18A9 9 0 0 0 12 3M12 3l8 13H4Z',
    'M3 12h18M10 10h4v4h-4Z','M2 15 15 2M9 22 22 9',
    'M3 18h18M10 3v15m0-5h5v5','M4 4 20 20M4 20 20 4M10 10h4v4h-4Z'
  ];
  for(const [id,[name,,hint]] of Object.entries(tools)){
    const b=document.createElement('button');
    b.type='button';b.dataset.geo=id;b.title=hint;
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',icons[buttons.size]);
    svg.append(path);b.append(svg,name);
    // A pinch gesture can suppress the browser's next synthetic click.
    // Pointer cancellation still lets vertical swipes scroll the panel.
    let press;
    b.onpointerdown=e=>{press=e.pointerType==='touch'?[e.clientX,e.clientY]:null;};
    b.onpointercancel=()=>{press=null;};
    b.onpointerup=e=>{
      if(press&&distance(press,[e.clientX,e.clientY])<10){choose(id);refresh();}
      press=null;
    };
    b.onclick=()=>{if(tool!==id){choose(id);refresh();}};
    buttons.set(id,b);bar.append(b);
  }
  const reset=()=>{choose('move');selected=null;model=null;stamp='';};
  function render(s,frame){
    const position=entry=>entry.xy||model?.objects.find(o=>o.id===entry.id)?.shape?.p;
    const pts=pending.map(position).filter(Boolean);
    model=drawConstruction(canvas,s,frame,{selected,refs:pending.map(p=>p.id),pending:pts,hover});
    const {objects}=model;
    const optionKey=JSON.stringify(objects.map(o=>[o.id,o.name,!!o.shape]));
    if(stamp!==optionKey){
      stamp=optionKey;
      list.replaceChildren(new Option('选择对象 · '+objects.length,''));
      for(const o of objects)list.add(new Option(o.name+(o.shape?'':' · 暂不可用'),String(o.id)));
    }
    const o=selectedObject(),shape=o?.shape;
    list.value=o?String(o.id):'';
    el('geoRemove').disabled=!o;el('geoClear').disabled=!objects.length;
    el('geoXY').hidden=o?.type!=='point';
    if(o?.type==='point')for(const [i,id] of ['geoX','geoY'].entries())if(document.activeElement!==el(id))el(id).value=o.xy[i];
    el('geoClose').disabled=pending.length<3;
    el('geoCancel').hidden=!pending.length;
    instruction.textContent=notice||tools[tool][2]+(pending.length?' · 已选 '+pending.length:'');
    const items=[['点',objects.filter(x=>isPoint(x.type)).length],['图形',objects.filter(x=>!isPoint(x.type)).length]];
    if(o)items.push(['选中',o.name]);
    if(shape?.kind==='circle')items.push(['半径',fmt(shape.r)],['面积',fmt(Math.PI*shape.r**2)]);
    if(shape?.kind==='ellipse')items.push(['面积',fmt(Math.PI*shape.rx*shape.ry)]);
    if(shape?.kind==='polygon')items.push(['面积',fmt(shape.area)],['周长',fmt(shape.perimeter)]);
    if(shape?.kind==='point')items.push(['坐标','('+shape.p.map(fmt).join(', ')+')']);
    if(shape?.kind==='line'&&shape.max===1)items.push(['长度',fmt(Math.hypot(...shape.d))]);
    stats(items);
    canvas.dataset.objects=objects.length;
    const invalid=objects.filter(x=>!x.shape).length;
    return {disabled:!objects.some(x=>x.shape)||pending.length>0,
      hint:pending.length?'完成当前构造或取消选点后再插入。':invalid?invalid+' 个构造当前无定义，调整关联点即可恢复。':''};
  }
  function finish(){
    const s=data(),items=s.items.slice();
    let id=Math.max(0,...items.map(o=>o.id))+1;
    const refs=pending.map(p=>{
      if(p.id)return p.id;
      items.push({id,type:'point',refs:[],xy:p.xy});
      return id++;
    });
    if(tool==='intersection'){
      const shapes=refs.map(i=>model.objects.find(o=>o.id===i)?.shape);
      const matches=intersections(...shapes);
      if(!matches.length){notice='当前两对象没有可用交点，请重新选取。';pending=[];refresh();return;}
      for(let branch=0;branch<matches.length;branch++)items.push({id:id++,type:tool,refs,branch});
    }else if(tool!=='point'){
      const shape={id,type:tool,refs};
      if(tool==='regular')shape.n=Number(el('geoSides').value);
      items.push(shape);
    }
    try{constructionSource({...s,items});}
    catch(error){notice=error.message;refresh();return;}
    remember();s.items=items;selected=items.at(-1).id;
    pending=[];hover=null;notice='';refresh();
  }
  function locate(p){
    const v=model.view.toWorld(p);
    return point(...(data().snap?v.map(Math.round):v));
  }
  function down(e,p){
    if(!model||drag)return;
    const tolerance=e.pointerType==='touch'?20:12;
    notice='';hover=null;
    if(tool==='move'){
      selected=model.pick(p,tolerance)||null;
      const o=selectedObject();
      if(o&&o.type!=='point'&&isPoint(o.type)){notice='关联点随原对象移动。';refresh();return;}
      const ids=new Set();
      const collect=id=>{
        if(ids.has(id))return;
        ids.add(id);model.objects.find(o=>o.id===id)?.refs.forEach(collect);
      };
      if(o)collect(o.id);
      drag={pointer:e.pointerId,p,scale:model.view.scale,center:data().center,ids,points:data().items.filter(x=>x.type==='point'&&ids.has(x.id)).map(x=>[x,x.xy])};
      canvas.setPointerCapture(e.pointerId);
      refresh();return;
    }
    const crossing=tool==='intersection';
    const id=model.pick(p,tolerance,crossing?intersectable:isPoint);
    if(crossing&&!id){notice='请点在线或圆的轮廓上。';refresh();return;}
    if(id&&tool==='point'){selected=id;refresh();return;}
    const candidate=id?{id}:{xy:locate(p)};
    const repeated=pending.findIndex(q=>id?q.id===id:q.xy&&distance(model.view.toScreen(q.xy),model.view.toScreen(candidate.xy))<tolerance);
    if(repeated!==-1){
      if(!repeated&&tool==='polygon'&&pending.length>=3)finish();
      else{notice='请选另一个位置。';refresh();}
      return;
    }
    pending.push(candidate);
    if(tool==='point'||pending.length===tools[tool][1])finish();
    else refresh();
  }
  function move(e,p){
    if(!drag){
      if(pending.length&&tool!=='intersection'){hover=p;refresh();}
      return;
    }
    if(drag.pointer!==e.pointerId)return;
    if(!drag.started){
      if(distance(drag.p,p)<2)return;
      drag.started=true;remember();
    }
    const dx=(p[0]-drag.p[0])/drag.scale,dy=(drag.p[1]-p[1])/drag.scale;
    if(!drag.ids.size)data().center=point(drag.center[0]-dx,drag.center[1]-dy);
    else{
      const [x,y]=drag.points[0][1];
      const tx=data().snap?Math.round(x+dx)-x:dx,ty=data().snap?Math.round(y+dy)-y:dy;
      for(const [item,xy] of drag.points)item.xy=point(xy[0]+tx,xy[1]+ty);
    }
    refresh();
  }
  function up(e){if(drag?.pointer===e.pointerId)drag=null;}
  const cancel=()=>{choose(tool);refresh();};
  el('geoClose').onclick=finish;
  el('geoCancel').onclick=cancel;
  el('geoExample').onclick=()=>{remember();reset();Object.assign(data(),demo());refresh();};
  el('geoClear').onclick=()=>{remember();reset();data().items=[];refresh();};
  el('geoRemove').onclick=()=>{
    if(!selected)return;
    remember();data().items=withoutObject(data().items,selected);reset();refresh();
  };
  list.onchange=()=>{choose('move');selected=Number(list.value)||null;refresh();};
  for(const [i,id] of ['geoX','geoY'].entries()){
    el(id).onchange=()=>{
      const item=data().items.find(o=>o.id===selected);
      if(!item||item.type!=='point')return;
      const v=el(id).valueAsNumber;
      if(Number.isFinite(v)&&Math.abs(v)<=1e6){remember();item.xy[i]=v;}
      else el(id).value=item.xy[i];
      refresh();
    };
  }
  function key(e){
    if(e.key==='Escape'&&pending.length){cancel();return true;}
    if(e.key==='Enter'&&tool==='polygon'&&pending.length>=3){finish();return true;}
    if(e.key==='Delete'&&selected){el('geoRemove').click();return true;}
    if(!e.key.startsWith('Arrow'))return false;
    const item=data().items.find(x=>x.id===selected);
    const axis=['ArrowLeft','ArrowRight'].includes(e.key)?0:1;
    const sign=['ArrowRight','ArrowUp'].includes(e.key)?1:-1;
    if(item?.type==='point'){
      remember();item.xy[axis]=clamp(item.xy[axis]+sign*(data().snap?1:data().radius*.01),-1e6,1e6);
      refresh();
    }
    return true;
  }
  function fit(){
    const points=[];
    for(const o of model.objects){
      const s=o.shape;
      if(!s)continue;
      if(s.kind==='point')points.push(s.p);
      if(s.kind==='polygon')points.push(...s.vertices);
      if(['circle','ellipse'].includes(s.kind))for(const sign of [-1,1])points.push([s.p[0]+sign*(s.r||s.rx),s.p[1]+sign*(s.r||s.ry)]);
    }
    if(!points.length)return;
    const bounds=[0,1].map(i=>[Math.min(...points.map(p=>p[i])),Math.max(...points.map(p=>p[i]))]);
    remember();data().center=point(...bounds.map(([a,b])=>(a+b)/2));
    data().radius=clamp(Math.max(...bounds.map(([a,b])=>(b-a)*.55)),.1,2e6);
    refresh();
  }
  el('geoFit').onclick=fit;
  return {reset,render,down,move,up,key,activate:()=>choose(tool)};
}
