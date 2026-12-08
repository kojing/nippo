/* 業務カウントダウン：終わった日のまとめを Confluence の Content Properties に月ごとに送る
 * キー: nippo.timer.<ユーザーキー>.<YYYY-MM>.N （大きくなったら分割） 値: { v, user, days: { 日付: まとめ } }
 * サイドパネルとバックグラウンドの両方で使う。ConfluenceのURLは日報アシスタントの設定を使う
 */
(function (g) {
  "use strict";
  const T = g.NippoTimer;
  const PREFIX = "nippo.timer.";
  const safe = (k) => String(k).replace(/[^A-Za-z0-9_-]/g, "_");

  function target(nippoSettings, timerSettings) {
    const s = nippoSettings || {};
    const base = String((timerSettings && timerSettings.cfBase) || s.confluenceBaseUrl || "").replace(/\/+$/, "");
    const pageId = String((timerSettings && timerSettings.reportPageId) || s.confluencePageId || "").trim();
    return base && pageId ? { base, pageId, shard: s.confluenceShardBytes || 30000 } : null;
  }
  function pageUrl(t) { return t ? t.base + "/pages/viewpage.action?pageId=" + encodeURIComponent(t.pageId) : ""; }

  const INDEX = PREFIX + "index";
  // state を書き換える（送れた日に印を付ける）。戻り値 { sent, months, user, dates }
  // ページのプロパティを全部は読まず、送る月と目次（nippo.timer.index）だけを読み書きする
  // opts.today：今日の途中の分も送る（{ date, c, h } は T.todayPending の結果）
  async function push(state, t, opts) {
    if (!t) return { skipped: true };
    const pend = T.pendingByMonth(state);
    const today = opts && opts.today;
    if (today) (pend[today.date.slice(0, 7)] = pend[today.date.slice(0, 7)] || {})[today.date] = today.c;
    const months = Object.keys(pend).sort();
    if (!months.length) return { sent: 0, months: [] };
    const store = new g.NippoConfluence.ConfluenceStore(t.base, t.pageId, t.shard);
    const user = await store.currentUser();
    const ukey = safe(user.key);
    let sent = 0;
    const dates = [], ats = {};
    for (const month of months) {
      const prefix = PREFIX + ukey + "." + month;
      const parts = await store.readParts(prefix);
      const cur = parts.length ? await store.readBlob(prefix, parts) : null;
      const days = Object.assign({}, cur && cur.data && cur.data.days, pend[month]);
      const w = await store.writeBlob(prefix, { v: 1, user: user.name, days }, parts);
      ats[month] = w.at;
      const ds = Object.keys(pend[month]).filter((x) => !today || x !== today.date);
      T.markSent(state, ds);
      dates.push(...ds);
      sent += Object.keys(pend[month]).length;
    }
    // 目次：だれの何月分があるか（振り返りページはこれを見て必要な月だけ読む）
    for (let tries = 0; tries < 2; tries++) {
      try {
        const parts = await store.readParts(INDEX);
        const cur = parts.length ? await store.readBlob(INDEX, parts) : null;
        const idx = (cur && cur.data) || { v: 1, users: {} };
        const u = idx.users[ukey] = idx.users[ukey] || { name: user.name, months: {} };
        u.name = user.name;
        Object.assign(u.months, ats);
        await store.writeBlob(INDEX, idx, parts);
        break;
      } catch (e) { if (e.code !== "CONFLICT" || tries) throw e; }
    }
    state.lastPush = Date.now();
    if (today) state.todayPush = { date: today.date, h: today.h };
    return { sent, months, user, dates, today: today ? { date: today.date, h: today.h } : null };
  }

  g.NippoTimerSync = { PREFIX, INDEX, target, pageUrl, push };
})(globalThis);
