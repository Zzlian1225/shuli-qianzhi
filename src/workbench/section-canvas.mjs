import { clamp, fmt } from './spatial-math.mjs';
import { planeName, planeEquation, projectionAxes } from './section-settings.mjs';

const tick=n=>Number(n.toPrecision(3)).toString();
const valueText=(mesh)=>mesh.implicit ? mesh.expression+(mesh.expression.includes('=')?'':' = 0') :
  'z = '+mesh.expression.replace(/^(?:z|f\s*\(\s*x\s*,\s*y\s*\))\s*=\s*/i,'');
const inkFor=(view,c)=>({xy:c.jade,xz:c.blue,yz:c.sky})[view.plane];

function trace(ctx,paths,project,closed) {
  ctx.beginPath();
  for(const points of paths) {
    if (!points.length) continue;
    const start=project(points[0]);
    ctx.moveTo(start[0],start[1]);
    for (let i=1;i<points.length;i++) {
      const p=project(points[i]);
      ctx.lineTo(p[0],p[1]);
    }
    if(closed) ctx.closePath();
  }
}
function region(ctx,view,project,color,opacity) {
  if (view.polygons.length) {
    ctx.globalAlpha=opacity;
    trace(ctx,view.polygons,project,true);
    ctx.fillStyle=color;
    ctx.fill();
    ctx.globalAlpha=1;
  }
  ctx.setLineDash([]);
  trace(ctx,view.outline,project,false);
  ctx.strokeStyle=color; ctx.lineWidth=1.45; ctx.stroke();
}

function plotViews(pen,model,box) {
  const {ctx,path,colors:c,label}=pen;
  const {views,cut,bounds,mode}=model;
  const {x,y,w,h,row}=box;
  const width=w/(row?views.length:1),height=h/(row?1:views.length);
  const compact=width<136;
  const tiny=width<114;
  const color=mode==='solid'?c.jade:c.amber;
  ctx.save();
  ctx.translate(x,y);
  ctx.fillStyle=c.grid+'45';
  ctx.fillRect(0,0,w,h);
  path([[0,row?0:h],[0,0],[row?w:0,0]],c.axis+'80',1);
  for(const [index,view] of views.entries()) {
    ctx.save();
    ctx.translate(row?width*index:0,row?0:height*index);
    if (index) path([[0,0],[row?0:width,row?height:0]],c.axis+'65',1);
    const [i,j]=projectionAxes[view.plane];
    const [x0,x1]=bounds[i], [y0,y1]=bounds[j];
    const midX=width/2,midY=(height+5)*.5;
    const scale=Math.min((width-(tiny?18:38))/(x1-x0),(height-50)/(y1-y0));
    const local=(u,v)=>[midX+(u-(x0+x1)/2)*scale,midY-(v-(y0+y1)/2)*scale];
    const map=point=>local(point[i],point[j]);
    // Each orthographic view uses one world-unit scale in both directions.
    const xa=clamp(0,x0,x1),ya=clamp(0,y0,y1);
    const [lx,ty]=local(x0,y1), [rx,by]=local(x1,y0);
    ctx.fillStyle=c.paper;
    ctx.fillRect(lx,ty,rx-lx,by-ty);
    for(let n=0;n<=4;n++){
      const x=x0+(x1-x0)*n/4, y=y0+(y1-y0)*n/4;
      path([local(x,y0),local(x,y1)],c.grid,.7);
      path([local(x0,y),local(x1,y)],c.grid,.7);
    }
    path([local(xa,y0),local(xa,y1)],c.axis,1);
    path([local(x0,ya),local(x1,ya)],c.axis,1);
    region(ctx,view,map,mode==='solid'?inkFor(view,c):color,.33);
    if(mode==='curve') {
      trace(ctx,cut.lines,map,false);
      ctx.lineWidth=1.8;ctx.strokeStyle=c.amber;ctx.stroke();
    }
    label(planeName[view.plane],[midX,11],c.ink,compact?11:12);
    if(!tiny) {
      label('xyz'[i],[rx+8,local(x1,ya)[1]],c.ink,10);
      label('xyz'[j],[local(xa,y1)[0]-7,ty-2],c.ink,10);
    }
    label(view.area===null?'交线投影':'S ≈ '+tick(view.area),[midX,height-10],color,11,'center',width-8);
    ctx.restore();
  }
  ctx.restore();
}

export function surfaceFrame(w,h,hasViews) {
  const row=w<530;
  const strip=hasViews?(row?Math.min(h*.37,154):Math.min(200,Math.max(141,w*.254))):0;
  const width=w-(row?0:strip),height=h-(row?strip:0);
  return {row,strip,width,height};
}

export function renderSection(canvas,s,model,frame,pen) {
  const {w,h,dark}=frame;
  const {ctx,path,label,colors:c}=pen;
  const {bounds,cut,plane,section,views,first,other,faces,trim}=model;
  const {row,strip,width,height}=surfaceFrame(w,h,views.length);
  const a=s.yaw*Math.PI/180,b=s.pitch*Math.PI/180,ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b);
  const top=s.equalScale?(bounds[2][1]-bounds[2][0])/(2*s.radius):(first.implicit||other?.implicit)?1:.775;
  const span=Math.abs(ca)+Math.abs(sa);
  const scale=s.zoom*Math.min((width-32)/(2*span),(height-59)/(2*(span*Math.abs(sb)+top*cb)));
  const cx=width*(.5+(s.panX||0)),cy=height*(.5+(s.panY||0))+8;
  const project=([x,y,z])=>{
    const u=ca*x-sa*y, v=sa*x+ca*y;
    return [cx+scale*u,cy+scale*(sb*v-cb*z),cb*v+sb*z];
  };
  const [lo,hi]=bounds[2];
  const world=([x,y,z])=>project([x/s.radius,y/s.radius,top*(2*(z-lo)/(hi-lo)-1)]);
  const zx=sa>0?-1:1,zy=ca>0?-1:1;
  const wall=(plane,u,v)=>plane==='xy'?[u,v,sb>=0?-top:top]:plane==='xz'?[u,zy,v*top]:[zx,u,v*top];
  const corners=[[-1,-1],[1,-1],[1,1],[-1,1]];
  ctx.save();ctx.beginPath();ctx.rect(0,0,width,height);ctx.clip();
  for(const name of ['xy','yz','xz']) {
    const view=views.find(v=>v.plane===name);
    const screen=(u,v)=>project(wall(name,u,v));
    const cornersOnWall=corners.map(p=>screen(...p));
    const base=name==='xy', active=base||view;
    path([...cornersOnWall,cornersOnWall[0]],c.axis+'66',.85,active?(dark?'#152c42':'#eaf2f6'):null,[3,4]);
    if (!active)continue;
    for(let i=-3;i<=3;i++) {
      const ink=i?c.grid:c.axis+'b0';
      path([screen(i/4,-1),screen(i/4,1)],ink,.76);
      path([screen(-1,i/4),screen(1,i/4)],ink,.76);
    }
    if (!view)continue;
    const [i,j]=projectionAxes[name];
    const fraction=(x,d)=>2*(x-bounds[d][0])/(bounds[d][1]-bounds[d][0])-1;
    const shadow=p=>screen(fraction(p[i],i),fraction(p[j],j));
    region(ctx,view,shadow,inkFor(view,c),.24);
    if(model.mode==='curve'){
      trace(ctx,cut.lines,shadow,false);ctx.strokeStyle=c.amber;ctx.lineWidth=1.2;ctx.stroke();
    }
    const lift=model.mode==='section'?view.outline.map(([p])=>p):cut.lines[0]||[];
    if(model.mode!=='solid' && lift.length>1) for(let k=0;k<4;k++){
      const p=lift[Math.floor(k*lift.length/4)];path([shadow(p),world(p)],c.axis+'cd',.9,null,[2,4]);
    }
  }
  // Composite both meshes in a shared camera-space depth order.
  const layers=faces.map(face=>{
    const pts=face.points.map(world);
    return {face,pts,depth:pts.reduce((sum,p)=>sum+p[2],0)/pts.length};
  }).sort((p,q)=>p.depth-q.depth);
  for (const {face,pts} of layers){
    const {secondary,level,light,i,j,implicit}=face;
    const hue=secondary?35-18*level:214-48*level;
    const lum=(dark?34:46)+level*13+light*13;
    const fill='hsl('+hue+' 52% '+lum+'%)';
    ctx.globalAlpha=other&&!trim ? .46:(views.length ? .86:1);
    path(pts,fill,.78,fill);
    ctx.globalAlpha=1;
    const ink=secondary?(dark?'#ffe2a94a':'#92480d55'):(dark?'#abfff85b':'#123b6554');
    if(!implicit && pts.length===4) {
      if(i%3===0)path([pts[0],pts[3]],ink,.7);
      if(j%3===0)path([pts[0],pts[1]],ink,.7);
    }
  }
  if(plane && cut.polygon?.length) {
    const polygon=cut.polygon.map(world);
    path([...polygon,polygon[0]],c.amber,1.12,trim?null:'#ff9b3122',[5,4]);
    if(section)region(ctx,section,world,other?c.jade:c.amber,.50);
  }
  if(cut.lines.length) {
    const curve=other?(dark?'#fff2b5':'#8b2800'):c.amber;
    trace(ctx,cut.lines,world,false);
    ctx.setLineDash([]);ctx.strokeStyle=dark?'#101b32df':'#fffffff2';ctx.lineWidth=4.9;ctx.stroke();
    ctx.strokeStyle=curve;ctx.lineWidth=2.55;ctx.stroke();
  }
  const base=[34,height-36];
  for(const [v,t,ink] of [[[1,0,0],'x',c.blue],[[0,1,0],'y',c.jade],[[0,0,1],'z',c.ink]]){
    const [x,y]=project(v),dx=(x-cx)/scale,dy=(y-cy)/scale;
    path([base,[base[0]+dx*20,base[1]+dy*20]],ink,1.6);
    label(t,[base[0]+dx*29,base[1]+dy*29],ink,11);
  }
  const secondary=other?valueText(other):plane?planeEquation(plane):'';
  const stacked=width<460 || valueText(first).length+secondary.length>48;
  const fs=width<400?11:13;
  label(valueText(first),[13,17],c.ink,fs,'left',width*(stacked||!secondary ? .93:.50)-8);
  if(secondary) label(secondary,stacked?[13,35]:[width-13,17],c.amber,fs,stacked?'left':'right',width*(stacked ? .93:.46)-8);
  if (other && plane) label(planeEquation(plane),[width-12,height-(views.length?50:32)],c.amber,11,'right',width-88);
  if (views.length) label(({solid:'立体投影',curve:'交线投影',section:'截面投影'})[model.mode],
    [width-12,height-15],c.ink,11,'right');
  if (section) label('截面积 ≈ '+fmt(section.area),[width-12,height-(views.length?33:15)],c.amber,11,'right',width-88);
  ctx.restore();
  if(views.length)plotViews(pen,model,row?{x:0,y:height,w,h:strip,row}:{x:width,y:0,w:strip,h,row});
  canvas.dataset.clipped=String(!!model.clipped);
  canvas.dataset.faces=String(faces.length);
  canvas.dataset.sections=String(cut.lines.length);
  canvas.dataset.views=views.map(v=>v.plane).join(',');
  canvas.dataset.sectionArea=section?String(section.area):'';
  return cut.lines.length;
}
