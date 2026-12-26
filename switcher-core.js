(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (typeof globalThis !== "undefined") {
    globalThis.RobloxExtendedSwitcherCore = api;
  } else if (root) {
    root.RobloxExtendedSwitcherCore = api;
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const NATIVE_ROBLOX_LIMIT = 5;
  const SEARCH_THRESHOLD = 6;
  const DEFAULT_COOKIE_TTL_SECONDS = 60 * 60 * 24 * 365;

  function normalizeUserId(value) {
    if (value === null || value === undefined) return "";
    const trimmed = String(value).trim();
    return /^\d+$/.test(trimmed) ? trimmed : "";
  }

  function normalizeUsername(value) {
    if (typeof value !== "string") return "";
    return value.trim().replace(/^@+/, "");
  }

  function normalizeAccountRecord(existing, incoming, nowMs) {
    const now = typeof nowMs === "number" ? nowMs : Date.now();
    const prev = existing && typeof existing === "object" ? existing : {};
    const next = incoming && typeof incoming === "object" ? incoming : {};
    const userId = normalizeUserId(next.userId || prev.userId);
    if (!userId) return null;

    const username = normalizeUsername(next.username || prev.username);
    const displayName = (typeof next.displayName === "string" && next.displayName.trim())
      || (typeof prev.displayName === "string" && prev.displayName.trim())
      || username;
    const avatarUrl = (typeof next.avatarUrl === "string" && next.avatarUrl.startsWith("https://"))
      ? next.avatarUrl
      : (typeof prev.avatarUrl === "string" && prev.avatarUrl.startsWith("https://") ? prev.avatarUrl : "");
    const cookie = (typeof next.cookie === "string" && next.cookie.length > 0)
      ? next.cookie
      : (typeof prev.cookie === "string" ? prev.cookie : "");
    const expirationDate = typeof next.expirationDate === "number" && Number.isFinite(next.expirationDate)
      ? next.expirationDate
      : (typeof prev.expirationDate === "number" && Number.isFinite(prev.expirationDate) ? prev.expirationDate : null);

    return {
      userId,
      username,
      displayName,
      avatarUrl,
      cookie,
      expirationDate,
      addedAt: typeof prev.addedAt === "number" ? prev.addedAt : now,
      lastUsedAt: typeof next.lastUsedAt === "number" ? next.lastUsedAt : now
    };
  }

  function sanitizeAccountsForPage(accountsById, activeUserId) {
    const active = normalizeUserId(activeUserId);
    const list = Object.values(accountsById || {})
      .filter((entry) => entry && normalizeUserId(entry.userId))
      .map((entry) => ({
        userId: normalizeUserId(entry.userId),
        username: normalizeUsername(entry.username),
        displayName: entry.displayName || normalizeUsername(entry.username) || `User ${entry.userId}`,
        avatarUrl: typeof entry.avatarUrl === "string" ? entry.avatarUrl : "",
        hasSession: typeof entry.cookie === "string" && entry.cookie.length > 0,
        isActive: normalizeUserId(entry.userId) === active,
        lastUsedAt: typeof entry.lastUsedAt === "number" ? entry.lastUsedAt : 0
      }));

    list.sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      if (b.lastUsedAt !== a.lastUsedAt) return b.lastUsedAt - a.lastUsedAt;
      return a.username.localeCompare(b.username, undefined, { sensitivity: "base" });
    });

    return list;
  }

  function extractNativeUsernameFromText(text) {
    if (typeof text !== "string") return "";
    const trimmed = text.trim();
    if (/^@[A-Za-z0-9_]{1,32}$/.test(trimmed)) {
      return trimmed.slice(1);
    }
    const match = trimmed.match(/(?:^|\s)@([A-Za-z0-9_]{1,32})(?:\s|$)/);
    return match ? match[1] : "";
  }

  function mergeAccountsIntoNativeList(nativeUsernames, savedAccounts, activeUserId) {
    const seen = new Set(
      (nativeUsernames || [])
        .map((name) => normalizeUsername(name).toLowerCase())
        .filter(Boolean)
    );
    const active = normalizeUserId(activeUserId);
    const extras = [];
    for (const account of savedAccounts || []) {
      if (!account || !account.hasSession) continue;
      const key = normalizeUsername(account.username).toLowerCase();
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      extras.push({
        ...account,
        isActive: normalizeUserId(account.userId) === active
      });
    }
    return {
      extras,
      nativeCount: (nativeUsernames || []).filter((n) => normalizeUsername(n)).length,
      totalCount: (nativeUsernames || []).filter((n) => normalizeUsername(n)).length + extras.length
    };
  }

  function filterMatchesQuery(displayName, username, query) {
    const needle = String(query || "").trim().replace(/^@+/, "").toLowerCase();
    if (!needle) return true;
    const dn = String(displayName || "").toLowerCase();
    const un = normalizeUsername(username).toLowerCase();
    return dn.includes(needle) || un.includes(needle);
  }

  function shouldShowSearch(totalCount) {
    return Number(totalCount) > SEARCH_THRESHOLD;
  }

  function isRobloxOriginUrl(url) {
    if (typeof url !== "string") return false;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:") return false;
      return parsed.hostname === "www.roblox.com" || parsed.hostname === "roblox.com";
    } catch {
      return false;
    }
  }

  function buildRobloxCookieDetails(cookieValue, expirationDate, nowSeconds) {
    const now = typeof nowSeconds === "number" ? nowSeconds : Math.floor(Date.now() / 1000);
    const exp = typeof expirationDate === "number" && expirationDate > now + 60
      ? expirationDate
      : now + DEFAULT_COOKIE_TTL_SECONDS;
    return {
      url: "https://www.roblox.com",
      name: ".ROBLOSECURITY",
      value: cookieValue,
      domain: ".roblox.com",
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      expirationDate: exp
    };
  }

  return {
    NATIVE_ROBLOX_LIMIT,
    SEARCH_THRESHOLD,
    normalizeUserId,
    normalizeUsername,
    normalizeAccountRecord,
    sanitizeAccountsForPage,
    extractNativeUsernameFromText,
    mergeAccountsIntoNativeList,
    filterMatchesQuery,
    shouldShowSearch,
    isRobloxOriginUrl,
    buildRobloxCookieDetails
  };
});
