import { readTextSelection } from './text-selection.mjs';

// This controller owns only selection and shared discussion UI. Private records,
// pagination and document identity remain with their existing reader modules.
export function mountReaderAnnotations({ content, material, client, getRuntime, openPrivate, beforeChange, getPrivateAnchor }) {
  const get = id => document.getElementById(id), panel = get('readerNotesPanel');
  const listeners = [], bubbles = new Set();
  let disposed = false, selected = null, context = null, ticket = 0, summaryTicket = 0, nextCursor = null, loading = false, publishing = false;
  let shareable = material.status !== 'pending' && material.status !== 'hidden' && material.status !== 'rejected';
  const publicOpen = () => !panel.hidden && !get('readerPublicPane').hidden;
  const listen = (node, type, fn, options) => { node?.addEventListener(type, fn, options); listeners.push(() => node?.removeEventListener(type, fn, options)); };
  const status = text => { get('readerDiscussionsStatus').textContent = text; };
  const same = (a,b) => !!a && !!b && a.materialId === b.materialId && a.revision === b.revision && a.blockId === b.blockId && a.fingerprint === b.fingerprint;
  const setQuote = anchor => { const node = get('readerNotesQuote'); node.textContent = anchor?.selection?.text || anchor?.quote || ''; node.hidden = !node.textContent; };
  function controls() {
    const available = shareable && client.available();
    get('readerDiscussionPublish').disabled = !available || !context || publishing;
    get('readerDiscussionsRetry').disabled = !available || !context || loading;
    get('readerDiscussionEditor').disabled = !available;
    get('readerDiscussionHint').textContent = !client.available() ? '共享讨论需要登录并连接站点服务；私人批注仍可保存。' : !shareable ? '资料尚未共享，暂不能发布讨论；私人批注仍仅自己可见。' : '仅对可访问本资料的站内成员可见；私人批注不会自动公开。';
  }
  function switchPane(scope) {
    const shared = scope === 'public';
    get('readerPrivatePane').hidden = shared; get('readerPublicPane').hidden = !shared;
    get('readerPrivateTab').setAttribute('aria-selected', String(!shared)); get('readerPublicTab').setAttribute('aria-selected', String(shared));
    get('readerNotesHeading').textContent = shared ? '段落讨论' : '我的批注'; get('readerNotesScope').textContent = shared ? '站内成员可见' : '仅自己可见';
    panel.hidden = false; get('readerNotesToggle').setAttribute('aria-expanded','true'); controls();
  }
  function persistDraft() {
    if (!publicOpen() || !context) return true;
    const body = get('readerDiscussionEditor').value;
    const result = body ? client.saveDraft(context.anchor, {body,parentId:context.parentId}, 'public') : client.clearDraft(context.anchor, 'public');
    if (!result.saved) status('草稿未能保存到本机，请保留当前页面并复制备份。');
    return result.saved;
  }
  function replyInfo() {
    get('readerDiscussionReply').hidden = !context?.parentId;
    get('readerDiscussionReply').querySelector('span').textContent = context?.parentId ? '正在回复该段的讨论' : '';
  }
  function makeButton(label, action) { const node = document.createElement('button'); node.type='button'; node.textContent=label; node.addEventListener('click',action); return node; }
  function clearBubbles() { bubbles.forEach(node => node.remove()); bubbles.clear(); content.querySelectorAll('.reader-has-comments').forEach(node=>node.classList.remove('reader-has-comments')); }
  function reject(error) {
    if (disposed) return;
    if ([401,403,404].includes(error.status)) { clearBubbles(); get('readerDiscussionsList').replaceChildren(); shareable=false; }
    status((error.message || '网络未连接。') + ' 草稿保留，可重试。'); controls();
  }
  async function refreshSummary() {
    if (!client.available() || !shareable) {clearBubbles();return;}
    const own = ++summaryTicket;
    try {
      await getRuntime()?.ready;
      const result = await client.summary(material.id);
      if (disposed || own !== summaryTicket) return;
      clearBubbles();
      const groups = new Map();
      for (const group of result.groups) {
        const node = getRuntime()?.resolveAnchor(group.anchor);
        const current = node && getRuntime()?.anchorForBlock(node.dataset.sourceBlockId);
        if (!node || !same(group.anchor,current)) continue;
        const saved = groups.get(node) || {anchor:current,count:0}; saved.count += group.count; groups.set(node,saved);
      }
      for (const [node,group] of groups) {
        const bubble = makeButton(String(group.count),()=>openShared(group.anchor));
        bubble.className='reader-comment-bubble';bubble.dataset.readerDecoration='true';bubble.setAttribute('aria-label',`查看本段讨论，共 ${group.count} 条`);
        node.classList.add('reader-has-comments');node.append(bubble);bubbles.add(bubble);
      }
      window.__readerPaging?.reflow();
    } catch (error) { if (own===summaryTicket) {clearBubbles(); if(publicOpen())reject(error);} }
  }
  async function loadComments(append = false) {
    if (!context || !client.available() || !shareable) return controls();
    const own = ++ticket, loadedContext = context, anchor = context.anchor;
    loading=true;controls();status('正在读取讨论…');
    try {
      const result = await client.list(anchor,append?nextCursor:undefined);
      if(disposed || own!==ticket || !same(context?.anchor,anchor))return;
      nextCursor=result.nextCursor;
      if(!append)get('readerDiscussionsList').replaceChildren();
      if(!result.comments.length&&!append){const empty=document.createElement('p');empty.className='reader-notes-empty';empty.textContent='本段还没有共享讨论。';get('readerDiscussionsList').append(empty);}
      for(const comment of result.comments){
        const item=document.createElement('article');item.className='reader-note-item';
        const author=document.createElement('small');author.textContent=comment.authorName+(comment.parentId?' · 回复':'');
        const quote=document.createElement('blockquote');quote.className='reader-notes-quote';quote.textContent=comment.anchor.selection?.text||comment.anchor.quote;
        const body=document.createElement('p');body.textContent=comment.body;item.append(author,quote,body);
        item.append(makeButton('回复讨论',()=>{if(disposed||context!==loadedContext)return;context.parentId=comment.id;persistDraft();replyInfo();get('readerDiscussionEditor').focus();}));
        if(comment.canDelete)item.append(makeButton('删除讨论',async()=>{
          try{await client.remove(comment.id);if(disposed)return;if(same(context?.anchor,anchor)){if(context.parentId===comment.id){context.parentId=null;replyInfo();persistDraft();}await loadComments();}await refreshSummary();}
          catch(error){reject(error);}
        }));
        get('readerDiscussionsList').append(item);
      }
      get('readerDiscussionsMore').hidden=!nextCursor;status('仅显示当前资料版本的讨论。');
    }catch(error){if(own===ticket)reject(error);}finally{if(own===ticket){loading=false;controls();}}
  }
  async function openShared(source) {
    if (!beforeChange() || !persistDraft()) return;
    await getRuntime()?.ready; if(disposed)return;
    const anchor=source||getPrivateAnchor()||getRuntime()?.captureAnchor();if(!anchor)return;
    const draft=client.getDraft(anchor,'public');context={anchor,parentId:draft?.parentId||null};
    ++ticket;loading=false;nextCursor=null;get('readerDiscussionsList').replaceChildren();get('readerDiscussionsMore').hidden=true;
    get('readerDiscussionEditor').value=draft?.body||'';setQuote(anchor);switchPane('public');replyInfo();await loadComments();
  }
  listen(document,'selectionchange',()=>{
    if(disposed)return;
    const value=readTextSelection(content);get('readerSelectionActions').hidden=!value;get('readerAnnotateSelection').hidden=!value||!!value.error;
    get('readerSelectionStatus').textContent=value?.error||'';
    if(value&&!value.error){const anchor=getRuntime()?.anchorForBlock(value.block.dataset.sourceBlockId,value.selection);if(anchor)selected=anchor;}
  });
  listen(get('readerAnnotateSelection'),'pointerdown',event=>event.preventDefault());
  listen(get('readerAnnotateSelection'),'click',()=>{if(selected){if(!persistDraft())return;openPrivate(selected);get('readerSelectionActions').hidden=true;}});
  listen(get('readerPrivateTab'),'click',()=>{if(!persistDraft())return;openPrivate(context?.anchor||getPrivateAnchor());});
  listen(get('readerPublicTab'),'click',()=>openShared(getPrivateAnchor()));
  listen(get('readerDiscussionEditor'),'input',persistDraft);
  listen(get('readerDiscussionCancelReply'),'click',()=>{if(context)context.parentId=null;replyInfo();persistDraft();});
  listen(get('readerDiscussionsRetry'),'click',async()=>{await loadComments();await refreshSummary();});
  listen(get('readerDiscussionsMore'),'click',()=>loadComments(true));
  listen(get('readerDiscussionPublish'),'click',async()=>{
    if(!context||publishing||!shareable)return;
    const savedContext=context,body=get('readerDiscussionEditor').value,parentId=context.parentId;publishing=true;controls();status('正在发布…');
    try{
      await client.publish({anchor:savedContext.anchor,body,parentId});if(disposed)return;
      if(context===savedContext&&get('readerDiscussionEditor').value===body&&context.parentId===parentId){get('readerDiscussionEditor').value='';context.parentId=null;replyInfo();}
      if(context===savedContext){await loadComments();status('已发布到站内成员。');}
      await refreshSummary();
    }catch(error){if(context===savedContext)reject(error);}finally{publishing=false;if(!disposed)controls();}
  });
  listen(window,'pagehide',persistDraft);
  getRuntime()?.ready.then(()=>{if(!disposed)refreshSummary();});controls();
  return {persistDraft,showPrivate(){switchPane('private');setQuote(getPrivateAnchor());},dispose(){disposed=true;++ticket;++summaryTicket;listeners.forEach(fn=>fn());clearBubbles();get('readerDiscussionsList').replaceChildren();get('readerDiscussionEditor').value='';}};
}
