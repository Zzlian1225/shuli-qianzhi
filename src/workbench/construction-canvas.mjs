import { clipLine, lineDistance, resolveConstruction, isPoint } from './geometry.mjs';
import { planeView, distance } from './spatial-math.mjs';
import { pen, drawGrid } from './spatial-canvas.mjs';

export function drawConstruction(canvas,source,frame,{selected,refs=[],pending=[],hover}={}) {
  const {w,h,ratio,dark}=frame;
  const {ctx,colors:c,path,dot,label}=pen(canvas,w,h,ratio,dark);
  const view=planeView(source,w,h),map=view.toScreen;
  if(source.grid)drawGrid(view,w,h,c,path,label);
  const objects=resolveConstruction(source.items),hits=[];
  function ring(p,rx,ry,color,width) {
    if(Math.max(rx,ry)>1e6)return;
    ctx.setLineDash([]);ctx.beginPath();
    ctx.ellipse(p[0],p[1],rx,ry,0,0,Math.PI*2);
    ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
  }
  const emphasized=o=>selected===o.id||refs.includes(o.id);
  for(const obj of objects){
    const s=obj.shape;
    if(!s || s.kind==='point')continue;
    const active=emphasized(obj), lw=active?2.65:1.85;
    const color=active?c.amber:s.kind==='polygon'?c.blue:s.kind==='line'?c.sky:c.jade;
    let hit;
    if(s.kind==='line'){
      const points=clipLine(s,view,w,h);
      if(!points)continue;
      const [a,b]=points;
      path(points,color,lw,null,['parallel','perpendicular'].includes(obj.type)?[6,4]:[]);
      if(obj.type==='vector'){
        const angle=Math.atan2(b[1]-a[1],b[0]-a[0]);
        const end=t=>[b[0]-11*Math.cos(angle+t),b[1]-11*Math.sin(angle+t)];
        path([end(.4),b,end(-.4)],color,lw);
      }
      hit=p=>lineDistance(p,a,b);
    }else if(s.kind==='polygon'){
      const vertices=s.vertices.map(map);
      path([...vertices,vertices[0]],color,lw,color+'15');
      hit=p=>Math.min(...vertices.map((v,i)=>lineDistance(p,v,vertices[(i+1)%vertices.length])));
    }else{
      const center=map(s.p),rx=(s.r||s.rx)*view.scale,ry=(s.r||s.ry)*view.scale;
      ring(center,rx,ry,color,lw);
      hit=p=>Math.abs(Math.hypot((p[0]-center[0])/rx,(p[1]-center[1])/ry)-1)*Math.min(rx,ry);
    }
    hits.push({id:obj.id,type:obj.type,hit});
  }
  const used=[];
  for(const obj of objects){
    if(!obj.shape || !isPoint(obj.type))continue;
    const p=map(obj.shape.p),color=obj.type==='point'?c.blue:c.amber;
    if(emphasized(obj))dot(p,11,color,color+'24');
    dot(p,5,c.paper,color,1.6);
    if(source.labels){
      const positions=[[10,-13],[-10,14],[14,12],[-12,-12]].map(([x,y])=>[p[0]+x,p[1]+y]);
      const pos=positions.find(a=>used.every(b=>distance(a,b)>16))||positions[0];
      used.push(pos);label(obj.name,pos,color,12);
    }
    hits.push({id:obj.id,type:obj.type,hit:q=>distance(q,p)});
  }
  const points=pending.map(map);
  if(hover)points.push(hover);
  if(points.length>1)path(points,c.amber,1.5,null,[4,4]);
  for(const p of points)dot(p,4,c.paper,c.amber);
  function pick(p,tolerance,allow=()=>true){
    const candidates=hits.filter(o=>allow(o.type)).map(o=>({...o,d:o.hit(p)})).reverse()
      .filter(o=>o.d<=tolerance).sort((a,b)=>Number(isPoint(b.type))-Number(isPoint(a.type))||a.d-b.d);
    return candidates[0]?.id;
  }
  return {objects,view,pick};
}
