import { applyCapabilityAttributes, resolveCapabilities } from "./capabilities.mjs";
import { createPerformanceMonitor } from "./performance.mjs";

const capabilities = applyCapabilityAttributes(
  document.documentElement,
  resolveCapabilities(window.SHULI_SITE_CONFIG || {}),
);

const performanceMonitor = createPerformanceMonitor({
  now: () => performance.now(),
  onBudgetViolation: (result) => {
    if (window.SHULI_SITE_CONFIG?.deployment === "local") {
      console.warn("[Shuli performance budget]", result);
    }
  },
});

window.ShuliCore = Object.freeze({
  ...(window.ShuliCore || {}),
  capabilities,
  performance: performanceMonitor,
});
