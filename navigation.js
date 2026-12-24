(function installNavigation(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ShuliNavigation = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createNavigationApi() {
  const ROUTES = Object.freeze({
    home: Object.freeze({ viewRoute: "home", primaryRoute: "home", hashRoute: "home" }),
    map: Object.freeze({ viewRoute: "map", primaryRoute: "map", hashRoute: "map" }),
    practice: Object.freeze({ viewRoute: "practice", primaryRoute: "practice", hashRoute: "practice" }),
    materials: Object.freeze({ viewRoute: "materials", primaryRoute: "materials", hashRoute: "materials" }),
    community: Object.freeze({ viewRoute: "discussion", primaryRoute: "community", hashRoute: "community" }),
    discussion: Object.freeze({ viewRoute: "discussion", primaryRoute: "community", hashRoute: "discussion" }),
    "community-ranking": Object.freeze({ viewRoute: "discussion", primaryRoute: "community", hashRoute: "community-ranking" }),
    bounty: Object.freeze({ viewRoute: "bounty", primaryRoute: "community", hashRoute: "bounty" }),
    focus: Object.freeze({ viewRoute: "focus", primaryRoute: null, hashRoute: "focus" }),
    profile: Object.freeze({ viewRoute: "profile", primaryRoute: null, hashRoute: "profile" }),
  });

  function resolveAppRoute(input) {
    const key = typeof input === "string" ? input.trim().replace(/^#/, "") : "";
    const route = ROUTES[key] || ROUTES.home;
    return { ...route };
  }

  return Object.freeze({ resolveAppRoute });
});
