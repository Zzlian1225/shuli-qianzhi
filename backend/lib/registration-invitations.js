const { randomBytes, randomUUID, createHash } = require("node:crypto");
const { hashPassword } = require("./password");

const INVITES = "/api/account/invitations";
const ISSUERS = "/api/admin/invitation-issuers";
const REGISTER = "/api/auth/register";
const LIFETIME = 7 * 24 * 60 * 60 * 1000;
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function newCode() {
  return Array.from(randomBytes(20), byte => ALPHABET[byte & 31]).join("");
}
function digest(code) {
  return createHash("sha256").update(code).digest("hex");
}
function emailOf(value) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  const [name, host] = email.split("@");
  if (email.length > 254 || !host?.includes(".") || name.length > 64 || !/^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(name)
      || email.indexOf("@") !== email.lastIndexOf("@") || name.startsWith(".") || name.endsWith(".") || name.includes("..")
      || host.split(".").some(part => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) {
    fail(400, "请填写有效的邮箱地址。");
  }
  return email;
}

function readAccounts(store) {
  const users = store.readStrict("users", []);
  if (!Array.isArray(users) || users.some(user => !user || typeof user.email !== "string")) fail(503, "账号数据暂时无法读取，请稍后重试。");
  return users;
}

function createRegistrationInvitations({store, adminEmail, now = Date.now, readJson, sendJson, requireUser, requireAdmin, sessionSecret, loginResult}) {
  function snapshot() {
    const users = readAccounts(store);
    const data = store.readStrict("registration-invites", {issuers:[], codes:[]});
    if (!Array.isArray(data?.issuers) || !Array.isArray(data?.codes)) fail(503, "邀请数据暂时无法读取。");
    const accounts = new Map(users.map(u => [u.email.toLowerCase(), u]));
    const used = new Set(users.map(u => u.registrationInviteId).filter(Boolean));
    const current = now();
    const isAdmin = email => email === adminEmail || accounts.get(email)?.role === "admin";
    const canIssue = email => isAdmin(email) || (accounts.has(email) && data.issuers.includes(email));
    const status = row => used.has(row.id) ? "used" : row.revokedAt || !canIssue(row.issuer) ? "revoked" : row.expiresAt <= current ? "expired" : "active";
    const summary = row => ({id:row.id, suffix:row.suffix, issuer:row.issuer, createdAt:row.createdAt, expiresAt:row.expiresAt, status:status(row)});
    return {users, data, accounts, isAdmin, canIssue, summary, status, current};
  }

  function validateRegistration(hash, email) {
    const {data, users, status, current, accounts} = snapshot();
    const invite = data.codes.find(row => row.digest === hash);
    if (!invite || status(invite) !== "active") fail(403, "邀请码无效、已使用或已过期，请联系邀请人。");
    if (email === adminEmail || accounts.has(email)) fail(409, "该邮箱已注册，请直接登录。邀请码仍然有效。");
    return {invite, users, current};
  }

  async function register(req, res) {
    const input = await readJson(req, 4096);
    const code = typeof input?.inviteCode === "string" ? input.inviteCode.toUpperCase().replace(/[-\s]/g, "") : "";
    if (!/^[A-Z2-9]{20}$/.test(code)) fail(403, "请填写有效的一次性邀请码。");
    const email = emailOf(input.email);
    const hash = digest(code);
    validateRegistration(hash, email);
    if (typeof input.password !== "string" || input.password.length < 8 || input.password.length > 128 || !input.password.trim()) {
      fail(400, "密码长度应为 8 至 128 个字符。");
    }
    const passwordHash = await hashPassword(input.password);

    // Single app process: after the asynchronous hash, recheck all conditions.
    // One atomic users.json replacement both creates the member and records use.
    // No separate consumed flag can get out of sync after a failed write or restart.
    const {invite, users, current} = validateRegistration(hash, email);
    const user = {email, role:"user", passwordHash, level:"弟子", createdAt:new Date(current).toISOString(),
      registrationInviteId:invite.id, issuedBy:invite.issuer};
    const response = loginResult(user);
    store.write("users", [...users,user]);
    sendJson(res, 201, response);
  }

  async function handle(req,res,{method,url}) {
    const route = url.pathname;
    if (route === REGISTER && method === "POST") return register(req,res);
    if (route === ISSUERS && ["POST","DELETE"].includes(method)) {
      const admin = requireAdmin(req,res,sessionSecret);
      if (!admin) return;
      const email = emailOf((await readJson(req,4096))?.email);
      const {data, accounts, isAdmin, status, current} = snapshot();
      if (!isAdmin(admin.email)) fail(403, "仅站长可以管理发码权限。");
      if (isAdmin(email)) fail(400, "站长已拥有发码权限。");
      if (method === "POST") {
        if (!accounts.has(email)) fail(404, "没有找到该成员，请先邀请对方注册。");
        if (!data.issuers.includes(email)) data.issuers.push(email);
      } else {
        for (const row of data.codes) {
          if (row.issuer === email && status(row) === "active") row.revokedAt = current;
        }
        data.issuers = data.issuers.filter(value => value !== email);
      }
      store.write("registration-invites",data);
      sendJson(res,200,{issuers:data.issuers});
      return;
    }

    const user = requireUser(req,res,sessionSecret);
    if (!user) return;
    const {data, isAdmin, canIssue, summary, status, current} = snapshot();
    const admin = user.role === "admin" && isAdmin(user.email);
    const allowed = canIssue(user.email);
    const visible = row => admin || row.issuer === user.email;
    if (method === "GET" && route === INVITES) {
      const invitations = allowed ? data.codes.filter(visible).map(summary) : [];
      const active = invitations.filter(row=>row.status==="active");
      const recent = invitations.filter(row=>row.status!=="active").slice(0, 20);
      sendJson(res,200,{canIssue:allowed, invitations:[...active, ...recent], ...(admin ? {issuers:data.issuers} : {})});
      return;
    }
    if (!allowed) fail(403, "仅站长或指定成员可以生成邀请码。");
    if (method === "POST" && route === INVITES) {
      const mine = data.codes.filter(row => row.issuer === user.email && row.createdAt > current - 86400000);
      if (mine.length >= (admin ? 200 : 30)) fail(429, "今日发码次数已用完，请稍后再试。");
      const code = newCode();
      const row = {id:randomUUID(),issuer:user.email,digest:digest(code),suffix:code.slice(-4),createdAt:current,expiresAt:current+LIFETIME};
      data.codes = [row, ...data.codes.filter(item=>item.expiresAt > current-30*86400000)];
      store.write("registration-invites",data);
      sendJson(res,201,{code:code.match(/.{4}/g).join("-"),invitation:summary(row)});
      return;
    }
    if (method === "DELETE" && route.startsWith(INVITES+"/")) {
      const row = data.codes.find(item=>item.id===route.slice(INVITES.length+1) && visible(item));
      if (!row) fail(404,"找不到该邀请码。");
      if (status(row)!=="active") fail(409,"邀请码已失效或已使用。");
      row.revokedAt=current;
      store.write("registration-invites",data);
      sendJson(res,200,{invitation:summary(row)});
      return;
    }
    fail(404,"找不到邀请操作。");
  }

  return {
    matches: route => route===REGISTER || route===ISSUERS || route===INVITES || route.startsWith(INVITES+"/"),
    async handle(req,res,request) {
      try { await handle(req,res,request); }
      catch (error) {
        if (error.status) throw error;
        if (error instanceof SyntaxError || error.message==="Request body is too large.") fail(400,"请检查提交的注册信息。");
        fail(503,"暂时无法处理邀请，请稍后重试。");
      }
    },
  };
}

module.exports = {createRegistrationInvitations, readAccounts};
