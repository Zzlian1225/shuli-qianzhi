const crypto = require("node:crypto");
const { promisify } = require("node:util");

const pbkdf2 = promisify(crypto.pbkdf2);
const ALGORITHM = "pbkdf2_sha256";
const ITERATIONS = 210000;
const KEY_LENGTH = 32;
const DIGEST = "sha256";

async function derive(password, salt, iterations = ITERATIONS) {
  return pbkdf2(password, salt, iterations, KEY_LENGTH, DIGEST);
}

function assertPassword(password) {
  if (typeof password !== "string" || password.length < 6) {
    throw new Error("Password must be at least 6 characters.");
  }
}

async function hashPassword(password) {
  assertPassword(password);
  const salt = crypto.randomBytes(16).toString("base64url");
  const hash = await derive(password, salt);
  return `${ALGORITHM}$${ITERATIONS}$${salt}$${hash.toString("base64url")}`;
}

async function verifyPassword(password, storedHash) {
  if (typeof password !== "string" || typeof storedHash !== "string") return false;

  const [algorithm, iterationsRaw, salt, hashRaw] = storedHash.split("$");
  if (algorithm !== ALGORITHM || !salt || !hashRaw) return false;

  const iterations = Number(iterationsRaw);
  if (!Number.isInteger(iterations) || iterations < 10000) return false;

  const expected = Buffer.from(hashRaw, "base64url");
  const actual = await derive(password, salt, iterations);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

module.exports = {
  hashPassword,
  verifyPassword,
};
