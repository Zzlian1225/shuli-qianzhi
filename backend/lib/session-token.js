const crypto = require("node:crypto");

function encodeJson(value) {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function decodeJson(value) {
  return JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
}

function sign(data, secret) {
  return crypto.createHmac("sha256", secret).update(data).digest("base64url");
}

function assertSecret(secret) {
  if (typeof secret !== "string" || secret.length < 24) {
    throw new Error("Session secret must be at least 24 characters.");
  }
}

function signSession(user, secret, ttlSeconds = 60 * 60 * 24 * 7) {
  assertSecret(secret);
  const payload = {
    email: String(user.email || "").toLowerCase(),
    role: user.role === "admin" ? "admin" : "user",
    expiresAt: Date.now() + ttlSeconds * 1000,
  };
  const encoded = encodeJson(payload);
  return `v1.${encoded}.${sign(encoded, secret)}`;
}

function verifySession(token, secret) {
  assertSecret(secret);
  const [version, encoded, signature] = String(token || "").split(".");
  if (version !== "v1" || !encoded || !signature) {
    throw new Error("Invalid session token.");
  }

  const expected = sign(encoded, secret);
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) {
    throw new Error("Invalid session token.");
  }

  const payload = decodeJson(encoded);
  if (!payload.email || !payload.expiresAt || payload.expiresAt <= Date.now()) {
    throw new Error("Session token expired.");
  }
  return payload;
}

module.exports = {
  signSession,
  verifySession,
};
