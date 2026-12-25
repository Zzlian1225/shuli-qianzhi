import { lineDistance } from './geometry.mjs';

const meta=e=>e.customData?.shuli;
export function isMathElement(e) {
  const data=meta(e);
  return !!data?.source && (data.kind==='function-2d' ||
    e.type==='image' && ['surface','geometry','construction','polar','region','formula'].includes(data.kind));
}

// Excalidraw assigns a new group ID on duplication, while customData is copied.
// Never use only the original source ID to decide which copy to replace.
export function plotMembers(element,elements) {
  if(meta(element)?.kind!=='function-2d')return [element];
  const id=meta(element).source.id;
  const group=element.groupIds?.[0];
  return elements.filter(e=>meta(e)?.kind==='function-2d'&&meta(e).source?.id===id&&
    e.groupIds?.[0]===group);
}
export function singlePlot(selection){
  const first=selection[0];
  if(!first||!isMathElement(first))return null;
  return plotMembers(first,selection).length===selection.length?first:null;
}

function covers(e,point,tolerance){
  const {x,y,width:w,height:h,angle=0}=e;
  const dx=point.x-x-w/2,dy=point.y-y-h/2;
  const u=dx*Math.cos(angle)+dy*Math.sin(angle)+w/2;
  const v=dy*Math.cos(angle)-dx*Math.sin(angle)+h/2;
  if(e.points?.length>1){
    const p=[u,v];
    return e.points.some((q,i)=>i>0 && lineDistance(p,e.points[i-1],q)<tolerance);
  }
  if(u< -tolerance||u>w+tolerance||v< -tolerance||v>h+tolerance)return false;
  if(e.type==='ellipse')return Math.hypot((u-w/2)/(w/2+tolerance),(v-h/2)/(h/2+tolerance))<=1;
  return true;
}
export function mathAt(elements,point,zoom) {
  const tol=5/(zoom||1);
  for(let i=elements.length-1;i>=0;i--){
    const e=elements[i];
    if(e.isDeleted||!covers(e,point,tol))continue;
    if(e.locked)return null;
    return isMathElement(e)?e:null;
  }
  return null;
}
