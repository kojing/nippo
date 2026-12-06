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
    fetchEvents: async (date) => {
      const env = window.NippoEnv;
      const data = await window.NippoSync.loadLocal(env);
      const r = await env.outlook.fetchDates([date], data.settings);
      return window.NippoCore.buildEvents(r.byDate[date] || [], data.settings, data.learned, date);
    },
    copy: (text) => navigator.clipboard.writeText(text),
    openApp: () => chrome.tabs.create({ url: chrome.runtime.getURL("app.html") })
  };
})();
