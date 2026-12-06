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
    const base = String(s.confluenceBaseUrl || "").replace(/\/+$/, "");
    const pageId = String((timerSettings && timerSettings.reportPageId) || s.confluencePageId || "").trim();
    return base && pageId ? { base, pageId, shard: s.confluenceShardBytes || 30000 } : null;
  }
  function pageUrl(t) { return t ? t.base + "/pages/viewpage.action?pageId=" + encodeURIComponent(t.pageId) : ""; }

  // state を書き換える（送れた日に印を付ける）。戻り値 { sent, months, user, dates }
  async function push(state, t) {
    if (!t) return { skipped: true };
    const pend = T.pendingByMonth(state);
    const months = Object.keys(pend).sort();
    if (!months.length) return { sent: 0, months: [] };
    const store = new g.NippoConfluence.ConfluenceStore(t.base, t.pageId, t.shard);
    const user = await store.currentUser();
    let props = await store.listProps();
    let sent = 0;
    const dates = [];
    for (const month of months) {
      const prefix = PREFIX + safe(user.key) + "." + month;
      const cur = await store.readBlob(prefix, props);
      const days = Object.assign({}, cur && cur.data && cur.data.days, pend[month]);
      await store.writeBlob(prefix, { v: 1, user: user.name, days }, props);
      T.markSent(state, Object.keys(pend[month]));
      dates.push(...Object.keys(pend[month]));
      sent += Object.keys(pend[month]).length;
      props = await store.listProps();
    }
    state.lastPush = Date.now();
    return { sent, months, user, dates };
  }

  g.NippoTimerSync = { PREFIX, target, pageUrl, push };
})(globalThis);
