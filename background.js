/* 業務カウントダウン：バッジ・ポモドーロの通知・離席の検出 */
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
async function archive(force) {
  if (archiving) return;
  archiving = true;
  try {
    let s = await load();
    T.housekeep(s, Date.now());
    await save(s);
    const ns = (await chrome.storage.local.get("settings")).settings;
    const t = self.NippoTimerSync.target(ns, s.settings);
    const today = T.todayPending(s, Date.now(), force);   // 今日の途中の分も、変わっていれば送る
    if (!t || (!Object.keys(T.pendingByMonth(s)).length && !today)) return;
    if (!(await chrome.permissions.contains({ origins: [new URL(t.base).origin + "/*"] }))) return;
    const copy = JSON.parse(JSON.stringify(s));
    const r = await self.NippoTimerSync.push(copy, t, { today });
    s = await load();                    // 送っている間の変更を消さない
    T.markSent(s, r.dates || []);
    if (r.today) s.todayPush = r.today;
    s.lastPush = Date.now(); s.pushError = "";
    T.housekeep(s, Date.now());
    await save(s);
  } catch (e) {
    const s = await load();
    s.pushError = e.message || String(e);
    await save(s);
  } finally { archiving = false; }
}

async function refresh(s) {
  s = s || await load();
  const now = Date.now();
  // 終業時刻・会議の開始で今の作業を止め、会議は自動で計測を始める（どちらも通知はしない）
  const cut = T.autoStop(s, now);
  const met = T.autoMeeting(s, now);
  // 会議の3分前に知らせる（会議名・場所。Zoomなどがあれば入るボタン）
  const soon = T.meetingsSoon(s, now, 3);
  soon.forEach((m) => { m.soonNotified = m.start; });
  // 開始時刻になったら「時間です」（会議も予約も）
  const starting = T.meetingsStarting(s, now);
  starting.forEach((m) => { m.nowNotified = m.start; m.soonNotified = m.start; });
  // 予約の時間になったら知らせる（始めるのは手動）
  const due = T.duePlans(s, now).filter((p) => !p.notified);
  due.forEach((p) => { p.notified = true; });
  // 終業時刻になったら知らせてチャイムを鳴らす（その日1回。終業時刻を延ばしたら、延ばした時刻でもう一度）
  const td = T.dateStr(now), tday = s.days[td];
  const endAt = tday && !(tday.leave && tday.leave.kind === "full") ? T.atMin(td, T.toMin(tday.end)) : null;
  const endNow = endAt != null && now >= endAt && now < endAt + 10 * T.MIN && tday.endNotified !== tday.end;
  if (endNow) tday.endNotified = tday.end;
  if (cut || met || soon.length || starting.length || due.length || endNow) {
    await save(s);   // 保存すると onChanged でもう一度 refresh が呼ばれる（バッジはそこで直す）
    // 会議は本文に場所、入口があれば「Zoomに入る」。同じIDなので「時間です」は3分前の通知を置き換える
    const meet = (m, title) => notify("meet:" + m.id, title + m.title, T.placeLabel(m.location), (m.joinUrl || T.urlInPlace(m.location)) ? [T.joinLabel(m.joinUrl || T.urlInPlace(m.location)) + "に入る"] : []);
    soon.forEach((m) => meet(m, "会議が始まります："));
    starting.forEach((m) => meet(m, "時間です："));
    due.forEach((p) => notify("plan:" + p.id, "時間です：" + p.name, "", ["開始する"]));
    if (endNow) { notify("end", "終業時刻です（" + tday.end + "）", "", []); if (s.settings.endChime !== false) chime(); }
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
  chrome.idle.setDetectionInterval(Math.max(60, (+s.settings.idleMin || 5) * 60));
}

// 終業のチャイム：見えないページ（offscreen）を開いて鳴らす
async function chime() {
  try {
    const has = chrome.offscreen.hasDocument ? await chrome.offscreen.hasDocument() : false;
    if (!has) await chrome.offscreen.createDocument({ url: "offscreen.html", reasons: ["AUDIO_PLAYBACK"], justification: "終業時刻のチャイム" });
    await chrome.runtime.sendMessage({ type: "chime", volume: 0.5 });
    await chrome.offscreen.closeDocument().catch(() => {});
  } catch (e) { console.warn("チャイムを鳴らせませんでした", e); }
}

function notify(id, title, message, buttons) {
  chrome.notifications.create(id, {
    type: "basic", iconUrl: "icon128.png", title, message, priority: 2, requireInteraction: true,
    buttons: (buttons || []).map((t) => ({ title: t }))
  }, () => void chrome.runtime.lastError);
}

chrome.notifications.onButtonClicked.addListener(async (id, idx) => {
  if (id.startsWith("plan:")) {
    const s = await load();
    T.startPlan(s, id.slice(5), Date.now());
    chrome.notifications.clear(id);
    await save(s);
    return;
  }
  if (id.startsWith("meet:")) {
    const s = await load();
    const m = Object.values(s.days).flatMap((d) => d.meetings).find((x) => x.id === id.slice(5));
    const u = m && (m.joinUrl || T.urlInPlace(m.location));
    if (u && /^https:\/\//.test(u)) chrome.tabs.create({ url: u });
    chrome.notifications.clear(id);
  }
});

chrome.alarms.onAlarm.addListener((a) => a.name === "archive" ? archive() : a.name === "outlook" ? outlookSync() : refresh());
chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch[KEY]) refresh(T.normalize(ch[KEY].newValue)); });

// 離席：作業中にPCから離れていたら、戻ったときにサイドパネルで聞く
chrome.idle.onStateChanged.addListener(async (state) => {
  const s = await load();
  const now = Date.now();
  if (state === "idle" || state === "locked") {
    if (T.findRunning(s) && !s.idle) {
      const back = state === "idle" ? (+s.settings.idleMin || 5) * T.MIN : 0;
      s.idle = { since: now - back };
      await save(s);
    }
  } else if (state === "active" && s.idle) {
    const a = s.idle.since;
    s.idle = null;
    if (T.findRunning(s) && now - a >= (+s.settings.idleMin || 5) * T.MIN) {
      s.pendingAway = { a, b: now };
    }
    await save(s);
  }
});

chrome.notifications.onClicked.addListener(async (id) => {
  chrome.notifications.clear(id);
  const [w] = await chrome.windows.getAll({ windowTypes: ["normal"] });
  if (w) chrome.sidePanel.open({ windowId: w.id }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg && msg.type === "archive") { archive(true).then(() => reply(true)); return true; }
  if (msg && msg.type === "openPanel") {
    chrome.sidePanel.open({ windowId: msg.windowId }).then(() => reply(true), () => reply(false));
    return true;
  }
});

chrome.commands.onCommand.addListener((cmd, tab) => {
  if (cmd === "open-timer" && tab) chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
});
