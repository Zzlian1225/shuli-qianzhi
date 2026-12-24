// Construction records reference earlier objects by ID. Re-evaluation in
// insertion order makes shared and dependent points follow their parents.
export const blankConstruction = {items:[],center:[0,0],radius:5,grid:true,snap:false,labels:true};
export const tools = {
  move:['移动',0,'拖动点或图形，拖动空白处平移'],
  point:['点',0,'点击画布放置点'],
  segment:['线段',2,'依次点击两个端点'],
  line:['直线',2,'选取直线上的两点'],
  ray:['射线',2,'选取起点和方向点'],
  vector:['向量',2,'选取起点和终点'],
  circle:['圆',2,'先点圆心，再点圆周上的一点'],
  ellipse:['椭圆',2,'选取外接矩形的两个对角点'],
  rectangle:['矩形',2,'选取两个对角点'],
  polygon:['多边形',0,'依次选取顶点，点击起点或按回车闭合'],
  regular:['正多边形',2,'先点中心，再点一个顶点'],
  circumcircle:['三点圆',3,'选取圆周上的三个点'],
  midpoint:['中点',2,'选取两点，构造它们的中点'],
  parallel:['平行线',3,'先选两点确定方向，再选经过的点'],
  perpendicular:['垂线',3,'先选两点确定方向，再选经过的点'],
  intersection:['交点',2,'依次点击两条线或圆，自动构造交点']
};
const pointTypes=new Set(['point','midpoint','intersection']);
const lineTypes=new Set(['line','segment','ray','vector','parallel','perpendicular']);
export const isPoint=type=>pointTypes.has(type);
export const intersectable=type=>lineTypes.has(type)||type==='circle'||type==='circumcircle';
const plus=(a,b,t=1)=>[a[0]+b[0]*t,a[1]+b[1]*t];
const diff=(a,b)=>plus(a,b,-1);
const normal=([x,y])=>[-y,x];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1];
const cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
const norm=a=>Math.hypot(...a);
const inside=(line,t)=>t>=line.min-1e-9 && t<=line.max+1e-9;
export const pointName=n=>String.fromCharCode(65+n%26)+(n>=26?Math.floor(n/26):'');
const pair=a=>Array.isArray(a)&&a.length===2&&a.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e6);
export function constructionSource(s){
  if(!pair(s.center)||!Number.isFinite(s.radius)||s.radius<.001||s.radius>2e6)throw new RangeError('请调整画布范围。');
  if(!Array.isArray(s.items)||s.items.length>400)throw new RangeError('单幅图最多支持 400 个对象。');
  const seen=new Map();
  const items=s.items.map(item=>{
    const {type,id,refs}=item;
    if(typeof type!=='string'||!Object.hasOwn(tools,type)||type==='move'||!Number.isSafeInteger(id)||id<1||id>1e7||seen.has(id))throw new TypeError('无法读取几何对象。');
    if(!Array.isArray(refs)||(type==='polygon'?refs.length<3||refs.length>80:refs.length!==tools[type][1])||
      new Set(refs).size!==refs.length||!refs.every(i=>type==='intersection'?intersectable(seen.get(i)):isPoint(seen.get(i))))throw new TypeError('请检查构造依赖和顶点数量。');
    seen.set(id,type);
    const res={id,type,refs:[...refs]};
    if(type==='point'){
      if(!pair(item.xy))throw new RangeError('请填写有效坐标。');
      res.xy=[...item.xy];
    }
    if(type==='regular'){
      if(!Number.isInteger(item.n)||item.n<3||item.n>24)throw new RangeError('正多边形支持 3 至 24 条边。');
      res.n=item.n;
    }
    if(type==='intersection')res.branch=item.branch===1?1:0;
    return res;
  });
  return {kind:'construction',schemaVersion:1,center:[...s.center],radius:s.radius,grid:s.grid===true,snap:s.snap===true,labels:s.labels===true,items};
}

export function intersections(a,b) {
  if(!a || !b)return [];
  if(a.kind==='circle'&&b.kind==='line')return intersections(b,a);
  if(a.kind==='line'&&b.kind==='line'){
    const det=cross(a.d,b.d),delta=diff(b.p,a.p);
    if(Math.abs(det)<=1e-10*norm(a.d)*norm(b.d))return [];
    const t=cross(delta,b.d)/det, u=cross(delta,a.d)/det;
    return inside(a,t)&&inside(b,u)?[plus(a.p,a.d,t)]:[];
  }
  if(a.kind==='line'&&b.kind==='circle'){
    const t=dot(diff(b.p,a.p),a.d)/dot(a.d,a.d), foot=plus(a.p,a.d,t);
    const d=norm(diff(foot,b.p));
    if(d>b.r+1e-10*b.r)return [];
    const k=Math.sqrt(Math.max(0,b.r*b.r-d*d))/norm(a.d);
    return (k?[t-k,t+k]:[t]).filter(x=>inside(a,x)).map(x=>plus(a.p,a.d,x));
  }
  if(a.kind!=='circle'||b.kind!=='circle')return [];
  const d=diff(b.p,a.p),l=norm(d);
  if(l<1e-12||l>a.r+b.r||l<Math.abs(a.r-b.r))return [];
  const along=(a.r*a.r-b.r*b.r+l*l)/(2*l),base=plus(a.p,d,along/l);
  const k=Math.sqrt(Math.max(0,a.r*a.r-along*along))/l;
  return k?[plus(base,normal(d),k),plus(base,normal(d),-k)]:[base];
}
function construct(item,parents){
  const {type,n}=item;
  if(type==='point')return {p:item.xy,kind:'point'};
  if(parents.some(p=>!p))return null;
  if(type==='intersection'){
    const p=intersections(...parents)[item.branch||0];
    return p?{kind:'point',p}:null;
  }
  const pts=parents.map(x=>x.p), [a,b,c]=pts,d=diff(b,a),l=norm(d);
  if(type==='midpoint')return {kind:'point',p:plus(a,d,.5)};
  if(l<1e-10)return null;
  if(lineTypes.has(type)){
    const through=type==='parallel'||type==='perpendicular';
    return {kind:'line',p:through?c:a,d:type==='perpendicular'?normal(d):d,
      min:type==='line'||through?-Infinity:0,max:['segment','vector'].includes(type)?1:Infinity};
  }
  if(type==='circle')return {kind:'circle',p:a,r:l};
  if(type==='circumcircle'){
    const e=diff(c,a),det=2*cross(d,e);
    if(Math.abs(det)<=1e-10*l*norm(e))return null;
    const p=plus(a,diff(normal(d).map(x=>x*dot(e,e)/det),normal(e).map(x=>x*l*l/det)));
    return {kind:'circle',p,r:norm(diff(p,a))};
  }
  if(type==='ellipse'||type==='rectangle'){
    if(!d[0]||!d[1])return null;
    if(type==='ellipse')return {kind:'ellipse',p:plus(a,d,.5),rx:Math.abs(d[0])/2,ry:Math.abs(d[1])/2};
  }
  let vertices=pts;
  if(type==='rectangle')vertices=[a,[b[0],a[1]],b,[a[0],b[1]]];
  if(type==='regular')vertices=Array.from({length:n},(_,i)=>{
    const t=i*2*Math.PI/n;
    return plus(plus(a,d,Math.cos(t)),normal(d),Math.sin(t));
  });
  const area=Math.abs(vertices.reduce((s,p,i)=>s+cross(diff(p,a),diff(vertices[(i+1)%vertices.length],a)),0))/2;
  const perimeter=vertices.reduce((s,p,i)=>s+norm(diff(p,vertices[(i+1)%vertices.length])),0);
  return area>1e-12?{kind:'polygon',vertices,area,perimeter}:null;
}

export function resolveConstruction(items){
  const resolved=new Map();
  let serial=0;
  for(const item of items){
    const parents=item.refs.map(i=>resolved.get(i));
    const shape=construct(item,parents.map(x=>x.shape));
    const name=isPoint(item.type)?pointName(serial++):tools[item.type][0]+' '+parents.map(p=>p.name).join('');
    resolved.set(item.id,{...item,shape,name});
  }
  return [...resolved.values()];
}

export function withoutObject(items,id) {
  const removed=new Set([id]);
  return items.filter(item=>{
    if(item.refs.some(parent=>removed.has(parent)))removed.add(item.id);
    return !removed.has(item.id);
  });
}

export function clipLine({p,d,min,max},view,w,h) {
  const lo=view.toWorld([0,h]),hi=view.toWorld([w,0]);
  for(let i=0;i<2;i++){
    if(Math.abs(d[i])<1e-14){if(p[i]<lo[i]||p[i]>hi[i])return null;continue;}
    const a=(lo[i]-p[i])/d[i],b=(hi[i]-p[i])/d[i];
    min=Math.max(min,Math.min(a,b));max=Math.min(max,Math.max(a,b));
  }
  return min<=max?[plus(p,d,min),plus(p,d,max)].map(view.toScreen):null;
}
export function lineDistance(p,a,b) {
  const d=diff(b,a);
  const t=Math.max(0,Math.min(1,dot(diff(p,a),d)/(dot(d,d)||1)));
  return norm(diff(p,plus(a,d,t)));
}
