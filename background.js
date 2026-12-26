import "./switcher-core.js";

const core = globalThis.RobloxExtendedSwitcherCore;
const STORAGE_KEY = "rbxExtendedAccountsV1";
const ROBLOX_COOKIE_URL = "https://www.roblox.com";
const ROBLOX_COOKIE_NAME = ".ROBLOSECURITY";

// Only the worker needs access to stored sessions.
const storageReady = chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

async function readState() {
  await storageReady;
  const data = await chrome.storage.local.get([STORAGE_KEY]);
  const raw = data[STORAGE_KEY];
  if (!raw || typeof raw !== "object") {
    return { accounts: {}, activeUserId: "" };
  }
  return {
    accounts: raw.accounts && typeof raw.accounts === "object" ? raw.accounts : {},
    activeUserId: core.normalizeUserId(raw.activeUserId)
  };
}

async function writeState(state) {
  await chrome.storage.local.set({
    [STORAGE_KEY]: {
      accounts: state.accounts,
      activeUserId: state.activeUserId
    }
  });
}

async function getCurrentRobloxCookie() {
  const direct = await chrome.cookies.get({
    url: ROBLOX_COOKIE_URL,
    name: ROBLOX_COOKIE_NAME
  });
  if (direct && direct.value) return direct;
  const all = await chrome.cookies.getAll({
    domain: "roblox.com",
    name: ROBLOX_COOKIE_NAME
  });
  return all.find((c) => c && c.value) || null;
}

async function clearAllRobloxSecurityCookies() {
  const all = await chrome.cookies.getAll({
    domain: "roblox.com",
    name: ROBLOX_COOKIE_NAME
  });
  for (const cookie of all) {
    const host = String(cookie.domain || "www.roblox.com").replace(/^\./, "");
    const path = cookie.path || "/";
    const scheme = cookie.secure ? "https" : "http";
    await chrome.cookies.remove({
      url: `${scheme}://${host}${path}`,
      name: ROBLOX_COOKIE_NAME,
      storeId: cookie.storeId
    });
  }
  await chrome.cookies.remove({
    url: ROBLOX_COOKIE_URL,
    name: ROBLOX_COOKIE_NAME
  });
}

// A native switch changes the session before the next page identifies its owner.
// Never attribute a cookie change to the previous page or a stale tab.
async function matchesCurrentUser(userId) {
  const response = await fetch("https://users.roblox.com/v1/users/authenticated", {
    credentials: "include",
    cache: "no-store"
  });
  return response.ok && core.normalizeUserId((await response.json()).id) === userId;
}

async function handleMessage(message) {
  switch (message.type) {
    case "SYNC_ACTIVE_USER": {
      const userId = core.normalizeUserId(message.userId);
      const state = await readState();
      if (!userId) {
        return {
          ok: true,
          accounts: core.sanitizeAccountsForPage(state.accounts, state.activeUserId)
        };
      }
      const cookie = await getCurrentRobloxCookie();
      if (!cookie || !(await matchesCurrentUser(userId)) ||
          (await getCurrentRobloxCookie())?.value !== cookie.value) {
        return { ok: false, reason: "session_changed" };
      }
      const merged = core.normalizeAccountRecord(state.accounts[userId], {
        userId,
        username: message.username,
        displayName: message.displayName,
        avatarUrl: message.avatarUrl,
        cookie: cookie.value,
        expirationDate: cookie.expirationDate,
        lastUsedAt: Date.now()
      });
      if (merged) {
        state.accounts[userId] = merged;
        state.activeUserId = userId;
        await writeState(state);
      }
      return {
        ok: true,
        accounts: core.sanitizeAccountsForPage(state.accounts, state.activeUserId)
      };
    }

    case "LIST_ACCOUNTS": {
      const state = await readState();
      return {
        ok: true,
        activeUserId: state.activeUserId,
        accounts: core.sanitizeAccountsForPage(state.accounts, state.activeUserId)
      };
    }

    case "SWITCH_ACCOUNT": {
      const targetId = core.normalizeUserId(message.userId);
      if (!targetId) {
        return { ok: false, reason: "invalid_user" };
      }
      const state = await readState();
      const target = state.accounts[targetId];
      if (!target || !target.cookie) {
        return {
          ok: false,
          reason: "no_session",
          username: target ? target.username : ""
        };
      }

      await clearAllRobloxSecurityCookies();
      const details = core.buildRobloxCookieDetails(target.cookie, target.expirationDate);
      const setResult = await chrome.cookies.set(details);
      if (!setResult) {
        return { ok: false, reason: "cookie_write_failed" };
      }

      state.activeUserId = targetId;
      state.accounts[targetId] = core.normalizeAccountRecord(target, {
        userId: targetId,
        lastUsedAt: Date.now()
      });
      await writeState(state);
      return { ok: true };
    }

    case "BEGIN_ADD_ACCOUNT": {
      const state = await readState();
      await clearAllRobloxSecurityCookies();
      state.activeUserId = "";
      await writeState(state);
      return { ok: true };
    }

    case "REMOVE_ACCOUNT": {
      const targetId = core.normalizeUserId(message.userId);
      const state = await readState();
      if (targetId && state.accounts[targetId]) {
        delete state.accounts[targetId];
        if (state.activeUserId === targetId) {
          state.activeUserId = "";
        }
        await writeState(state);
      }
      return {
        ok: true,
        accounts: core.sanitizeAccountsForPage(state.accounts, state.activeUserId)
      };
    }

    default:
      return { ok: false, reason: "unknown_message" };
  }
}

let pending = Promise.resolve();
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const senderUrl = (sender && sender.tab && sender.tab.url) || (sender && sender.url) || "";
  if (!core.isRobloxOriginUrl(senderUrl)) {
    sendResponse({ ok: false, reason: "invalid_origin" });
    return false;
  }
  if (!message || typeof message !== "object" || typeof message.type !== "string") {
    sendResponse({ ok: false, reason: "invalid_message" });
    return false;
  }
  pending = pending.then(() => handleMessage(message))
    .then((result) => sendResponse(result))
    .catch(() => sendResponse({ ok: false, reason: "request_failed" }));
  return true;
});
