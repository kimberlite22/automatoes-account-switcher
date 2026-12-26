(function () {
  "use strict";

  const core = globalThis.RobloxExtendedSwitcherCore;
  if (!core) return;

  const DIALOG_SELECTOR = '[role="dialog"][data-testid="fui-base-sheet-content"]';
  const LOGIN_SECTION_SELECTOR = ".account-switcher-section";
  const LIST_SELECTOR = "ul.foundation-web-list";
  const LIMIT_SELECTOR = '[data-testid="account-switcher-account-limit"]';
  const ATTR_EXT_ROW = "data-rbx-ext-row";
  const ATTR_EXT_USERID = "data-rbx-ext-userid";
  const ATTR_EXT_SEARCH = "data-rbx-ext-search";
  const ATTR_EXT_ADD_WRAP = "data-rbx-ext-add-wrap";
  const ATTR_EXT_HIDDEN = "data-rbx-ext-hidden";
  const ATTR_EXT_BOUND = "data-rbx-ext-bound";

  let cachedAccounts = [];
  let currentActiveUser = null;
  let updatingDom = false;
  let scanScheduled = false;

  function sendBg(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, reason: chrome.runtime.lastError.message });
            return;
          }
          resolve(response || { ok: false, reason: "empty_response" });
        });
      } catch (err) {
        resolve({ ok: false, reason: String(err) });
      }
    });
  }

  function readActiveUserFromDom() {
    const meta = document.querySelector('meta[name="user-data"]');
    if (!meta) return null;
    const userId = core.normalizeUserId(meta.getAttribute("data-userid"));
    const username = core.normalizeUsername(meta.getAttribute("data-name") || "");
    const displayName = (meta.getAttribute("data-displayname") || "").trim() || username;
    if (!userId || !username) return null;

    let avatarUrl = "";
    const imgs = document.querySelectorAll('img[src*="AvatarHeadshot"]');
    for (const img of imgs) {
      const link = img.closest("a");
      if (link && (link.href.includes(`/users/${userId}/`) || link.href.includes("/users/profile"))) {
        avatarUrl = img.src;
        break;
      }
    }
    if (!avatarUrl && imgs.length > 0) {
      avatarUrl = imgs[0].src || "";
    }

    return { userId, username, displayName, avatarUrl };
  }

  async function fetchAvatarHeadshot(userId) {
    try {
      const resp = await fetch(
        `https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${encodeURIComponent(userId)}&size=60x60&format=Webp&isCircular=false`,
        { credentials: "omit" }
      );
      if (!resp.ok) return "";
      const json = await resp.json();
      const first = json && Array.isArray(json.data) ? json.data[0] : null;
      return first && typeof first.imageUrl === "string" && first.imageUrl.startsWith("https://")
        ? first.imageUrl
        : "";
    } catch {
      return "";
    }
  }

  async function syncActiveUser() {
    const user = readActiveUserFromDom();
    currentActiveUser = user;
    if (user && !user.avatarUrl) {
      user.avatarUrl = await fetchAvatarHeadshot(user.userId);
    }
    const resp = await sendBg(
      user
        ? {
            type: "SYNC_ACTIVE_USER",
            userId: user.userId,
            username: user.username,
            displayName: user.displayName,
            avatarUrl: user.avatarUrl
          }
        : { type: "LIST_ACCOUNTS" }
    );
    if (resp && resp.ok && Array.isArray(resp.accounts)) {
      cachedAccounts = resp.accounts;
    }
    scheduleEnhance();
  }

  function isSwitchAccountsContainer(container) {
    if (!container || !(container instanceof Element)) return false;
    const list = container.querySelector(LIST_SELECTOR);
    if (!list) return false;
    if (container.matches(LOGIN_SECTION_SELECTOR)) return true;
    if (container.querySelector(LIMIT_SELECTOR)) return true;
    const heading = container.querySelector("h1, h2, h3");
    if (heading && /switch\s+accounts/i.test(heading.textContent || "")) return true;
    const rows = list.querySelectorAll(":scope > li");
    for (const row of rows) {
      if (extractUsernameFromRow(row)) return true;
    }
    return false;
  }

  function createStateLayer() {
    const layer = document.createElement("div");
    layer.setAttribute("aria-hidden", "true");
    layer.setAttribute("data-testid", "foundation-web-state-layer");
    layer.className =
      "absolute inset-[0] transition-colors group-hover/interactable:bg-[var(--color-state-hover)] group-active/interactable:bg-[var(--color-state-press)] group-disabled/interactable:bg-none";
    return layer;
  }

  function createAvatarNode(account) {
    const col = document.createElement("div");
    col.className = "flex flex-col padding-y-large justify-center";

    const span = document.createElement("span");
    span.className = "thumbnail-2d-container !size-1000 grow-0 shrink-0 basis-auto radius-circle clip rbx-ext-avatar";

    if (account.avatarUrl) {
      const img = document.createElement("img");
      img.src = account.avatarUrl;
      img.alt = "";
      span.appendChild(img);
    } else {
      const fallback = document.createElement("span");
      fallback.className = "rbx-ext-avatar-fallback content-emphasis text-label-medium";
      fallback.textContent = (account.displayName || account.username || "?").slice(0, 1).toUpperCase();
      span.appendChild(fallback);
    }

    col.appendChild(span);
    return col;
  }

  function createAccountRow(account, container) {
    const li = document.createElement("li");
    li.style.listStyle = "none";
    li.setAttribute(ATTR_EXT_ROW, "1");
    li.setAttribute(ATTR_EXT_USERID, account.userId);
    li.setAttribute("data-rbx-ext-search-text", `${account.displayName} ${account.username}`.toLowerCase());
    if (account.isActive) {
      li.setAttribute("aria-current", "true");
    }

    const button = document.createElement("button");
    button.type = "button";
    button.className =
      "bg-none width-full flex gap-medium stroke-none foundation-web-list-item padding-y-none padding-x-xlarge relative clip group/interactable focus-visible:outline-focus disabled:outline-none cursor-pointer rbx-ext-row-btn";

    button.appendChild(createStateLayer());
    button.appendChild(createAvatarNode(account));

    const body = document.createElement("div");
    body.className = "flex fill clip-x padding-y-large gap-x-medium relative";

    const textCol = document.createElement("div");
    textCol.className = "flex flex-col fill clip-x justify-center";

    const displayEl = document.createElement("div");
    displayEl.className = "content-emphasis text-align-x-start text-title-medium";
    displayEl.textContent = account.displayName || account.username;

    const userEl = document.createElement("div");
    userEl.className = "content-default text-align-x-start text-truncate-split text-no-wrap text-body-medium";
    userEl.textContent = account.username ? `@${account.username}` : `User ${account.userId}`;

    textCol.appendChild(displayEl);
    textCol.appendChild(userEl);
    body.appendChild(textCol);

    const rightCol = document.createElement("div");
    rightCol.className = "flex flex-col justify-center";

    const rightInner = document.createElement("div");
    rightInner.className = "flex items-center gap-xsmall";

    if (account.isActive) {
      const check = document.createElement("span");
      check.setAttribute("aria-hidden", "true");
      check.setAttribute("data-testid", "foundation-web-icon");
      check.className =
        "grow-0 shrink-0 basis-auto icon icon-filled-circle-check size-[var(--icon-size-large)] content-emphasis";
      rightInner.appendChild(check);
    } else {
      const removeBtn = document.createElement("span");
      removeBtn.setAttribute("role", "button");
      removeBtn.setAttribute("tabindex", "0");
      removeBtn.setAttribute("aria-label", `Remove ${account.username || account.displayName}`);
      removeBtn.setAttribute("title", "Remove saved account");
      removeBtn.className =
        "rbx-ext-remove-btn foundation-web-icon-button flex items-center justify-center size-800 radius-medium content-default";
      const xIcon = document.createElement("span");
      xIcon.className = "icon icon-regular-x size-500";
      removeBtn.appendChild(xIcon);

      const handleRemove = async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const resp = await sendBg({ type: "REMOVE_ACCOUNT", userId: account.userId });
        if (resp && resp.ok && Array.isArray(resp.accounts)) {
          cachedAccounts = resp.accounts;
          enhanceContainer(container);
        }
      };
      removeBtn.addEventListener("click", handleRemove);
      removeBtn.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          handleRemove(ev);
        }
      });
      rightInner.appendChild(removeBtn);
    }

    rightCol.appendChild(rightInner);
    body.appendChild(rightCol);
    button.appendChild(body);

    button.addEventListener("click", async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (account.isActive) {
        const closeBtn = container.querySelector('button[aria-label="Close"]');
        if (closeBtn) closeBtn.click();
        return;
      }
      button.disabled = true;
      li.classList.add("rbx-ext-switching");
      const resp = await sendBg({
        type: "SWITCH_ACCOUNT",
        userId: account.userId
      });
      if (resp && resp.ok) {
        if (location.pathname.startsWith("/login")) {
          location.assign("https://www.roblox.com/home");
        } else {
          location.reload();
        }
        return;
      }
      button.disabled = false;
      li.classList.remove("rbx-ext-switching");
      userEl.textContent = "Session expired. Click Add an account to sign in again.";
      userEl.classList.add("rbx-ext-error-text");
    });

    li.appendChild(button);
    return li;
  }

  async function handleAddAccountFlow() {
    const resp = await sendBg({
      type: "BEGIN_ADD_ACCOUNT"
    });
    if (!resp || !resp.ok) return;
    location.assign("https://www.roblox.com/login");
  }

  function findNativeAddButton(container) {
    // The native footer label follows the account language.
    const footer = container.querySelector(
      ":scope > .padding-xlarge:not([data-rbx-ext-add-wrap]) > button.foundation-web-button"
    );
    if (footer) return footer;
    const buttons = container.querySelectorAll("button");
    for (const btn of buttons) {
      if (btn.closest(`[${ATTR_EXT_ADD_WRAP}]`)) continue;
      if (/^add\s+an\s+account$/i.test((btn.textContent || "").trim())) {
        return btn;
      }
    }
    return null;
  }

  function ensureAddAccountButton(container, nativeCount) {
    const nativeBtn = findNativeAddButton(container);
    const existingWrap = container.querySelector(`[${ATTR_EXT_ADD_WRAP}]`);

    if (nativeBtn && nativeCount < core.NATIVE_ROBLOX_LIMIT && !nativeBtn.disabled) {
      if (existingWrap) existingWrap.remove();
      return;
    }

    if (nativeBtn) {
      if (existingWrap) existingWrap.remove();
      nativeBtn.disabled = false;
      if (!nativeBtn.hasAttribute(ATTR_EXT_BOUND)) {
        nativeBtn.setAttribute(ATTR_EXT_BOUND, "1");
        nativeBtn.addEventListener(
          "click",
          (ev) => {
            const liveNativeCount = getNativeRows(container).length;
            if (liveNativeCount >= core.NATIVE_ROBLOX_LIMIT) {
              ev.preventDefault();
              ev.stopImmediatePropagation();
              handleAddAccountFlow();
            }
          },
          true
        );
      }
      return;
    }

    if (existingWrap) return;

    const wrap = document.createElement("div");
    wrap.className = "flex flex-col padding-xlarge";
    wrap.setAttribute(ATTR_EXT_ADD_WRAP, "1");

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className =
      "foundation-web-button relative clip group/interactable focus-visible:outline-focus disabled:outline-none cursor-pointer flex items-center justify-center stroke-none padding-y-none select-none radius-medium text-label-medium height-1000 padding-x-medium bg-action-standard content-action-standard width-full";
    btn.style.textDecoration = "none";

    btn.appendChild(createStateLayer());

    const outerSpan = document.createElement("span");
    outerSpan.className = "flex items-center min-width-0 gap-small";
    const innerSpan = document.createElement("span");
    innerSpan.className = "padding-y-xsmall text-truncate-end text-no-wrap";
    innerSpan.textContent = "Add an account";
    outerSpan.appendChild(innerSpan);
    btn.appendChild(outerSpan);

    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      btn.disabled = true;
      handleAddAccountFlow();
    });

    wrap.appendChild(btn);
    container.appendChild(wrap);
  }

  function getNativeRows(container) {
    const list = container.querySelector(LIST_SELECTOR);
    if (!list) return [];
    return [...list.querySelectorAll(`:scope > li:not([${ATTR_EXT_ROW}])`)];
  }

  function extractUsernameFromRow(li) {
    if (!li) return "";
    for (const el of li.querySelectorAll("div, span")) {
      if (el.children.length > 0) continue;
      const candidate = core.extractNativeUsernameFromText(el.textContent || "");
      if (candidate) return candidate;
    }
    return core.extractNativeUsernameFromText(li.textContent || "");
  }

  function applySearchFilter(container, query) {
    const list = container.querySelector(LIST_SELECTOR);
    if (!list) return;
    for (const li of list.querySelectorAll(":scope > li")) {
      const username = extractUsernameFromRow(li);
      const displayEl = li.querySelector(".text-title-medium");
      const displayName = displayEl ? (displayEl.textContent || "").trim() : (li.textContent || "");
      const visible = core.filterMatchesQuery(displayName, username, query);
      if (visible) {
        li.removeAttribute(ATTR_EXT_HIDDEN);
      } else {
        li.setAttribute(ATTR_EXT_HIDDEN, "1");
      }
    }
  }

  function ensureSearchBox(container, totalCount) {
    const list = container.querySelector(LIST_SELECTOR);
    if (!list) return;
    const existing = container.querySelector(`[${ATTR_EXT_SEARCH}]`);

    if (!core.shouldShowSearch(totalCount)) {
      if (existing) {
        existing.remove();
        applySearchFilter(container, "");
      }
      return;
    }

    if (existing) {
      const input = existing.querySelector("input");
      if (input && input.value) {
        applySearchFilter(container, input.value);
      }
      return;
    }

    const wrap = document.createElement("div");
    wrap.setAttribute(ATTR_EXT_SEARCH, "1");
    wrap.className = "rbx-ext-search-wrap padding-x-xlarge padding-y-small";

    const input = document.createElement("input");
    input.type = "search";
    input.placeholder = "Search accounts";
    input.setAttribute("aria-label", "Search accounts");
    input.className = "rbx-ext-search-input width-full text-body-medium content-emphasis radius-medium";
    input.addEventListener("input", () => {
      applySearchFilter(container, input.value);
    });

    wrap.appendChild(input);
    list.parentElement.insertBefore(wrap, list);
  }

  function enhanceContainer(container) {
    if (updatingDom) return;
    if (!isSwitchAccountsContainer(container)) return;
    const list = container.querySelector(LIST_SELECTOR);
    if (!list) return;

    updatingDom = true;
    try {
      const limitBanner = container.querySelector(LIMIT_SELECTOR);
      if (limitBanner) {
        limitBanner.setAttribute(ATTR_EXT_HIDDEN, "1");
      }

      const nativeRows = getNativeRows(container);
      const nativeUsernames = nativeRows
        .map((li) => extractUsernameFromRow(li))
        .filter(Boolean);

      const activeId = currentActiveUser ? currentActiveUser.userId : "";
      const { extras, nativeCount, totalCount } = core.mergeAccountsIntoNativeList(
        nativeUsernames,
        cachedAccounts,
        activeId
      );

      for (const oldRow of list.querySelectorAll(`:scope > li[${ATTR_EXT_ROW}]`)) {
        oldRow.remove();
      }
      for (const account of extras) {
        list.appendChild(createAccountRow(account, container));
      }

      ensureSearchBox(container, totalCount);
      ensureAddAccountButton(container, nativeCount);
    } finally {
      updatingDom = false;
    }
  }

  function scanAndEnhance() {
    scanScheduled = false;
    const candidates = [
      ...document.querySelectorAll(DIALOG_SELECTOR),
      ...document.querySelectorAll(LOGIN_SECTION_SELECTOR)
    ];
    for (const container of candidates) {
      enhanceContainer(container);
    }
  }

  function scheduleEnhance() {
    if (scanScheduled) return;
    scanScheduled = true;
    queueMicrotask(scanAndEnhance);
  }

  async function refreshAndEnhance() {
    const resp = await sendBg({ type: "LIST_ACCOUNTS" });
    if (resp && resp.ok && Array.isArray(resp.accounts)) {
      cachedAccounts = resp.accounts;
    }
    scheduleEnhance();
  }

  const observer = new MutationObserver((mutations) => {
    if (updatingDom) return;
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (
          node.matches(LIST_SELECTOR) ||
          node.matches(LIMIT_SELECTOR) ||
          (node.matches("li") && !node.hasAttribute(ATTR_EXT_ROW) && node.parentElement?.matches(LIST_SELECTOR)) ||
          node.matches(DIALOG_SELECTOR) ||
          node.matches(LOGIN_SECTION_SELECTOR) ||
          node.querySelector(DIALOG_SELECTOR) ||
          node.querySelector(LOGIN_SECTION_SELECTOR) ||
          node.querySelector(LIST_SELECTOR)
        ) {
          refreshAndEnhance();
          return;
        }
      }
    }
  });

  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }

  syncActiveUser();
})();
