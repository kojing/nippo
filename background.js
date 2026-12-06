/* 業務カウントダウン：バッジ・ポモドーロの通知・離席の検出 */
importScripts("timer-core.js");
const T = self.NippoTimer;
const KEY = "timer";

async function load() { const g = await chrome.storage.local.get(KEY); return T.normalize(g[KEY]); }
async function save(s) { await chrome.storage.local.set({ [KEY]: s }); }

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  chrome.alarms.create("tick", { periodInMinutes: 1 });
});
chrome.runtime.onStartup.addListener(() => chrome.alarms.create("tick", { periodInMinutes: 1 }));

async function refresh(s) {
  s = s || await load();
  const now = Date.now();
  const date = T.dateStr(now);
  const d = s.days[date];
  const run = T.findRunning(s);
  if (!d || !d.confirmed) {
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
  // ポモドーロの区切り
  if (s.pomo && (s.pomo.phase === "focus" || s.pomo.phase === "rest")) {
    if (s.pomo.end <= now + 500) await pomoDone(s);
    else chrome.alarms.create("pomo", { when: s.pomo.end });
  }
}

async function pomoDone(s) {
  if (s.pomo.phase === "focus") {
    s.pomo.phase = "focusDone";
    notify("pomo", s.settings.focusMin + "分たちました", "ひと息つきますか？", ["休憩する", "続ける"]);
  } else {
    s.pomo.phase = "restDone";
    notify("pomo", "休憩おわり", "作業に戻りますか？", ["再開する"]);
  }
  await save(s);
}
function notify(id, title, message, buttons) {
  chrome.notifications.create(id, {
    type: "basic", iconUrl: "icon128.png", title, message, priority: 2, requireInteraction: true,
    buttons: (buttons || []).map((t) => ({ title: t }))
  }, () => void chrome.runtime.lastError);
}

chrome.notifications.onButtonClicked.addListener(async (id, idx) => {
  if (id !== "pomo") return;
  const s = await load();
  const now = Date.now();
  if (s.pomo && s.pomo.phase === "focusDone") {
    const run = T.findRunning(s);
    if (idx === 0) T.start(s, { id: null, name: "休憩", kind: "break" }, now, { resumeId: run && run.entry.taskId });
    else s.pomo = { phase: "focus", end: now + s.settings.focusMin * T.MIN, taskId: s.pomo.taskId };
  } else if (s.pomo && s.pomo.phase === "restDone") {
    const t = s.tasks.find((x) => x.id === s.pomo.taskId);
    if (t) T.start(s, t, now); else { T.stop(s, now); s.pomo = null; }
  }
  chrome.notifications.clear(id);
  await save(s);
});

chrome.alarms.onAlarm.addListener(() => refresh());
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
      notify("away", T.clock(a) + "〜" + T.clock(now) + " は離席でしたか？", "サイドパネルで選べます");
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
  if (msg && msg.type === "openPanel") {
    chrome.sidePanel.open({ windowId: msg.windowId }).then(() => reply(true), () => reply(false));
    return true;
  }
});

chrome.commands.onCommand.addListener((cmd, tab) => {
  if (cmd === "open-timer" && tab) chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
});
