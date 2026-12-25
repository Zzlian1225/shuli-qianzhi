import { sceneCoordsToViewportCoords } from '@excalidraw/excalidraw';
import { clamp, spatialSource } from './spatial-math.mjs';
import { createSectionModel } from './section-model.mjs';
import { drawSurface } from './spatial-canvas.mjs';

const capture={capture:true};
const consume=e=>{e.preventDefault();e.stopImmediatePropagation();};
const round=n=>Math.round(n*100)/100;
const frame={w:720,h:450,ratio:1,dark:false};

// A temporary overlay allows real-time dragging without adding hundreds of
// images to the board. Only pointerup writes one undoable revision.
export function bindBoardOrbit(host,{target,state,commit,allow,notice}) {
  let drag;
  const paint=(d,ratio)=>drawSurface(d.canvas,d.source,d.mesh,{...frame,ratio});
  function finish(save) {
    const d=drag;
    if(!d)return;
    drag=null;
    cancelAnimationFrame(d.raf);
    d.canvas.remove();
    if(host.hasPointerCapture(d.id))host.releasePointerCapture(d.id);
    if(!save||!d.moved||!allow())return;
    try {
      paint(d,2);
      const result=commit(d.source,d.original,d.canvas.toDataURL('image/png'));
      if(result?.conflict)notice('原图已变化，未覆盖。');
    } catch(e){notice(e.message);}
  }
  host.addEventListener('pointerdown',e=>{
    if(drag){finish(false);return;}
    if(e.button!==0||!e.altKey||e.ctrlKey||e.metaKey)return;
    const image=target(e);
    if(image?.customData?.shuli?.kind!=='surface'||state().activeTool.type!=='selection'||!allow())return;
    consume(e);
    if(image.crop){notice('裁过的图请双击调整视角。');return;}
    const view=state();
    try {
      const source=spatialSource('surface',image.customData.shuli.source);
      const mesh=createSectionModel()(source);
      const {x,y}=sceneCoordsToViewportCoords({sceneX:image.x,sceneY:image.y},view);
      const box=host.parentElement.getBoundingClientRect();
      const canvas=document.createElement('canvas');
      const [sx,sy]=image.scale||[1,1];
      canvas.setAttribute('aria-hidden','true');
      canvas.className='board-orbit';
      Object.assign(canvas.style,{
        left:(x-box.left)+'px',top:(y-box.top)+'px',width:image.width*view.zoom.value+'px',
        height:image.height*view.zoom.value+'px',opacity:image.opacity/100,
        transform:'rotate('+image.angle+'rad) scale('+sx+','+sy+')'
      });
      host.setPointerCapture(e.pointerId);
      drag={canvas,mesh,source,original:image,id:e.pointerId,x:e.clientX,y:e.clientY,
        yaw:source.yaw,pitch:source.pitch,sx,sy,cos:Math.cos(image.angle),sin:Math.sin(image.angle)};
    }catch(error){finish(false);notice(error.message);}
  },capture);
  host.addEventListener('pointermove',e=>{
    const d=drag;
    if(!d||d.id!==e.pointerId)return;
    consume(e);
    const x=e.clientX-d.x,y=e.clientY-d.y;
    if(!d.moved&&Math.hypot(x,y)<3)return;
    d.moved=true;
    d.source.yaw=round(((d.yaw+(x*d.cos+y*d.sin)*d.sx*.45+180)%360+360)%360-180);
    d.source.pitch=round(clamp(d.pitch+(y*d.cos-x*d.sin)*d.sy*.35,-90,90));
    if(!d.raf)d.raf=requestAnimationFrame(()=>{
      d.raf=null;
      if(d!==drag)return;
      paint(d,1);
      if(!d.canvas.isConnected)host.parentElement.append(d.canvas);
    });
  },capture);
  for(const type of ['pointerup','pointercancel','lostpointercapture'])host.addEventListener(type,e=>{
    if(drag?.id!==e.pointerId)return;
    consume(e);finish(type==='pointerup');
  },capture);
  window.addEventListener('blur',()=>finish(false));
  window.addEventListener('keydown',e=>{
    if(drag&&e.key==='Escape'){consume(e);finish(false);}
  },capture);
}
