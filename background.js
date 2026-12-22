/* 業務カウントダウン：バッジ・会議の自動開始・Outlookの同期・保管（通知はしない） */
self.window = self;   // 日報アシスタントの共通コードは window を前提にしている
importScripts("core.js", "nippo-adapter.js", "confluence.js", "sync.js", "env-chrome.js", "timer-core.js", "timer-sync.js");
const T = self.NippoTimer;
const KEY = "timer";

async function load() { const g = await chrome.storage.local.get(KEY); return T.normalize(g[KEY]); }
async function save(s) { T.mergeAdjacent(s); await chrome.storage.local.set({ [KEY]: s }); }   // 同じ内容の記録が続いたら1つに

// 拡張アイコンを押すとサイドパネルが開く
function setup() {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  chrome.alarms.create("tick", { periodInMinutes: 1 });
  chrome.alarms.create("archive", { periodInMinutes: 60, delayInMinutes: 1 });
  chrome.alarms.create("outlook", { periodInMinutes: 5, delayInMinutes: 1 });   // 設定の間隔（15分など）が来たかを5分ごとに確かめる
}

// Outlookと定期的に同期：自分の予定表だけを読み、いま以降の予定を入れ直す
// Outlookのタブがなければ最小化したウィンドウで一時的に開き、読み終えたら閉じる（画面から読むやり方は使わない）
let outlookBusy = false;
async function outlookSync() {
  if (outlookBusy) return;
  let s = await load();
  const every = +s.settings.outlookEvery || 0;
  const now = Date.now();
  if (!every || (s.outlookTry && now - s.outlookTry < (every - 1) * T.MIN)) return;
  const date = T.dateStr(now), d = T.day(s, date);
  const m = T.minOfDay(now);
  if ((d.leave && d.leave.kind === "full") || m < T.toMin(d.start) - 60 || m > T.toMin(d.end)) return;   // 勤務時間の前後だけ
  outlookBusy = true;
  try {
    s.outlookTry = now; await save(s);
    const env = self.NippoEnv, C = self.NippoCore;
    const data = await self.NippoSync.loadLocal(env);
    const r = await env.outlook.fetchOwnDay(date);
    const evs = C.buildEventsFromItems(r.items, data.settings, data.learned, date);
    evs.source = "own";
    s = await load();                    // 読んでいる間の変更を消さない
    const res = T.applyOutlook(s, date, evs, Date.now());
    s.outlookNote = { at: Date.now(), text: res.text, changed: res.changedAny };
    await save(s);
  } catch (e) {
    console.warn("Outlookと同期できませんでした", e);
  } finally { outlookBusy = false; }
}
chrome.runtime.onInstalled.addListener(setup);
chrome.runtime.onStartup.addListener(setup);

// 終わった日をまとめ、14日より前の細かい記録を消し、まとめをConfluenceに送る
let archiving = false;
// 戻り値：{ ok, sent, reason?, error? }（「いま送る」で結果を画面に出すため）
async function archive(force) {
  if (archiving) return { ok: false, reason: "busy", error: "いま送っているところです。少し待ってからもう一度押してください" };
  archiving = true;
  try {
    let s = await load();
    T.housekeep(s, Date.now());
    await save(s);
    const ns = (await chrome.storage.local.get("settings")).settings;
    const t = self.NippoTimerSync.target(ns, s.settings);
    if (!t) return { ok: false, reason: "target", error: "送り先が未設定です（ConfluenceのURLと保存先ページのIDを入れてください）" };
    const today = T.todayPending(s, Date.now(), force);   // 今日の途中の分も、変わっていれば送る
    if (!Object.keys(T.pendingByMonth(s)).length && !today) return { ok: true, sent: 0, reason: "nothing" };
    if (!(await chrome.permissions.contains({ origins: [new URL(t.base).origin + "/*"] }))) return { ok: false, reason: "permission", error: "Confluenceへのアクセスが許可されていません（「接続を確認」を押して許可してください）" };
    const copy = JSON.parse(JSON.stringify(s));
    const r = await self.NippoTimerSync.push(copy, t, { today });
    s = await load();                    // 送っている間の変更を消さない
    T.markSent(s, r.dates || []);
    if (r.today) s.todayPush = r.today;
    s.lastPush = Date.now(); s.pushError = "";
    T.housekeep(s, Date.now());
    await save(s);
    return { ok: true, sent: r.sent || 0 };
  } catch (e) {
    const s = await load();
    s.pushError = e.message || String(e);
    await save(s);
    console.warn("Confluenceに送れませんでした", e);
    return { ok: false, reason: "error", error: s.pushError };
  } finally { archiving = false; }
}

async function refresh(s) {
  s = s || await load();
  const now = Date.now();
  // 終業時刻・会議の開始で今の作業を止め、会議は自動で計測を始める（どちらも通知はしない）
  const cut = T.autoStop(s, now);
  const met = T.autoMeeting(s, now);
  if (cut || met) {
    await save(s);   // 保存すると onChanged でもう一度 refresh が呼ばれる（バッジはそこで直す）
    return;
  }
  const date = T.dateStr(now);
  const d = s.days[date];
  const run = T.findRunning(s);
  if (!d) {
    await chrome.action.setBadgeText({ text: run ? "●" : "" });
  } else {
    const sm = T.summary(s, date, now);
    const text = sm.afterEnd ? (run ? "超過" : "") : T.dur(sm.usable);
    await chrome.action.setBadgeText({ text });
    const color = !run && !sm.afterEnd && !sm.beforeStart ? "#d9822b" : sm.afterEnd ? "#888888" : "#1f5fbf";
    await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setTitle({ title: run ? "作業中：" + run.entry.name : "作業が止まっています" });
  }
}

chrome.alarms.onAlarm.addListener((a) => a.name === "archive" ? archive() : a.name === "outlook" ? outlookSync() : refresh());
chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch[KEY]) refresh(T.normalize(ch[KEY].newValue)); });

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg && msg.type === "archive") { archive(true).then((r) => reply(r), (e) => reply({ ok: false, error: e.message || String(e) })); return true; }
  if (msg && msg.type === "openPanel") {
    chrome.sidePanel.open({ windowId: msg.windowId }).then(() => reply(true), () => reply(false));
    return true;
  }
});

chrome.commands.onCommand.addListener((cmd, tab) => {
  if (cmd === "open-timer" && tab) chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
});
