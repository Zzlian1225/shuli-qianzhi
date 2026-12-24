const { randomBytes, randomUUID, createHash, createHmac } = require("node:crypto");
const { hashPassword } = require("./password");

const INVITES = "/api/account/invitations";
const ISSUERS = "/api/admin/invitation-issuers";
const REGISTER = "/api/auth/register";
const DAY = 86400000;
const BEIJING_OFFSET = 8 * 3600000;
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

// All deadlines are set by the server, independently of browser and host time zones.
function nextMidnight(time) {
  return (Math.floor((time + BEIJING_OFFSET) / DAY) + 1) * DAY - BEIJING_OFFSET;
}

// A private random nonce lets authorized issuers recover the same code throughout
// the day without keeping the code itself in the invitation file or the list API.
function dailyCode(row, secret) {
  const bytes = createHmac("sha256", secret)
    .update("registration/daily/v1:" + row.expiresAt + ":" + row.nonce)
    .digest();
  return Array.from(bytes.subarray(0, 20), byte => ALPHABET[byte & 31]).join("");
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
    const counts = new Map();
    for (const {registrationInviteId:id} of users) {
      if (id) counts.set(id, (counts.get(id) || 0) + 1);
    }
    const current = now();
    const isAdmin = email => email === adminEmail || accounts.get(email)?.role === "admin";
    const canIssue = email => isAdmin(email) || (accounts.has(email) && data.issuers.includes(email));
    const deadline = nextMidnight(current);
    function status(row) {
      // Never reinterpret a legacy seven-day invitation as a reusable credential.
      if (row.kind !== "daily") return counts.has(row.id) ? "used" : row.revokedAt ? "revoked" : "expired";
      if (row.revokedAt != null) return "revoked";
      if (row.expiresAt !== deadline || !(row.createdAt >= deadline - DAY && row.createdAt <= current)) return "expired";
      // Only the newest issuance can be live. Reinstating an issuer or restoring
      // a previous secret must not bring back a superseded code.
      if (row !== data.codes[0] || !canIssue(row.issuer) || !/^[a-f0-9]{64}$/.test(row.nonce) ||
          digest(dailyCode(row, sessionSecret)) !== row.digest) return "revoked";
      return "active";
    }
    function summary(row, admin) {
      const {id, suffix, createdAt, expiresAt} = row;
      return {id, suffix, createdAt, expiresAt, status:status(row),
        ...(admin ? {issuer:row.issuer, registrations:counts.get(id) || 0} : {})};
    }
    return {users, data, accounts, isAdmin, canIssue, summary, status, current, deadline};
  }

  function validateRegistration(hash, email) {
    const {data, users, status, current, accounts} = snapshot();
    const invite = data.codes.find(row => row.digest === hash);
    if (!invite || status(invite) !== "active") fail(403, "邀请码无效或已过期，请向邀请人索取今日邀请码。");
    if (email === adminEmail || accounts.has(email)) fail(409, "该邮箱已注册，请直接登录。邀请码仍然有效。");
    return {invite, users, current};
  }

  async function register(req, res) {
    const input = await readJson(req, 4096);
    const code = typeof input?.inviteCode === "string" ? input.inviteCode.toUpperCase().replace(/[-\s]/g, "") : "";
    if (!/^[A-Z2-9]{20}$/.test(code)) fail(403, "请填写有效的今日邀请码。");
    const email = emailOf(input.email);
    const hash = digest(code);
    validateRegistration(hash, email);
    if (typeof input.password !== "string" || input.password.length < 8 || input.password.length > 128 || !input.password.trim()) {
      fail(400, "密码长度应为 8 至 128 个字符。");
    }
    const passwordHash = await hashPassword(input.password);

    // Recheck midnight, revocation and email uniqueness after hashing. The
    // synchronous read + replace below is serialized in this single-process store.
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
      } else if (data.issuers.includes(email)) {
        // Any authorized member may already have copied the site-wide link.
        for (const row of data.codes) {
          if (status(row) === "active") row.revokedAt = current;
        }
        data.issuers = data.issuers.filter(value => value !== email);
      }
      store.write("registration-invites",data);
      sendJson(res,200,{issuers:data.issuers});
      return;
    }

    const user = requireUser(req,res,sessionSecret);
    if (!user) return;
    const {data, isAdmin, canIssue, summary, status, current, deadline} = snapshot();
    const admin = user.role === "admin" && isAdmin(user.email);
    const allowed = canIssue(user.email);
    if (method === "GET" && route === INVITES) {
      const invitations = allowed ? data.codes
        .filter(row => admin || status(row) === "active")
        .map(row => summary(row, admin)) : [];
      const active = invitations.filter(row=>row.status==="active");
      const recent = invitations.filter(row=>row.status!=="active").slice(0, 20);
      sendJson(res,200,{canIssue:allowed, invitations:[...active, ...recent], serverTime:current,
        ...(admin ? {issuers:data.issuers} : {})});
      return;
    }
    if (!allowed) fail(403, "仅站长或指定成员可以获取今日邀请码。");
    if (method === "POST" && route === INVITES) {
      // No await between the snapshot and the write. Concurrent requests see
      // the same record, including those made by different authorized accounts.
      let row = data.codes[0];
      const existing = row && status(row) === "active";
      if (!existing) {
        row = {kind:"daily", id:randomUUID(), issuer:user.email, nonce:randomBytes(32).toString("hex"),
          createdAt:current, expiresAt:deadline};
        const code = dailyCode(row, sessionSecret);
        row.digest = digest(code);
        row.suffix = code.slice(-4);
        data.codes = [row, ...data.codes.filter(item => item.expiresAt > current - 30 * DAY)];
        store.write("registration-invites",data);
      }
      const code = dailyCode(row, sessionSecret).match(/.{4}/g).join("-");
      sendJson(res,existing ? 200 : 201,{code, invitation:summary(row, admin)});
      return;
    }
    if (method === "DELETE" && route.startsWith(INVITES+"/")) {
      if (!admin) fail(403,"仅站长可以撤销全站邀请码。");
      const row = data.codes.find(item=>item.id===route.slice(INVITES.length+1));
      if (!row) fail(404,"找不到该邀请码。");
      if (status(row)!=="active") fail(409,"邀请码已失效。");
      row.revokedAt=current;
      store.write("registration-invites",data);
      sendJson(res,200,{invitation:summary(row, admin)});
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
