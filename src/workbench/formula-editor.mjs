import { formulaSizes, formulaSource, maxFormulaLength, texBody } from './formula-assets.mjs';

let engine;
function loadTypesetter() {
  if (engine) return engine;
  // The workbench is an isolated page. Don't scan the canvas, enable automatic
  // extension loading or request CDN fonts. SVG glyphs are embedded paths.
  window.MathJax = {
    startup:{ typeset:false },
    options:{ enableMenu:false, enableAssistiveMml:false },
    tex:{ packages:['base','ams'], maxBuffer:4096, maxMacros:500 },
    svg:{ fontCache:'none' },
  };
  engine = new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='/vendor/mathjax/tex-svg.js';
    const fail=()=>{
      script.remove();
      engine=null;
      reject(new Error('本地排版引擎未能加载，请重试。'));
    };
    script.onload=()=>{
      const mj=window.MathJax;
      if (!mj.startup?.promise) return fail();
      mj.startup.promise.then(()=>resolve(mj),fail);
    };
    script.onerror=fail;
    document.head.append(script);
  });
  return engine;
}

async function renderFormula(mj, latex, size) {
  mj.texReset();
  const result = mj.tex2svg(texBody(latex), { display:true });
  const svg = result.querySelector('svg');
  const error = result.querySelector('[data-mjx-error], [data-mml-node="merror"]');
  if (error || !svg) {
    const command = error?.getAttribute('data-mjx-error')?.match(/Undefined control sequence (\\\w+)/)?.[1];
    throw new Error(command ? '未识别的命令 '+command : '公式不完整，请检查命令和括号。');
  }
  // No raw markup from a formula reaches the DOM. Only paint a self-contained
  // math SVG into a bounded transparent canvas and present its PNG.
  if (svg.querySelector('script,style,image,a,foreignObject,use,[href]')) throw new Error('不支持外部资源。');
  if (!svg.querySelector('path,text,rect,line,polygon')) throw new Error('公式为空。');
  const box = (svg.getAttribute('viewBox') || '').split(/\s+/).map(Number);
  const {source,viewBox} = formulaSource(latex,size,box);
  const canvas=document.createElement('canvas');
  canvas.width=source.width*4;
  canvas.height=source.height*4;
  svg.removeAttribute('style');
  svg.setAttribute('viewBox',viewBox);
  svg.setAttribute('color','#192735');
  svg.setAttribute('width',canvas.width);
  svg.setAttribute('height',canvas.height);
  const image = new Image();
  image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg));
  try { await image.decode(); }
  catch { throw new Error('无法绘制该公式。'); }
  canvas.getContext('2d').drawImage(image,0,0);
  return {source,dataURL:canvas.toDataURL('image/png')};
}

const samples=[
  ['分式','a⁄b','\\frac{a}{b}','a'],
  ['根式','√x','\\sqrt{x}','x'],
  ['极限','lim','\\lim_{x\\to 0} f(x)','f(x)'],
  ['求和','∑','\\sum_{k=1}^{n} a_k','a_k'],
  ['定积分','∫','\\int_{a}^{b} f(x)\\,dx','f(x)'],
  ['二重积分','∬','\\iint_D f(x,y)\\,dx\\,dy','f(x,y)'],
  ['矩阵','矩阵','\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}','a'],
  ['分段函数','分段','\\begin{cases} x^2,& x\\ge 0 \\\\ -x,& x<0 \\end{cases}','x^2'],
];

export function createFormulaEditor({commit}) {
  const panel=document.createElement('aside');
  panel.id='workbenchFormula';
  panel.hidden=true;
  panel.className='workbench-panel';
  panel.setAttribute('aria-labelledby','formulaHeading');
  panel.innerHTML='<header><h1 id="formulaHeading">LaTeX 公式</h1><button type="button" data-close-panel aria-label="关闭公式编辑器">×</button></header>'+
    '<form id="formulaForm"><div id="formulaTemplates" role="group" aria-label="公式模板"></div>'+
    '<textarea id="formulaInput" aria-label="LaTeX 源码" aria-describedby="formulaError" rows="4" autocapitalize="off" autocomplete="off" spellcheck="false"></textarea>'+
    '<div id="formulaPreview" role="status" aria-label="公式预览"></div>'+
    '<p id="formulaError" class="workbench-error" role="alert" hidden></p>'+
    '<footer><label>字号<select id="formulaSize"></select></label>'+
    '<button type="button" id="formulaNew" hidden>新建公式</button>'+
    '<button type="submit" class="workbench-primary" id="formulaInsert" title="Ctrl + Enter" aria-keyshortcuts="Control+Enter Meta+Enter" disabled>插入公式</button></footer></form>';
  document.querySelector('.workbench-stage').append(panel);
  const el=id=>panel.querySelector('#formula'+id);
  const form=el('Form'), input=el('Input'), size=el('Size'), preview=el('Preview');
  const submit=el('Insert'), reset=el('New'), error=el('Error');
  input.maxLength=maxFormulaLength;
  for(const value of formulaSizes) size.add(new Option(value,value));

  let target, rendered, timer, revision=0;
  function report(message='') {
    error.hidden=!message;
    error.textContent=message;
  }
  function schedule(delay=120, insertWhenReady=false) {
    const id=++revision;
    clearTimeout(timer);
    rendered=null;
    submit.disabled=true;
    report();
    input.removeAttribute('aria-invalid');
    preview.removeAttribute('aria-busy');
    if (!input.value.trim()) {
      preview.textContent='输入公式或选择模板';
      return;
    }
    if (!preview.childElementCount) preview.textContent='正在排版…';
    preview.setAttribute('aria-busy','true');
    timer=setTimeout(async()=>{
      try {
        const latex=input.value;
        texBody(latex);
        const mj=await loadTypesetter();
        if (id!==revision) return;
        const next=await renderFormula(mj,latex,Number(size.value));
        if (id!==revision) return;
        rendered=next;
        const image=new Image();
        image.src=next.dataURL;
        image.alt=next.source.latex;
        image.width=next.source.width;
        preview.replaceChildren(image);
        submit.disabled=false;
        if (insertWhenReady) form.requestSubmit();
      } catch (reason) {
        if (id!==revision) return;
        preview.replaceChildren();
        report(reason.message || '无法排版该公式。');
        input.setAttribute('aria-invalid','true');
      } finally {
        if (id===revision) preview.removeAttribute('aria-busy');
      }
    },delay);
  }
  for (const [title,label,template,part] of samples) {
    const button=document.createElement('button');
    button.type='button';
    button.textContent=label;
    button.setAttribute('aria-label',title);
    button.title=title;
    button.onclick=()=>{
      const start=input.selectionStart;
      if (input.value.length-input.selectionEnd+start+template.length>maxFormulaLength) return report('公式最多 2048 个字符。');
      input.setRangeText(template);
      const bodyStart=template.startsWith('\\begin') ? template.indexOf('}')+1 : template.indexOf('{');
      const position=start+template.indexOf(part,bodyStart);
      input.focus();
      input.setSelectionRange(position,position+part.length);
      schedule(0);
    };
    el('Templates').append(button);
  }
  function close() {
    ++revision;
    clearTimeout(timer);
    target=rendered=null;
    preview.removeAttribute('aria-busy');
    preview.replaceChildren();
    input.value='';
    report();
  }
  function open(element) {
    close();
    const source=element?.customData?.shuli?.source;
    if (source?.schemaVersion===1 && typeof source.latex==='string' && source.latex.length<=maxFormulaLength) {
      target={id:element.id,version:element.version,fileId:element.fileId};
      input.value=source.latex;
    } else if (!element) {
      input.value='\\int_0^1 x^2\\,dx = \\frac{1}{3}';
    }
    size.value=target && formulaSizes.includes(source.size)?source.size:28;
    reset.hidden=!target;
    submit.textContent=target?'更新公式':'插入公式';
    input.focus();
    if (!target) input.select();
    schedule(0);
    if (element && !target) report('无法读取原公式，可新建公式。');
  }
  reset.onclick=()=>open(null);
  input.oninput=()=>schedule();
  size.onchange=()=>schedule(0);
  form.onkeydown=event=>{
    if (event.key==='Enter' && (event.ctrlKey||event.metaKey) && !event.isComposing) {
      event.preventDefault();
      if (submit.disabled) schedule(0,true);
      else if (!submit.disabled) form.requestSubmit();
    }
  };
  form.onsubmit=event=>{
    event.preventDefault();
    if (!rendered || submit.disabled) return;
    try {
      const result=commit(rendered.source,target,rendered.dataURL);
      if (result?.conflict) {
        report('原公式已变更。当前公式可另存为新对象。');
        submit.textContent='另存为新公式';
        target=null;
      }
    } catch(reason) {
      report(reason.message || '插入失败，请重试。');
    }
  };
  return {open,close};
}
