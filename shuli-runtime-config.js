// Full-stack dev serves its own runtime config from the same origin.
const demo = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
window.SHULI_SITE_CONFIG = {
  useApi: !demo, demo, apiBase: "", deployment: demo ? "local" : "production",
  features: { sync: !demo, magicNotebookAi: false }, ai: { endpoint: "" },
};
// No access token and no server identity. An isolated port is used for dev:full.
if (demo && !localStorage.getItem("mathStudySession")) {
  localStorage.setItem("mathStudySession", JSON.stringify({ email: "demo@example.test", role: "user" }));
}
