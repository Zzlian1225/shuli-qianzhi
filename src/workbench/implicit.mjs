import { compileImplicitExpression } from '../magic-notebook/tools/function-sampler.mjs';
import { normalizeFunctionInput } from './math-assets.mjs';

export function isImplicit(raw) {
  const text = String(raw).trim();
  if (/^(?:z|f\s*\(\s*x\s*,\s*y\s*\))\s*=/i.test(text) && !/z/i.test(text.slice(text.indexOf('=')+1))) return false;
  return text.includes('=') || /z/i.test(text);
}

export function implicitFormula(raw) {
  const input=String(raw).trim().replace(/^F\s*\(\s*x\s*,\s*y\s*,\s*z\s*\)\s*=\s*/i,'');
  const [lhs,rhs='0',extra] = input.split('=');
  if (extra !== undefined || !lhs.trim() || !rhs.trim() || raw.length > 240) throw new SyntaxError('请填写一个完整方程，例如 x²+y²+z²=1。');
  const side = value => compileImplicitExpression(normalizeFunctionInput(value)
    .replace(/(\d|\)|[xyz])(?=[xyz])/gi,'$1*').replace(/([yz])(?=\()/gi,'$1*'));
  try {
    const a=side(lhs), b=side(rhs);
    return (x,y,z)=>a(x,y,z)-b(x,y,z);
  } catch {
    throw new SyntaxError('请检查 x、y、z 与方程两边的运算符。');
  }
}

// Return a zero crossing only when the edge is finite and its interior
// approaches zero. This rejects sign changes across most simple poles.
function crossing(a,b,sample) {
  if ((a<0)===(b<0) || !Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (a===0) return 0;
  if (b===0) return 1;
  let u=0,v=1;
  const tolerance=Math.max(Math.abs(a),Math.abs(b))*.08;
  for(let step=0;step<6;step++){
    const t=u+(v-u)*a/(a-b);
    const value=sample(t);
    if(!Number.isFinite(value))return null;
    if(Math.abs(value)<=tolerance)return t;
    if ((value<0)===(a<0)) {u=t;a=value;} else {v=t;b=value;}
  }
  return null;
}

// Surface nets. A sign-changing voxel has one vertex, the mean of its edge
// crossings. Neighbouring vertices form a quad around each crossing edge.
export function sampleImplicit(expression,r,n=34) {
  if (!Number.isFinite(r) || r<.001 || r>1e5 || !Number.isInteger(n) || n<8 || n>48) throw new RangeError('空间采样范围无效。');
  const field=implicitFormula(expression);
  const stride=n+1, slab=stride**2, length=stride**3;
  const values=new Float64Array(length);
  const positions=new Int32Array(length).fill(-1);
  const steps=[1,stride,slab], h=2/n;
  const at=i=>(i*h-1)*r;
  let holes=0;
  for(let k=0;k<=n;k++)for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){
    const v=field(at(i),at(j),at(k));
    values[k*slab+j*stride+i]=v;
    if(!Number.isFinite(v))holes++;
  }
  const corners=[0,1,stride,stride+1,slab,slab+1,slab+stride,slab+stride+1];
  const vertices=[],faces=[];
  let lo=Infinity,hi=-Infinity;
  for(let k=0;k<n;k++)for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const p=k*slab+j*stride+i;
    let mask=0,bad=false;
    for(let b=0;b<8;b++){
      const v=values[p+corners[b]];
      if(!Number.isFinite(v)){bad=true;break;}
      if(v<0)mask|=1<<b;
    }
    if(bad || mask===0 || mask===255)continue;
    const sum=[0,0,0], origin=[i,j,k];
    let count=0;
    for(let axis=0;axis<3;axis++){
      for(let b=0;b<8;b++){
        if(b&(1<<axis))continue;
        const a=p+corners[b], other=a+steps[axis];
        if ((values[a]<0)===(values[other]<0))continue;
        const q=[i+(b&1),j+((b>>1)&1),k+((b>>2)&1)];
        const t=crossing(values[a],values[other],fraction=>{
          const pt=q.slice();pt[axis]+=fraction;
          return field(at(pt[0]),at(pt[1]),at(pt[2]));
        });
        if(t===null){bad=true;break;}
        q[axis]+=t;
        for(let d=0;d<3;d++)sum[d]+=q[d]*h-1;
        count++;
      }
      if(bad)break;
    }
    if(bad || !count){holes++;continue;}
    const v=sum.map(value=>value/count);
    positions[p]=vertices.length;vertices.push(v);
    lo=Math.min(lo,v[2]*r); hi=Math.max(hi,v[2]*r);
    for(let axis=0;axis<3;axis++){
      const u=(axis+1)%3, w=(axis+2)%3;
      if(!origin[u] || !origin[w] || (values[p]<0)===(values[p+steps[axis]]<0))continue;
      const ids=[positions[p],positions[p-steps[u]],positions[p-steps[u]-steps[w]],positions[p-steps[w]]];
      if(ids.includes(-1))continue;
      const a=vertices[ids[1]].map((x,d)=>x-v[d]),b=vertices[ids[3]].map((x,d)=>x-v[d]);
      const normal=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
      const norm=Math.hypot(...normal);
      if(!norm)continue;
      const light=(values[p]<0?1:-1)*(-.42*normal[0]+.35*normal[1]+.83*normal[2])/norm;
      faces.push({ids,level:(1+v[2])/2,light,i:origin[u],j:origin[w]});
      if(faces.length>24000)throw new RangeError('曲面过于密集，请缩小采样范围。');
    }
  }
  if(!faces.length)throw new RangeError('当前范围没有检测到过零曲面。请检查方程或改变范围。');
  return {implicit:true,field,vertices,faces,lo,hi,holes,r};
}

// Marching squares in the actual cutting plane, independent of the viewing angle.
export function implicitSection(mesh,x) {
  const {field,r}=mesh;
  const n=80, lines=[], value=(u,v)=>field(x,u*r,v*r);
  const grid=Array.from({length:n+1},(_,i)=>Array.from({length:n+1},(_,j)=>value(2*i/n-1,2*j/n-1)));
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    const corners=[[i,j],[i+1,j],[i+1,j+1],[i,j+1]];
    const values=corners.map(([a,b])=>grid[a][b]);
    if(!values.every(Number.isFinite) || values.every(v=>(v<0)===(values[0]<0)))continue;
    const pts=[];
    for(let d=0;d<4;d++){
      const e=(d+1)%4;
      const point=t=>corners[d].map((a,l)=>2*(a+t*(corners[e][l]-a))/n-1);
      const t=crossing(values[d],values[e],f=>value(...point(f)));
      if(t!==null)pts.push([x/r,...point(t)]);
    }
    if(pts.length===4 && (value((2*i+1)/n-1,(2*j+1)/n-1)<0)!==(values[0]<0))pts.push(pts.shift());
    if(pts.length===2 || pts.length===4)lines.push(pts.slice(0,2));
    if(pts.length===4)lines.push(pts.slice(2));
  }
  return lines;
}
