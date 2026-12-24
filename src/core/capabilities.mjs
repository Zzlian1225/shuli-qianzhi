const KNOWN_CAPABILITIES = new Set(["magicNotebookAi", "api", "sync"]);

export function resolveCapabilities(siteConfig = {}) {
  const api = siteConfig.useApi === true;
  const sync = api && siteConfig.features?.sync === true;
  const magicNotebookAi = siteConfig.features?.magicNotebookAi === true
    && typeof siteConfig.ai?.endpoint === "string"
    && siteConfig.ai.endpoint.trim().length > 0;
  return Object.freeze({ api, sync, magicNotebookAi });
}

export function hasCapability(capabilities, name) {
  return KNOWN_CAPABILITIES.has(name) && capabilities?.[name] === true;
}

export function applyCapabilityAttributes(root, capabilities) {
  root.dataset.capabilityApi = capabilities.api ? "enabled" : "disabled";
  root.dataset.capabilitySync = capabilities.sync ? "enabled" : "disabled";
  root.dataset.capabilityMagicNotebookAi = capabilities.magicNotebookAi ? "enabled" : "disabled";
  return capabilities;
}
