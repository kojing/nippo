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
        const r = await env.outlook.fetchDates([date], data.settings, null, { closeCreated: true });   // 拡張が開いたタブは閉じる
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
      // ふだんはバックグラウンドに頼む。返事がないとき（バックグラウンドが止まっているとき）は、パネルで直接送る
      let r = null;
      try { r = await chrome.runtime.sendMessage({ type: "archive" }); } catch (e) { r = null; }
      if (!r) r = await window.NippoTimerSync.archive(true);
      if (!r || !r.ok) throw new Error("送れませんでした：" + ((r && r.error) || "理由がわかりません"));
      return r;
    },
    openUrl: (url) => chrome.tabs.create({ url }),
    // 接続を確認（クリックの中で呼ぶ）：アクセス許可を求め、ログイン中のユーザーとページを読んでみる
    testConfluence: async (t) => {
      if (!t) throw new Error("ConfluenceのURLと保存先ページのIDを入れてください");
      const ok = await chrome.permissions.request({ origins: [new URL(t.base).origin + "/*"] });
      if (!ok) throw new Error("Confluenceへのアクセスが許可されませんでした");
      const get = async (path) => {
        let r;
        try { r = await fetch(t.base + path, { credentials: "include", headers: { Accept: "application/json" } }); }
        catch (e) { throw new Error("Confluenceにつながりません。URLを確認してください（" + t.base + "）"); }
        if (r.status === 401 || r.status === 403) throw new Error("Confluenceにログインしていないか、権限がありません（" + r.status + "）");
        if (r.status === 404) return null;
        if (!r.ok) throw new Error("Confluenceがエラーを返しました（" + r.status + "）");
        const ct = r.headers.get("content-type") || "";
        if (!/json/.test(ct)) throw new Error("ConfluenceのURLが違うようです（ログイン画面などが返りました）");
        return r.json();
      };
      const me = await get("/rest/api/user/current");
      if (!me || me.type === "anonymous") throw new Error("Confluenceにログインしてください");
      const page = await get("/rest/api/content/" + encodeURIComponent(t.pageId));
      if (!page) throw new Error("保存先ページが見つかりません。ページIDを確認してください（" + t.pageId + "）");
      return { user: me.displayName || me.username || "", page: page.title || "" };
    },
    openApp: () => chrome.tabs.create({ url: chrome.runtime.getURL("app.html") })
  };
})();
