import { implicitSection } from './implicit.mjs';
import { samplePolar } from './polar.mjs';
import { clamp, distance, fmt, sectionLines, triangle, planeView } from './spatial-math.mjs';

const light = { paper:'#f8fbfc', grid:'#dae6ea', ink:'#203e4b', axis:'#8ca7b2', blue:'#2d6ba5', jade:'#0a786b', amber:'#b75012', sky:'#5571ad' };
const night = { paper:'#101e30', grid:'#20374d', ink:'#deedfd', axis:'#6d91ac', blue:'#8ab9ff', jade:'#66ddc6', amber:'#ffac71', sky:'#acbaff' };
const tau=2*Math.PI;

export function pen(canvas,w,h,ratio,dark) {
  const width=Math.round(w*ratio), height=Math.round(h*ratio);
  if (canvas.width!==width || canvas.height!==height) { canvas.width=width; canvas.height=height; }
  const ctx=canvas.getContext('2d');
  const colors=dark?night:light;
  ctx.setTransform(width/w,0,0,height/h,0,0);
  ctx.fillStyle=colors.paper; ctx.fillRect(0,0,w,h);
  ctx.lineJoin='round'; ctx.lineCap='round';
  const path=(points, stroke, size=1, fill=null, dash=[])=>{
    ctx.beginPath();ctx.moveTo(...points[0]);
    for(let i=1;i<points.length;i++)ctx.lineTo(...points[i]);
    if(fill){ctx.closePath();ctx.fillStyle=fill;ctx.fill();}
    if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=size;ctx.setLineDash(dash);ctx.stroke();}
  };
  const dot=([x,y],r,stroke,fill,size=1.5)=>{
    ctx.setLineDash([]);ctx.beginPath();ctx.arc(x,y,r,0,tau);
    if(fill){ctx.fillStyle=fill;ctx.fill();}
    ctx.strokeStyle=stroke;ctx.lineWidth=size;ctx.stroke();
  };
  const label=(value,[x,y],color=colors.ink,size=12,align='center',max=w-20)=>{
    ctx.font='550 '+size+'px system-ui, sans-serif';ctx.textAlign=align;ctx.textBaseline='middle';
    ctx.strokeStyle=colors.paper;ctx.lineWidth=3;ctx.setLineDash([]);
    ctx.strokeText(value,x,y,max);ctx.fillStyle=color;ctx.fillText(value,x,y,max);
  };
  return {ctx,colors,path,dot,label};
}

export function drawSurface(canvas,source,mesh,frame) {
  const {w,h,ratio,dark}=frame;
  const {colors:c,path,label,dot}=pen(canvas,w,h,ratio,dark);
  const {yaw,pitch,zoom,slice,radius,showSlice}=source;
  const a=yaw*tau/360,b=pitch*tau/360,ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b);
  const span=Math.abs(ca)+Math.abs(sa);
  const top=mesh.implicit?1:.8, floor=-top;
  const scale=zoom*Math.min((w-60)/(2*span),(h-54)/(2*(span*Math.abs(sb)+top*cb)));
  const project=([x,y,z])=>{
    const u=ca*x-sa*y, v=sa*x+ca*y;
    return [w*.5+scale*u,h*.50+scale*(sb*v-cb*z),cb*v+sb*z];
  };

  const edge=(p,q,col=c.grid,size=1,dash=[])=>path([project(p),project(q)],col,size,null,dash);
  const box=z=>[[-1,-1,z],[1,-1,z],[1,1,z],[-1,1,z]].map(project);
  path(box(floor),c.axis,.8,dark?'#142c41':'#e9f2f6');
  for(let i=-4;i<=4;i++){
    edge([i/4,-1,floor],[i/4,1,floor],i?c.grid:c.axis);
    edge([-1,i/4,floor],[1,i/4,floor],i?c.grid:c.axis);
  }
  const zx=sa>0?-1:1, zy=ca>0?-1:1;
  edge([zx,zy,floor],[zx,zy,top],c.axis,1.1,[4,3]);
  edge([zx,zy,top],[-zx,zy,top],c.grid,.9,[4,3]);
  edge([zx,zy,top],[zx,-zy,top],c.grid,.9,[4,3]);

  // Sort in camera space. During a drag only the projection changes.
  const screen=mesh.vertices.map(project);
  const layers=mesh.faces.map(face=>{
    const quad=face.ids.map(i=>screen[i]);
    return { face, quad, depth:quad.reduce((s,p)=>s+p[2],0)/4 };
  }).sort((p,q)=>p.depth-q.depth);
  for(const {face,quad} of layers){
    const {level,light:lit,i,j}=face;
    const hue=211-45*level;
    const lum=(dark?35:46)+level*13+lit*12;
    const fill='hsl('+hue+' 51% '+lum+'%)';
    path(quad,fill,.82,fill);
    if(mesh.implicit)continue;
    const ink=dark?'#a2efef6b':'#124c7b55';
    if(i%3===0)path([quad[0],quad[3]],ink,.75);
    if(j%3===0)path([quad[0],quad[1]],ink,.75);
  }
  let cut=[];
  if(showSlice){
    const u=slice/radius;
    const plane=[[u,-1,floor],[u,1,floor],[u,1,top],[u,-1,top]].map(project);
    path(plane,c.amber,1.1,'#ff9b3124',[5,4]);
    cut=mesh.implicit?implicitSection(mesh,slice):sectionLines(mesh,slice);
    // Draw all halos first so adjacent contour segments meet seamlessly.
    const strokes=cut.map(line=>line.map(project));
    for(const pts of strokes)path(pts,c.paper,4.4);
    for(const pts of strokes){
      path(pts,c.amber,2.35);
      if(!mesh.implicit){dot(pts[0],3.2,c.paper,c.amber);dot(pts.at(-1),3.2,c.paper,c.amber);}
    }
  }
  // A small orientation triad remains legible at any magnification.
  const base=[34,h-35];
  for(const [v,t,ink] of [[[1,0,0],'x',c.blue],[[0,1,0],'y',c.jade],[[0,0,1],'z',c.ink]]){
    const [x,y]=project(v),dx=(x-w/2)/scale,dy=(y-h/2)/scale;
    path([base,[base[0]+dx*20,base[1]+dy*20]],ink,1.6);
    label(t,[base[0]+dx*29,base[1]+dy*29],ink,11);
  }
  const caption=source.expression.replace(/^(?:z|f\s*\(\s*x\s*,\s*y\s*\))\s*=\s*/i,'');
  label(mesh.implicit?source.expression+(source.expression.includes('=')?'':' = 0'):'z = '+caption,[15,19],c.ink,13,'left',w*.64);
  if(showSlice)label('x = '+fmt(slice),[w-15,19],c.amber,13,'right',w*.28);
  if(zoom<=1.08){
    const [x,y]=project([zx,zy,top]);
    label('z',[clamp(x-9,14,w-14),Math.max(38,y+4)],c.ink,12);
  }
  canvas.dataset.faces=String(layers.length);
  canvas.dataset.sections=String(cut.length);
  return cut.length;
}

export function drawTriangle(canvas,source,selected,frame) {
  const {w,h,ratio,dark}=frame;
  const {colors:c,path,dot,label}=pen(canvas,w,h,ratio,dark);
  const view=planeView(source,w,h), map=view.toScreen;
  const {points,medians,heights,circle}=source;
  const model=triangle(points);
  drawGrid(view,w,h,c,path,label);
  const vertices=points.map(map), coords=[];
  if(!model.error && circle && model.radius*view.scale<1e6)dot(map(model.centers.O),model.radius*view.scale,c.sky,null,1.5);
  path(vertices,c.blue,2.15,dark?'#65bbff20':'#5fafe01f');
  if(!model.error){
    const g=map(model.centers.G),hh=map(model.centers.H);
    model.edges.forEach(({mid,foot,extension},i)=>{
      if(medians){
        path([vertices[i],map(mid)],c.jade,1.4,null,[5,4]);dot(map(mid),2.5,c.jade,c.paper);
      }
      if(heights){
        const p=map(foot);
        if(extension)path([map(extension),p],c.axis,1.15,null,[3,3]);
        path([vertices[i],p],c.amber,1.4,null,[6,3]);
        if(distance(hh,p)+distance(hh,vertices[i])>distance(p,vertices[i])+.05)
          path([p,hh],c.amber,1.1,null,[2,4]);
        const toward=q=>q.map((n,k)=>(n-p[k])/distance(p,q)*7);
        const end=vertices[(i+1)%3];
        if(distance(p,end)>9 && distance(p,vertices[i])>9){
          const u=toward(end),v=toward(vertices[i]);
          path([[p[0]+u[0],p[1]+u[1]],[p[0]+u[0]+v[0],p[1]+u[1]+v[1]],[p[0]+v[0],p[1]+v[1]]],c.amber,1);
        }
      }
    });
    if(medians)coords.push(['G',g,c.jade]);
    if(heights)coords.push(['H',hh,c.amber]);
    if(circle)coords.push(['O',map(model.centers.O),c.sky]);
  }
  const labels=[];
  function mark(name,p,ink,r,active=false){
    if(active)dot(p,13,ink,ink+'24',1);
    dot(p,r,c.paper,ink,2);
    const choices=[[12,-15],[-14,-15],[15,15],[-14,16],[0,-25],[26,0],[-25,0]];
    const pos=choices.map(([dx,dy])=>[p[0]+dx,p[1]+dy]).find(q=>q[0]>8&&q[1]>9&&q[0]<w-8&&q[1]<h-9&&
      [...labels,...vertices].every(n=>distance(n,q)>15)) || [p[0]+10,p[1]-12];
    labels.push(pos);label(name,pos,ink,14);
  }
  for(const [key,p,ink] of coords)mark(key,p,ink,4.7);
  const order=[0,1,2].sort((a,b)=>(a===selected)-(b===selected));
  for(const i of order)mark('ABC'[i],vertices[i],c.blue,6.5,i===selected);
  return { ...model, view, vertices };
}

export function drawGrid(view,w,h,c,path,label) {
  const map=view.toScreen;
  const step=10**Math.floor(Math.log10(54/view.scale));
  const tick=[1,2,5,10].find(x=>x*step*view.scale>=34)*step;
  const [ox,oy]=map([0,0]);
  const [x0,y0]=view.toWorld([0,h]), [x1,y1]=view.toWorld([w,0]);
  for(let i=Math.ceil(x0/tick);i<=Math.floor(x1/tick);i++){
    const x=map([i*tick,0])[0];
    path([[x,0],[x,h]],i?c.grid:c.axis,i ? .8 : 1.2);
    if(i && x>18 && x<w-18)label(fmt(i*tick),[x,clamp(oy+13,14,h-14)],c.axis,10);
  }
  for(let j=Math.ceil(y0/tick);j<=Math.floor(y1/tick);j++){
    const y=map([0,j*tick])[1];
    path([[0,y],[w,y]],j?c.grid:c.axis,j ? .8 : 1.2);
    if(j && y>10 && y<h-10)label(fmt(j*tick),[clamp(ox-14,16,w-16),y],c.axis,10);
  }
}

export function drawPolar(canvas,source,frame) {
  const {w,h,ratio,dark}=frame;
  const {colors:c,path,label,dot}=pen(canvas,w,h,ratio,dark);
  const {radius,grid}=source;
  const {paths,max,clipped}=samplePolar(source);
  const {toScreen:map,scale}=planeView({center:[0,0],radius},w,h);
  const origin=map([0,0]), R=scale*radius;
  if(grid){
    for(let i=1;i<=4;i++)dot(origin,i*R/4,c.grid,null,1);
    for(let i=0;i<12;i++){
      const angle=i*tau/12;
      const end=map([radius*Math.cos(angle),radius*Math.sin(angle)]);
      path([origin,end],i%3?c.grid:c.axis,1);
      if(i%3===0 || w>420 && i%2===0){
        const off=R+12;
        label((30*i)+'°',[w/2+off*Math.cos(angle),clamp(h/2-off*Math.sin(angle),9,h-9)],c.axis,10);
      }
    }
  }
  for(const points of paths)path(points.map(map),c.jade,2.35);
  dot(origin,3,c.paper,c.ink);
  label(source.expression,[12,17],c.ink,12,'left',w*.43);
  label('±'+fmt(radius),[w-12,h-14],c.axis,11,'right');
  canvas.dataset.segments=String(paths.length);
  return {max,clipped};
}
