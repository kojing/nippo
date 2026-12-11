/* 拡張としての実行環境（chrome API）。プレビューでは別の NippoEnv に差し替える */
(function () {
  "use strict";
  const C = window.NippoCore;
  const A = window.NippoAdapter;
  const OUTLOOK_PATTERNS = C.OUTLOOK_HOSTS.map((h) => `https://${h}/*`);
  const LOGIN_PATTERNS = C.LOGIN_HOSTS.map((h) => `https://${h}/*`);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function codedError(code, message, tab) { const e = new Error(message); e.code = code; e.tab = tab; return e; }

  function waitComplete(tabId, timeout) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (tab) => { if (done) return; done = true; chrome.tabs.onUpdated.removeListener(listener); clearTimeout(timer); resolve(tab); };
      const listener = (id, info, tab) => { if (id === tabId && info.status === "complete") finish(tab); };
      const timer = setTimeout(async () => finish(await chrome.tabs.get(tabId).catch(() => null)), timeout || 20000);
      chrome.tabs.onUpdated.addListener(listener);
      chrome.tabs.get(tabId).then((t) => { if (t.status === "complete" && !/^about:/.test(t.url)) finish(t); }).catch(() => finish(null));
    });
  }
  async function navigate(tabId, url) {
    await chrome.tabs.update(tabId, { url });
    await sleep(300);
    return waitComplete(tabId);
  }
  async function run(tabId, func, args) {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func, args: args || [] });
    return result;
  }
  async function showTab(tab) {
    if (!tab) return;
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  }

  // ================= 日報システム =================
  function originOf(url) { try { return new URL(url).origin; } catch (e) { return ""; } }

  async function nippoTab(s, active) {
    const origin = originOf(s.nippoListUrl);
    if (!origin) throw codedError("NIPPO_CONFIG", "オプションで日報システムのURLを設定してください");
    if (!(await chrome.permissions.contains({ origins: [origin + "/*"] }))) {
      throw codedError("NIPPO_PERMISSION", "日報システムへのアクセスが許可されていません。オプションで「保存」して許可してください");
    }
    const tabs = await chrome.tabs.query({ url: origin + "/*" });
    if (tabs[0]) { if (active) await showTab(tabs[0]); return tabs[0]; }
    const tab = await chrome.tabs.create({ url: s.nippoListUrl, active: !!active });
    await waitComplete(tab.id);
    return chrome.tabs.get(tab.id);
  }

  async function readUnsubmitted(s) {
    const tab = await nippoTab(s, false);
    await navigate(tab.id, s.nippoListUrl);
    const now = await chrome.tabs.get(tab.id);
    if (originOf(now.url) !== originOf(s.nippoListUrl)) {
      throw codedError("NIPPO_LOGIN", "日報システムにログインしていないようです（別のページに移動しました）", now);
    }
    const r = await run(tab.id, A.readUnsubmitted, [Object.assign(C.nippoConfig(s), { waitMs: 8000 })]);
    if (r.error) throw codedError("NIPPO_CONFIG", r.error, now);
    if (!r.found) throw codedError("NIPPO_LOGIN", "日報の一覧が見つかりません。ログインしているか、オプションの「未提出の行」を確認してください", now);
    return Object.assign(r, { tab: now });
  }

  async function fill(s, item, payload, save) {
    const tab = await nippoTab(s, false);
    const url = s.nippoFormUrl ? C.fillUrlTemplate(s.nippoFormUrl, item.date) : item.href;
    if (!url) throw codedError("NIPPO_CONFIG", "入力ページを開けません。オプションで「入力ページのURL」を設定してください");
    await navigate(tab.id, url);
    const r = await run(tab.id, A.fillForm, [C.nippoConfig(s), Object.assign({}, payload, { save })]);
    r.tab = await chrome.tabs.get(tab.id);
    return r;
  }

  async function pick(s, field, label, rowSelector) {
    const tab = await nippoTab(s, true);
    await run(tab.id, A.startPicker, [field, label, rowSelector || ""]);
    return tab;
  }

  // ================= Outlook =================
  async function detect() {
    const outlookTabs = await chrome.tabs.query({ url: OUTLOOK_PATTERNS });
    const cal = outlookTabs.find((t) => C.classifyTabUrl(t.url) === "calendar");
    if (cal) return { state: "calendar", tab: cal };
    if (outlookTabs[0]) return { state: "outlook", tab: outlookTabs[0] };
    const loginTabs = await chrome.tabs.query({ url: LOGIN_PATTERNS });
    if (loginTabs[0]) return { state: "login", tab: loginTabs[0] };
    return { state: "none", tab: null };
  }
  async function ensureOutlookTab() {
    const d = await detect();
    if (d.state === "calendar" || d.state === "outlook") return d.tab;
    if (d.state === "login") throw codedError("OUTLOOK_LOGIN", "Outlookにログインしていません", d.tab);
    const tab = await chrome.tabs.create({ url: C.calendarUrl(C.todayStr(), "day"), active: false });
    tab._created = true;   // 拡張が開いたタブ（読み終えたら閉じられるように）
    await waitComplete(tab.id);
    await sleep(800);
    const now = await chrome.tabs.get(tab.id);
    now._created = true;
    if (C.classifyTabUrl(now.url) === "login") throw codedError("OUTLOOK_LOGIN", "Outlookにログインしていません", now);
    return now;
  }
  // Outlookのタブがなければ、目立たないように最小化したウィンドウで開き、読み終えたら閉じる
  async function withOutlookTab(fn) {
    const d = await detect();
    if (d.state === "calendar" || d.state === "outlook") return fn(d.tab, false);
    if (d.state === "login") throw codedError("OUTLOOK_LOGIN", "Outlookにログインしていません", d.tab);
    const url = C.calendarUrl(C.todayStr(), "day");
    let tab, close;
    try {
      const win = await chrome.windows.create({ url, state: "minimized", focused: false });
      tab = win.tabs[0]; close = () => chrome.windows.remove(win.id).catch(() => {});
    } catch (e) {
      tab = await chrome.tabs.create({ url, active: false }); close = () => chrome.tabs.remove(tab.id).catch(() => {});
    }
    try {
      await waitComplete(tab.id);
      const now = await chrome.tabs.get(tab.id);
      if (C.classifyTabUrl(now.url) === "login") throw codedError("OUTLOOK_LOGIN", "Outlookにログインしていません", now);
      return await fn(now, true);
    } finally { await close(); }
  }
  async function loadAndScrape(tabId, url, s) {
    const tab = await navigate(tabId, url);
    if (tab && C.classifyTabUrl(tab.url) === "login") throw codedError("OUTLOOK_LOGIN", "Outlookにログインしていません", tab);
    let prev = null, stable = 0, last = { labels: [] };
    const started = Date.now();
    while (Date.now() - started < 15000) {
      await sleep(900);
      const t = await chrome.tabs.get(tabId);
      if (C.classifyTabUrl(t.url) === "login") throw codedError("OUTLOOK_LOGIN", "Outlookにログインしていません", t);
      const r = await run(tabId, C.scrapeOutlookPage, [{ extractMode: s.extractMode, customSelector: s.customSelector, readFrom: s.readFrom }]).catch(() => null);
      if (!r) continue;
      if (r.error) throw new Error(r.error);
      last = r;
      const key = r.labels.join("\n");
      stable = key === prev ? stable + 1 : 0;
      prev = key;
      if ((stable >= 2 && r.labels.length) || stable >= 4) break;
    }
    return last;
  }
  // 週ビューで読み、日付が読めない表示なら自動で1日ずつに切り替える
  async function fetchDates(dates, s, onProgress, opts) {
    const tab = await ensureOutlookTab();
    try { return await fetchDatesIn(tab, dates, s, onProgress); }
    finally { if (opts && opts.closeCreated && tab._created) await chrome.tabs.remove(tab.id).catch(() => {}); }
  }
  async function fetchDatesIn(tab, dates, s, onProgress) {
    const host = new URL(tab.url).hostname;
    const remaining = new Set(dates);
    const byDate = {};
    const dayOnly = new Set();
    const report = (current) => onProgress && onProgress({ done: dates.length - remaining.size, total: dates.length, current });
    while (remaining.size) {
      const d = [...remaining].sort()[0];
      report(d);
      if (s.fetchUnit !== "day" && !dayOnly.has(d)) {
        const r = await loadAndScrape(tab.id, C.calendarUrl(d, "week", host), s);
        const g = C.groupLabelsByDate(r.labels);
        const win = C.safeWeekWindow(d);
        if (g.unknown.length && !Object.keys(g.byDate).length) {
          [...remaining].filter((t) => t >= win.start && t <= win.end).forEach((t) => dayOnly.add(t));
          continue;
        }
        for (const t of [...remaining]) if (t >= win.start && t <= win.end) { byDate[t] = g.byDate[t] || []; remaining.delete(t); }
        for (const t in g.byDate) if (remaining.has(t)) { byDate[t] = g.byDate[t]; remaining.delete(t); }
      } else {
        const r = await loadAndScrape(tab.id, C.calendarUrl(d, "day", host), s);
        byDate[d] = r.labels;
        remaining.delete(d);
      }
    }
    report("");
    return { byDate };
  }

  // 自分の予定表だけを読む：Outlookのタブからサインイン情報を借り、calendarView を拡張から呼ぶ
  // Outlookのタブがなければ一時的に開き、読み終えたら閉じる
  function fetchOwnDay(date) {
    return withOutlookTab(async (tab, fresh) => {
      // 開いたばかりのタブは、サインイン情報が入るまで少し待つ
      let toks = [];
      const until = Date.now() + (fresh ? 25000 : 0);
      do {
        toks = (await run(tab.id, C.readOwaTokens).catch(() => null)) || [];
        if (toks.length || Date.now() >= until) break;
        await sleep(1500);
      } while (true);
      return ownDayWith(toks, date);
    });
  }
  async function ownDayWith(toks, date) {
    if (!toks.length) throw codedError("OWN_NONE", "Outlookのサインイン情報が見つかりません");
    toks.sort((a, b) => (b.calendars - a.calendars) || (a.api === "outlook" ? -1 : 1));
    let lastErr = null;
    for (const t of toks) {
      try {
        const res = await fetch(C.calendarViewUrl(t.api, date), {
          headers: { Authorization: "Bearer " + t.secret, Accept: "application/json", Prefer: 'outlook.timezone="UTC"' }
        });
        if (!res.ok) { lastErr = new Error(t.api + " " + res.status); continue; }
        const j = await res.json();
        return { items: C.itemsFromCalendarView(j.value || [], t.api, date), via: t.api };
      } catch (e) { lastErr = e; }
    }
    throw codedError("OWN_FAIL", "自分の予定表を読めませんでした（" + (lastErr ? lastErr.message : "") + "）");
  }

  window.NippoEnv = {
    store: {
      get: (k) => chrome.storage.local.get(k),
      set: (o) => chrome.storage.local.set(o),
      onChanged: (fn) => chrome.storage.onChanged.addListener((ch, area) => {
        if (area !== "local") return;
        const o = {};
        for (const k in ch) o[k] = ch[k].newValue;
        fn(o);
      })
    },
    today: () => C.todayStr(),
    nippo: { readUnsubmitted, fill, pick, showTab, open: (s) => nippoTab(s, true) },
    outlook: { detect, fetchDates, fetchOwnDay, showTab, openCalendar: () => chrome.tabs.create({ url: C.calendarUrl(C.todayStr(), "day") }) },
    confluence: (base, pageId, shard) => new window.NippoConfluence.ConfluenceStore(base, pageId, shard),
    // クリックの処理の最初に呼ぶこと（ユーザー操作の中でしか許可ダイアログを出せない）
    requestOrigins: (urls) => {
      const origins = urls.map(originOf).filter(Boolean).map((o) => o + "/*");
      if (!origins.length) return Promise.resolve(true);
      return chrome.permissions.request({ origins });
    },
    openOptions: () => chrome.runtime.openOptionsPage(),
    openApp: () => chrome.tabs.create({ url: chrome.runtime.getURL("app.html") }),
    copy: (text) => navigator.clipboard.writeText(text)
  };
})();
