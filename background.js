import "./switcher-core.js";

const core = globalThis.RobloxExtendedSwitcherCore;
const STORAGE_KEY = "rbxExtendedAccountsV1";
const ROBLOX_COOKIE_URL = "https://www.roblox.com";
const ROBLOX_COOKIE_NAME = ".ROBLOSECURITY";

let isSwitching = false;

async function readState() {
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

async function saveOutgoingActiveCookie(state, fallbackUserId) {
  const activeId = core.normalizeUserId(fallbackUserId || state.activeUserId);
  if (!activeId) return state;
  const currentCookie = await getCurrentRobloxCookie();
  if (!currentCookie || !currentCookie.value) return state;
  const existing = state.accounts[activeId];
  if (!existing) return state;
  const updated = core.normalizeAccountRecord(existing, {
    userId: activeId,
    cookie: currentCookie.value,
    expirationDate: currentCookie.expirationDate,
    lastUsedAt: Date.now()
  });
  if (updated) {
    state.accounts[activeId] = updated;
  }
  return state;
}

chrome.cookies.onChanged.addListener(async (changeInfo) => {
  if (isSwitching || changeInfo.removed) return;
  const cookie = changeInfo.cookie;
  if (!cookie || cookie.name !== ROBLOX_COOKIE_NAME) return;
  if (!String(cookie.domain || "").endsWith("roblox.com")) return;
  if (!cookie.value) return;

  try {
    const state = await readState();
    if (!state.activeUserId || !state.accounts[state.activeUserId]) return;
    const existing = state.accounts[state.activeUserId];
    if (existing.cookie === cookie.value && existing.expirationDate === cookie.expirationDate) {
      return;
    }
    const updated = core.normalizeAccountRecord(existing, {
      userId: state.activeUserId,
      cookie: cookie.value,
      expirationDate: cookie.expirationDate,
      lastUsedAt: existing.lastUsedAt
    });
    if (updated) {
      state.accounts[state.activeUserId] = updated;
      await writeState(state);
    }
  } catch {
    // Keep background listener resilient.
  }
});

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
      const merged = core.normalizeAccountRecord(state.accounts[userId], {
        userId,
        username: message.username,
        displayName: message.displayName,
        avatarUrl: message.avatarUrl,
        cookie: cookie ? cookie.value : "",
        expirationDate: cookie ? cookie.expirationDate : null,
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
      isSwitching = true;
      try {
        const state = await readState();
        await saveOutgoingActiveCookie(state, message.currentUserId);
        const target = state.accounts[targetId];
        if (!target || !target.cookie) {
          await writeState(state);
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
      } finally {
        isSwitching = false;
      }
    }

    case "BEGIN_ADD_ACCOUNT": {
      isSwitching = true;
      try {
        const state = await readState();
        await saveOutgoingActiveCookie(state, message.currentUserId);
        await clearAllRobloxSecurityCookies();
        state.activeUserId = "";
        await writeState(state);
        return { ok: true };
      } finally {
        isSwitching = false;
      }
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
  handleMessage(message)
    .then((result) => sendResponse(result))
    .catch((err) => sendResponse({ ok: false, reason: String(err && err.message ? err.message : err) }));
  return true;
});
