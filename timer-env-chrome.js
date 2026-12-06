/* 業務カウントダウン：拡張としての実行環境。プレビューでは別の TimerEnv に差し替える */
(function () {
  "use strict";
  const T = window.NippoTimer;
  const KEY = "timer";
  window.TimerEnv = {
    demo: false,
    now: () => Date.now(),
    load: async () => T.normalize((await chrome.storage.local.get(KEY))[KEY]),
    save: (s) => chrome.storage.local.set({ [KEY]: JSON.parse(JSON.stringify(s)) }),
    onChange: (fn) => chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch[KEY]) fn(T.normalize(ch[KEY].newValue)); }),
    // 日報アシスタントの読み取り・分類をそのまま使う
    // まず自分の予定表（calendarView）から。読めないときだけ画面の表示から読む（他人の予定が混ざることがある）
    fetchEvents: async (date) => {
      const env = window.NippoEnv, C = window.NippoCore;
      const data = await window.NippoSync.loadLocal(env);
      try {
        const r = await env.outlook.fetchOwnDay(date);
        const evs = C.buildEventsFromItems(r.items, data.settings, data.learned, date);
        evs.source = "own";
        return evs;
      } catch (e) {
        if (e.code === "OUTLOOK_LOGIN") throw e;
        console.warn("自分の予定表を読めなかったので画面から読みます", e);
        const r = await env.outlook.fetchDates([date], data.settings);
        const evs = C.buildEvents(r.byDate[date] || [], data.settings, data.learned, date);
        evs.source = "screen";
        return evs;
      }
    },
    copy: (text) => navigator.clipboard.writeText(text),
    // Confluenceの送り先（日報アシスタントの設定のURL・ページID）
    target: async (s) => window.NippoTimerSync.target((await chrome.storage.local.get("settings")).settings, s.settings),
    // クリックの中で呼ぶ（Confluenceへのアクセス許可を求めてから、バックグラウンドで送る）
    pushNow: async (t) => {
      if (!t) throw new Error("日報アシスタントのオプションでConfluenceのURLとページIDを設定してください");
      const ok = await chrome.permissions.request({ origins: [new URL(t.base).origin + "/*"] });
      if (!ok) throw new Error("Confluenceへのアクセスが許可されませんでした");
      await chrome.runtime.sendMessage({ type: "archive" });
    },
    openUrl: (url) => chrome.tabs.create({ url }),
    openApp: () => chrome.tabs.create({ url: chrome.runtime.getURL("app.html") })
  };
})();
