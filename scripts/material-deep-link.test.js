const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const moduleUrl = pathToFileURL(path.join(__dirname, "..", "src", "materials", "deep-link.mjs")).href;

async function loadModule() {
  return import(`${moduleUrl}?test=${Date.now()}`);
}

test("a single visible community material opens the authenticated reader directly", async () => {
  const { resolveMaterialOpen } = await loadModule();
  const result = resolveMaterialOpen({
    action: { materialIds: ["community-measure-theory"] },
    materials: [{ id: "community-measure-theory", source: "community", status: "approved" }],
    subjectId: "real-analysis",
  });

  assert.deepEqual(result, {
    kind: "reader",
    href: "material-reader.html?id=community-measure-theory&from=universe&subject=real-analysis",
  });
});

test("multiple visible materials open the subject archive instead of choosing an arbitrary first item", async () => {
  const { resolveMaterialOpen } = await loadModule();
  const result = resolveMaterialOpen({
    action: { materialIds: ["a", "b", "hidden"] },
    materials: [
      { id: "a", status: "approved" },
      { id: "b", status: "approved" },
      { id: "hidden", status: "rejected" },
    ],
    subjectId: "data-analysis",
  });

  assert.deepEqual(result, { kind: "archive", href: null, materialIds: ["a", "b"] });
});

test("returnTo accepts only same-origin reader paths and strips unsafe targets", async () => {
  const { safeSameOriginReturnTo } = await loadModule();
  const origin = "https://shuliqianzhi.cn";

  assert.equal(
    safeSameOriginReturnTo("/material-reader.html?id=real-material-review-guide", origin),
    "/material-reader.html?id=real-material-review-guide",
  );
  assert.equal(safeSameOriginReturnTo("https://evil.example/steal", origin), null);
  assert.equal(safeSameOriginReturnTo("javascript:alert(1)", origin), null);
  assert.equal(safeSameOriginReturnTo("//evil.example/steal", origin), null);
});

test("reader login href retains the exact material deep link", async () => {
  const { loginHrefForReader } = await loadModule();
  assert.equal(
    loginHrefForReader({
      pathname: "/material-reader.html",
      search: "?id=community-measure-theory&from=universe&subject=real-analysis",
    }),
    "/index.html?returnTo=%2Fmaterial-reader.html%3Fid%3Dcommunity-measure-theory%26from%3Duniverse%26subject%3Dreal-analysis#login",
  );
});

test("reader login round trip preserves chapter fragments as well as source parameters", async () => {
  const { loginHrefForReader, safeSameOriginReturnTo } = await loadModule();
  const origin = "https://shuliqianzhi.cn";
  const destination = "/material-reader.html?id=example&block=opaque#chapter-two";
  const login = new URL(loginHrefForReader(new URL(destination, origin)), origin);
  assert.equal(safeSameOriginReturnTo(login.searchParams.get("returnTo"), origin), destination);
});

test("the universe action delegates every material source to the shared resolver", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  const start = source.indexOf("function openCosmosMaterial(action)");
  const end = source.indexOf("function openCosmosReview", start);
  const implementation = source.slice(start, end);

  assert.match(implementation, /resolveMaterialOpen/);
  assert.doesNotMatch(implementation, /communityMaterial/);
  assert.doesNotMatch(implementation, /routeTo\("materials"\)/);
});

test("the visible cosmos material button reaches the deep-link resolver", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  const start = source.indexOf("const callbacks = {", source.indexOf("function setupLearningCosmos()"));
  const end = source.indexOf("};", start);
  const callbacks = source.slice(start, end);

  assert.match(callbacks, /material:\s*\(payload\)\s*=>\s*openCosmosMaterial\(currentAction\(payload\)\)/);
  assert.doesNotMatch(callbacks, /material:\s*\(payload\)\s*=>\s*openUniverseArchive/);
});

test("the tablet cosmos action preserves route and chapter identity", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "mobile-starfield.js"), "utf8");
  const start = source.indexOf("elements.actionButtons?.forEach");
  const end = source.indexOf("globalScope.addEventListener", start);
  const actionHandler = source.slice(start, end);

  assert.match(actionHandler, /galaxyId:\s*galaxy\?\.id/);
  assert.match(actionHandler, /routeId:\s*galaxy\?\.id/);
  assert.match(actionHandler, /chapterId:\s*chapter\?\.id/);
});

test("the reader login state links back through the exact deep link", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "material-reader.html"), "utf8");
  const source = fs.readFileSync(path.join(__dirname, "..", "material-reader.js"), "utf8");

  assert.match(html, /src="\/src\/materials\/deep-link\.mjs"/);
  assert.match(source, /loginHrefForReader/);
  assert.match(source, /data-reader-login/);
});

test("successful login consumes only a safe same-origin returnTo", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");
  assert.match(source, /safeSameOriginReturnTo/);
  assert.match(source, /consumeLoginReturnTo/);
  assert.match(source, /window\.location\.assign\(returnTo\)/);
});
