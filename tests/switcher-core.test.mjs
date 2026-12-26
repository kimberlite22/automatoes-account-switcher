import test from "node:test";
import assert from "node:assert/strict";
import "../switcher-core.js";

const core = globalThis.RobloxExtendedSwitcherCore;

test("sanitizeAccountsForPage strips cookies and sorts active first then most recent", () => {
  const raw = {
    "101": {
      userId: "101",
      username: "AlphaUser",
      displayName: "Alpha",
      avatarUrl: "https://tr.rbxcdn.com/a.webp",
      cookie: "SECRET_TOKEN_101",
      lastUsedAt: 100
    },
    "202": {
      userId: "202",
      username: "BetaUser",
      displayName: "Beta",
      avatarUrl: "https://tr.rbxcdn.com/b.webp",
      cookie: "SECRET_TOKEN_202",
      lastUsedAt: 500
    },
    "303": {
      userId: "303",
      username: "GammaUser",
      displayName: "Gamma",
      avatarUrl: "",
      cookie: "",
      lastUsedAt: 900
    }
  };

  const sanitized = core.sanitizeAccountsForPage(raw, "101");
  assert.equal(sanitized.length, 3);
  assert.deepEqual(
    sanitized.map((a) => a.userId),
    ["101", "303", "202"]
  );
  for (const item of sanitized) {
    assert.equal("cookie" in item, false);
  }
  assert.equal(sanitized[0].isActive, true);
  assert.equal(sanitized[0].hasSession, true);
  assert.equal(sanitized[1].hasSession, false);
});

test("mergeAccountsIntoNativeList deduplicates native rows and supports 25+ accounts", () => {
  const nativeNames = ["ilylily1208", "crossroad317", "kimberllite1", "NihiluxSweatTowel", "fifth_acc"];
  const saved = [
    { userId: "1", username: "Crossroad317", displayName: "Crossroad", hasSession: true },
    ...Array.from({ length: 25 }, (_, i) => ({
      userId: String(1000 + i),
      username: `ExtraAccount_${i + 1}`,
      displayName: `Extra ${i + 1}`,
      hasSession: true
    })),
    { userId: "9999", username: "NoCookieUser", displayName: "No Cookie", hasSession: false }
  ];

  const merged = core.mergeAccountsIntoNativeList(nativeNames, saved, "1005");
  assert.equal(merged.nativeCount, 5);
  assert.equal(merged.extras.length, 25);
  assert.equal(merged.totalCount, 30);
  assert.equal(merged.extras.some((a) => a.username.toLowerCase() === "crossroad317"), false);
  assert.equal(merged.extras.some((a) => a.username === "NoCookieUser"), false);
  assert.equal(merged.extras.find((a) => a.userId === "1005").isActive, true);
});

test("normalizeAccountRecord preserves existing avatar and cookie on partial update", () => {
  const prev = core.normalizeAccountRecord(
    null,
    {
      userId: "42",
      username: "@BuilderMan",
      displayName: "Builder",
      avatarUrl: "https://tr.rbxcdn.com/headshot.webp",
      cookie: "TOKEN_A",
      expirationDate: 2000000000
    },
    1000
  );
  assert.equal(prev.username, "BuilderMan");
  assert.equal(prev.addedAt, 1000);

  const next = core.normalizeAccountRecord(
    prev,
    {
      userId: "42",
      username: "BuilderMan",
      displayName: "Builder Updated",
      avatarUrl: "",
      cookie: ""
    },
    2000
  );
  assert.equal(next.displayName, "Builder Updated");
  assert.equal(next.avatarUrl, "https://tr.rbxcdn.com/headshot.webp");
  assert.equal(next.cookie, "TOKEN_A");
  assert.equal(next.addedAt, 1000);
  assert.equal(next.lastUsedAt, 2000);
});

test("extractNativeUsernameFromText and filterMatchesQuery work with Roblox row text", () => {
  assert.equal(core.extractNativeUsernameFromText("@ilylily1208"), "ilylily1208");
  assert.equal(core.extractNativeUsernameFromText("  @crossroad317  "), "crossroad317");
  assert.equal(core.extractNativeUsernameFromText("Crossroad @crossroad317"), "crossroad317");
  assert.equal(core.extractNativeUsernameFromText("ilylily1208@ilylily1208Unchecked"), "");
  assert.equal(core.extractNativeUsernameFromText("No handle here"), "");

  assert.equal(core.filterMatchesQuery("Nihilux", "NihiluxSweatTowel", "@sweat"), true);
  assert.equal(core.filterMatchesQuery("Nihilux", "NihiluxSweatTowel", "nih"), true);
  assert.equal(core.filterMatchesQuery("Nihilux", "NihiluxSweatTowel", "other"), false);
});

test("shouldShowSearch only shows search beyond 6 accounts", () => {
  assert.equal(core.shouldShowSearch(5), false);
  assert.equal(core.shouldShowSearch(6), false);
  assert.equal(core.shouldShowSearch(7), true);
  assert.equal(core.shouldShowSearch(40), true);
});

test("isRobloxOriginUrl accepts only https roblox.com and www.roblox.com", () => {
  assert.equal(core.isRobloxOriginUrl("https://www.roblox.com/home"), true);
  assert.equal(core.isRobloxOriginUrl("https://roblox.com/login"), true);
  assert.equal(core.isRobloxOriginUrl("http://www.roblox.com/home"), false);
  assert.equal(core.isRobloxOriginUrl("https://www.roblox.com.evil.test/home"), false);
  assert.equal(core.isRobloxOriginUrl("https://evil.test/?https://www.roblox.com/"), false);
});

test("buildRobloxCookieDetails sets HttpOnly, Secure, Lax on .roblox.com", () => {
  const details = core.buildRobloxCookieDetails("COOKIE_VAL", null, 1700000000);
  assert.equal(details.url, "https://www.roblox.com");
  assert.equal(details.name, ".ROBLOSECURITY");
  assert.equal(details.domain, ".roblox.com");
  assert.equal(details.path, "/");
  assert.equal(details.httpOnly, true);
  assert.equal(details.secure, true);
  assert.equal(details.sameSite, "lax");
  assert.equal(details.value, "COOKIE_VAL");
  assert.ok(details.expirationDate > 1700000000);
});

test("a stale tab or a login changing during sync cannot overwrite saved accounts", async () => {
  const { readFile } = await import("node:fs/promises");
  const { runInNewContext } = await import("node:vm");
  const source = await readFile(new URL("../background.js", import.meta.url), "utf8");
  let listener, stored, accessLevel;
  let active = 1;
  let changeDuringRequest = false;
  const chrome = {
    storage: { local: {
      setAccessLevel: async options => { accessLevel = options.accessLevel; },
      get: async () => structuredClone(stored || {}),
      set: async data => { stored = structuredClone(data); }
    } },
    cookies: { get: async () => ({ value: "fixture-" + active }) },
    runtime: { onMessage: { addListener: fn => { listener = fn; } } }
  };
  runInNewContext(source.replace(/^import .*$/m, ""), {
    chrome, RobloxExtendedSwitcherCore: core,
    fetch: async () => {
      const id = active;
      if (changeDuringRequest) active++;
      return { ok: true, json: async () => ({ id }) };
    }
  });
  const sync = userId => new Promise(resolve => listener(
    { type: "SYNC_ACTIVE_USER", userId },
    { url: "https://www.roblox.com/home" }, resolve
  ));
  assert.equal((await sync(1)).ok, true);
  assert.equal(accessLevel, "TRUSTED_CONTEXTS");
  const first = structuredClone(stored);
  active = 2;
  assert.equal((await sync(1)).ok, false);
  assert.deepEqual(stored, first);
  changeDuringRequest = true;
  assert.equal((await sync(2)).ok, false);
  assert.deepEqual(stored, first);
  changeDuringRequest = false;
  const result = await sync(3);
  assert.equal(result.accounts.length, 2);
  assert.ok(result.accounts.every(account => account.hasSession && !("cookie" in account)));
});
