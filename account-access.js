// Account invitation UI. Permissions and one-time use are enforced by the API.
window.createAccountAccess = function createAccountAccess({ apiRequest, sessionToken, isAdmin, isLoggedIn, setAuthStatus, useApi }) {
  const el = id => document.getElementById(id);
  const modal = el("authModal");
  const base = "/api/account/invitations";
  const issuers = "/api/admin/invitation-issuers";
  let registration = false;
  let busy = false;
  let ticket = 0;
  let lastFocus;
  let generatedId = "";
  const dates = new Intl.DateTimeFormat("zh-CN", { month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit" });

  function render() {
    const signedIn = isLoggedIn();
    el("authTitle").textContent = signedIn ? "我的账号" : registration ? "加入数理千知" : "登录数理千知";
    el("authIntro").hidden = signedIn;
    el("authIntro").textContent = registration ? "使用一次性邀请码和自己的邮箱注册。" : useApi ? "已有账号可直接登录，新成员请使用邀请码。" : "本地预览使用已有账号，邀请码注册请前往正式站。";
    el("authModes").hidden = signedIn || !useApi;
    el("inviteField").hidden = !registration;
    el("authInviteCode").disabled = !registration;
    el("authInviteCode").required = registration;
    el("authLoginMode").setAttribute("aria-pressed",String(!registration));
    el("registerSubmit").setAttribute("aria-pressed",String(registration));
    const password = el("authPassword");
    password.autocomplete = registration ? "new-password" : "current-password";
    password.placeholder = registration ? "设置 8 至 128 位密码" : "输入密码";
    password.minLength = registration ? 8 : 0;
    if (registration) password.maxLength = 128;
    else password.removeAttribute("maxlength");
    el("loginSubmit").textContent = registration ? "注册并登录" : "登录";
  }

  function switchMode(next) {
    registration = useApi && next;
    el("authPassword").value = "";
    render();
    setAuthStatus("");
    (registration && !el("authInviteCode").value ? el("authInviteCode") : el("authEmail")).focus();
  }

  function clearCode() {
    generatedId = "";
    el("invitationResult").hidden = true;
    el("invitationCode").value = "";
  }

  function reset() {
    ticket++;
    clearCode();
    el("invitationPanel").hidden = true;
    el("issuerControls").hidden = true;
    el("invitationList").replaceChildren();
    el("issuerList").replaceChildren();
    for (const id of ["authForm","issuerForm"]) el(id).reset();
    for (const id of ["inviteHistory","issuerControls","accountIssuerPanel"]) el(id).open = false;
    el("accountBatchInput").value = "";
    registration = false;
  }

  function row(text, action, callback) {
    const item = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = text;
    item.append(label);
    if (action) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = action;
      button.className = "button ghost small";
      button.addEventListener("click",callback);
      item.append(button);
    }
    return item;
  }

  function showList(data) {
    el("invitationPanel").hidden = !data.canIssue;
    if (!data.canIssue) { clearCode(); return; }
    const list = el("invitationList");
    list.replaceChildren();
    const labels={used:"已使用",expired:"已过期",revoked:"已撤销"};
    if (generatedId && !data.invitations.some(item => item.id===generatedId && item.status==="active")) clearCode();
    for (const item of data.invitations) {
      const active = item.status === "active";
      const note = active ? dates.format(item.expiresAt)+" 到期" : labels[item.status];
      const issuer = isAdmin() ? " · "+item.issuer : "";
      list.append(row("尾号 "+item.suffix+" · "+note+issuer, active ? "撤销" : "", () => {
        if (!window.confirm("撤销尾号 "+item.suffix+" 的邀请码？撤销后将无法注册。")) return;
        void action(async () => {
          await apiRequest(base+"/"+item.id,{method:"DELETE"});
          return "邀请码已撤销。";
        });
      }));
    }
    if (!list.childElementCount) list.append(row("还没有生成邀请码。"));
    el("issuerControls").hidden = !isAdmin();
    const members = el("issuerList");
    members.replaceChildren();
    for (const email of data.issuers || []) {
      members.append(row(email,"收回权限",()=>{
        if (!window.confirm("收回 "+email+" 的发码权限？该成员尚未使用的邀请码将一起失效，已注册的账号保留。")) return;
        void action(async () => {
          await apiRequest(issuers,{method:"DELETE",body:{email}});
          return "发码权限已收回。";
        });
      }));
    }
    if (!members.childElementCount) members.append(row("暂未授权其他成员。"));
  }

  async function action(operation) {
    const request = ++ticket;
    const token = sessionToken();
    const current = () => request === ticket && !modal.hidden && token === sessionToken() && isLoggedIn();
    const panel=el("invitationPanel");
    panel.inert = true;
    panel.setAttribute("aria-busy","true");
    try {
      if (operation) {
        const message = await operation(current);
        if (!current()) return;
        setAuthStatus(message,"success");
      }
      const data = await apiRequest(base);
      if (current()) showList(data);
    } catch (error) {
      if (!current()) return;
      if (error.status === 401 || error.status === 403) showList({canIssue:false});
      setAuthStatus(error.message || "请稍后重试。","error");
    } finally {
      if (request === ticket) {
        panel.inert = false;
        panel.removeAttribute("aria-busy");
      }
    }
  }

  function open(code) {
    lastFocus = document.activeElement;
    reset();
    if (isLoggedIn()) {
      render();
      el("authClose").focus();
      if (useApi) void action();
    } else {
      el("authInviteCode").value = (code || "").slice(0,64);
      switchMode(code !== null);
    }
  }

  async function copy(link) {
    const code = el("invitationCode").value;
    if (!code || !generatedId) return;
    const value = link ? location.origin + "/#register?code=" + encodeURIComponent(code) : code;
    try {
      await navigator.clipboard.writeText(value);
      setAuthStatus(link ? "邀请链接已复制，可发送给受邀人。" : "邀请码已复制。","success");
    } catch {
      el("invitationCode").select();
      setAuthStatus("浏览器无法自动复制，已选中邀请码，请手动复制。");
    }
  }

  el("authLoginMode").onclick = () => { if (registration) switchMode(false); };
  el("registerSubmit").onclick = () => { if (!registration) switchMode(true); };
  el("copyInvitation").onclick = () => void copy(false);
  el("copyInviteLink").onclick = () => void copy(true);
  el("issueInvitation").onclick = () => void action(async current => {
    const result = await apiRequest(base,{method:"POST",body:{}});
    if (current()) {
      generatedId = result.invitation.id;
      el("invitationCode").value = result.code;
      el("invitationResult").hidden = false;
    }
    return "邀请码已生成，请在关闭窗口前复制。";
  });
  el("issuerForm").onsubmit = event => {
    event.preventDefault();
    const email=el("issuerEmail").value.trim();
    void action(async current => {
      await apiRequest(issuers,{method:"POST",body:{email}});
      if (current()) el("issuerEmail").value="";
      return "已为 "+email+" 开通发码权限。";
    });
  };
  modal.addEventListener("keydown",event=>{
    if (event.key==="Escape") { event.stopPropagation(); el("authClose").click(); return; }
    if (event.key!=="Tab") return;
    const focusable = [...modal.querySelectorAll("button,input,textarea,summary")].filter(node=>node.getClientRects().length&&!node.disabled&&!node.closest("[inert]"));
    if (!focusable.length) return;
    const first = focusable[0], last = focusable.at(-1);
    if (event.shiftKey && document.activeElement===first) { event.preventDefault(); last.focus(); }
    if (!event.shiftKey && document.activeElement===last) { event.preventDefault(); first.focus(); }
  });
  return { render, open, reset,
    close() {
      reset();
      if (lastFocus && lastFocus !== document.body && lastFocus.isConnected) lastFocus.focus();
    },
    get registration() { return registration; },
    get busy() { return busy; },
    set busy(value) {
      busy = value;
      for (const id of ["loginSubmit","authLoginMode","registerSubmit"]) el(id).disabled=value;
      el("authForm").setAttribute("aria-busy",String(value));
    }
  };
};
