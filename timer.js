/* 業務カウントダウン：サイドパネルの画面 */
(async function () {
  "use strict";
  const T = window.NippoTimer;
  const env = window.TimerEnv;
  const $ = (id) => document.getElementById(id);
  const el = (tag, attrs, kids) => {
    const n = document.createElement(tag);
    for (const k in attrs || {}) {
      if (k === "class") n.className = attrs[k];
      else if (k === "text") n.textContent = attrs[k];
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach((c) => c && n.append(c));
    return n;
  };

  let S = await env.load();
  let sheetCtx = null;
  const today = () => T.dateStr(env.now());

  async function mut(fn) {
    fn(S);
    render();
    if (sheetCtx) refreshSheet();
    await env.save(S);
  }
  env.onChange((s) => { S = s; render(); if (sheetCtx) refreshSheet(); });

  // ---------- 勤務時間 ----------
  function roundNow(step) { const m = T.minOfDay(env.now()); return T.fromMin(Math.round(m / step) * step); }
  function addMin(hhmm, d) { return T.fromMin(Math.max(0, Math.min(24 * 60 - 5, T.toMin(hhmm) + d))); }
  function renderHours(d) {
    const st = S.settings;
    $("hsStart").value = d.start; $("hsEnd").value = d.end;
    $("hsLunch").checked = !!d.lunch;
    $("hsLunchS").value = d.lunch ? d.lunch.start : st.lunchStart;
    $("hsLunchE").value = d.lunch ? d.lunch.end : st.lunchEnd;
    const chips = (box, items) => { box.replaceChildren(...items.map(([t, fn]) => el("button", { type: "button", text: t, onclick: fn }))); };
    chips($("hsStartChips"), [
      ["いま " + roundNow(5), () => setDay({ start: roundNow(5) })],
      ["いつも " + st.start, () => setDay({ start: st.start })]
    ]);
    chips($("hsEndChips"), [
      ["−15分", () => setDay({ end: addMin(d.end, -15) })],
      ["+15分", () => setDay({ end: addMin(d.end, 15) })],
      ["−1h", () => setDay({ end: addMin(st.end, -60) })],
      ["いつも " + st.end, () => setDay({ end: st.end })],
      ["+1h", () => setDay({ end: addMin(st.end, 60) })],
      ["+2h", () => setDay({ end: addMin(st.end, 120) })]
    ]);
  }
  function setDay(patch) { mut((s) => Object.assign(T.day(s, today()), patch)); }
  $("hsStart").onchange = (e) => e.target.value && setDay({ start: e.target.value });
  $("hsEnd").onchange = (e) => e.target.value && setDay({ end: e.target.value });
  const lunchChange = () => setDay({ lunch: $("hsLunch").checked ? { start: $("hsLunchS").value, end: $("hsLunchE").value } : null });
  $("hsLunch").onchange = lunchChange; $("hsLunchS").onchange = lunchChange; $("hsLunchE").onchange = lunchChange;
  $("hsOk").onclick = () => { setDay({ confirmed: true }); $("hoursCard").hidden = true; autoOutlook(); };
  $("hHours").onclick = () => { $("hoursCard").hidden = !$("hoursCard").hidden; };

  // ---------- 作業 ----------
  function startTask(t) { mut((s) => T.start(s, t, env.now())); }
  $("nStop").onclick = () => mut((s) => T.stop(s, env.now()));
  function startBreak() {
    const run = T.findRunning(S);
    if (run && run.entry.kind === "break") return;
    mut((s) => T.start(s, { id: null, name: "休憩", kind: "break" }, env.now(), { resumeId: run && run.entry.taskId }));
  }
  // ---------- 作業のプルダウン（選ぶ・自由入力・候補を消す） ----------
  const pick = $("pick"), list = $("pickList");
  let hi = 0, armed = null;
  function options() {
    const q = pick.value.trim().toLowerCase();
    const sm = T.summary(S, today(), env.now());
    const spent = new Map(sm.items.map((x) => [x.name, x.minutes]));
    const run = T.findRunning(S);
    const opts = T.sortedTasks(S).filter((t) => !q || t.name.toLowerCase().includes(q))
      .map((t) => ({ t, spent: spent.get(t.name) || 0, on: !!(run && run.entry.taskId === t.id) }));
    if (q && !S.tasks.some((t) => t.name.toLowerCase() === q)) opts.push({ create: pick.value.trim() });
    if (!q || "休憩".includes(q)) opts.push({ brk: true, on: !!(run && run.entry.kind === "break") });
    return opts;
  }
  function openList() {
    const opts = options();
    hi = Math.min(hi, Math.max(0, opts.length - 1));
    list.replaceChildren(...(opts.length ? opts.map((o, i) => {
      const down = (e) => { e.preventDefault(); choose(o); };
      if (o.create) return el("li", { class: "opt create" + (i === hi ? " hi" : ""), role: "option", onmousedown: down }, [el("span", { class: "nm", text: "「" + o.create + "」を始める" })]);
      if (o.brk) return el("li", { class: "opt brk" + (i === hi ? " hi" : "") + (o.on ? " on" : ""), role: "option", onmousedown: down }, [el("span", { class: "nm", text: "休憩" }), el("span", { class: "sp", text: o.on ? "休憩中" : "" })]);
      const isArmed = armed === o.t.id;
      return el("li", { class: "opt" + (i === hi ? " hi" : "") + (o.on ? " on" : "") + (o.t.kind === "misc" ? " misc" : ""), role: "option", onmousedown: down }, [
        el("span", { class: "nm", text: o.t.name }),
        el("span", { class: "sp", text: o.on ? "計測中" : (o.spent ? T.dur(o.spent) : "") }),
        el("button", { type: "button", class: "del" + (isArmed ? " armed" : ""), text: isArmed ? "消す" : "×", "aria-label": "候補から消す",
          onmousedown: (e) => { e.preventDefault(); e.stopPropagation(); removeTask(o.t.id); } })
      ]);
    }) : [el("li", { class: "opt empty", text: "作業名を入れてEnterで始めます" })]));
    list.hidden = false;
    pick.setAttribute("aria-expanded", "true");
  }
  function closeList() { list.hidden = true; armed = null; pick.setAttribute("aria-expanded", "false"); }
  function choose(o) {
    if (o.brk) startBreak();
    else if (o.create) mut((s) => T.start(s, T.addTask(s, o.create), env.now()));
    else if (!o.on) startTask(o.t);
    pick.value = ""; hi = 0; closeList(); pick.blur();
  }
  // ×を押すと「消す」に変わり、もう一度押すと候補から消す（ログは残る）
  function removeTask(id) {
    if (armed !== id) { armed = id; openList(); return; }
    armed = null;
    mut((s) => { s.tasks = s.tasks.filter((x) => x.id !== id); });
    openList();
  }
  pick.addEventListener("focus", () => { hi = 0; openList(); });
  pick.addEventListener("input", () => { hi = 0; armed = null; openList(); });
  pick.addEventListener("blur", () => setTimeout(closeList, 120));
  pick.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    const opts = options();
    if (e.key === "ArrowDown") { e.preventDefault(); hi = Math.min(opts.length - 1, hi + 1); openList(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); hi = Math.max(0, hi - 1); openList(); }
    else if (e.key === "Enter") { e.preventDefault(); const o = opts[hi]; if (o) choose(o); }
    else if (e.key === "Escape") { closeList(); pick.blur(); }
  });
  $("pickToggle").onmousedown = (e) => { e.preventDefault(); if (list.hidden) pick.focus(); else { closeList(); pick.blur(); } };

  function renderTasks() {
    const run = T.findRunning(S);
    $("picker").classList.toggle("brk", !!(run && run.entry.kind === "break"));
    if (!list.hidden) openList();
  }

  // ---------- 画面全体 ----------
  function render() {
    const now = env.now();
    const date = today();
    const d = T.day(S, date);
    $("hDate").textContent = T.dateLabel(date);
    $("hHours").textContent = d.start + "–" + d.end + (d.lunch ? "" : "（昼休みなし）") + " ✎";
    if (!d.confirmed && !T.findRunning(S)) $("hoursCard").hidden = false;
    if (!$("hoursCard").hidden) renderHours(d);

    const sm = T.summary(S, date, now);
    $("mUsable").textContent = T.dur(sm.usable);
    $("hero").classList.toggle("over", sm.afterEnd);
    const sub = [sm.afterEnd ? "終業時刻を過ぎました" : d.end + " まで " + T.dur(sm.untilEnd)];
    if (sm.next) sub.push("次 " + sm.next.start + " " + sm.next.title);
    $("mSub").textContent = sub.join("・");

    renderPrompts();
    renderNow();
    renderTasks();
    renderTimeline(sm);
    renderLog(sm);
    const t = sm.totals;
    $("tlStats").textContent = "実働 " + T.dur(sm.worked) + (t.gap ? "・未入力 " + T.dur(t.gap) : "") + (t.misc ? "・雑務 " + T.dur(t.misc) : "") + (t.away ? "・離席 " + T.dur(t.away) : "");
    $("logBox").classList.toggle("has-gap", t.gap >= (+S.settings.gapMin || 0) && t.gap > 0);
    renderSettings();
  }

  function renderNow() {
    const now = env.now();
    const run = T.findRunning(S);
    $("picker").classList.toggle("idle", !run);
    if (run) {
      $("nName").textContent = run.entry.name;
      $("nTime").textContent = T.dur((now - run.entry.a) / T.MIN);
    } else {
      const sm = T.summary(S, today(), now);
      const g = sm.gaps[sm.gaps.length - 1];
      const live = g && g.b >= Math.floor(sm.r.nowMin) - 1;
      $("nName").textContent = live ? "止まっています（未入力 " + T.dur(g.b - g.a) + "）" : "止まっています";
      $("nTime").textContent = "";
    }
    $("nStop").hidden = !run;
    const p = S.pomo;
    const bar = $("pomoBar");
    if (S.settings.pomo && p && (p.phase === "focus" || p.phase === "rest")) {
      const total = (p.phase === "focus" ? S.settings.focusMin : S.settings.restMin) * T.MIN;
      const left = Math.max(0, p.end - now);
      bar.hidden = false;
      bar.classList.toggle("rest", p.phase === "rest");
      $("pomoFill").style.width = (100 * (1 - left / total)).toFixed(1) + "%";
      bar.title = (p.phase === "focus" ? "集中" : "休憩") + " のこり " + T.dur(left / T.MIN);
      if (left === 0) {
        // バックグラウンドが動いていない環境（プレビュー）用
        if (env.demo) mut((s) => { s.pomo.phase = p.phase === "focus" ? "focusDone" : "restDone"; });
      }
    } else bar.hidden = true;
  }

  function renderPrompts() {
    const box = $("prompts");
    const items = [];
    const now = env.now();
    if (S.pendingAway) {
      const { a, b } = S.pendingAway;
      items.push(prompt(T.clock(a) + "〜" + T.clock(b) + "（" + T.dur((b - a) / T.MIN) + "）PCから離れていました", [
        ["作業していた", () => mut((s) => { s.pendingAway = null; })],
        ["離席にする", () => mut((s) => { T.markAway(s, a, b, "away"); s.pendingAway = null; })],
        ["休憩にする", () => mut((s) => { T.markAway(s, a, b, "break"); s.pendingAway = null; })]
      ]));
    }
    const p = S.pomo;
    if (p && p.phase === "focusDone") {
      items.push(prompt(S.settings.focusMin + "分たちました。ひと息つきますか？", [
        ["休憩する " + S.settings.restMin + "分", startBreak],
        ["続ける", () => mut((s) => { s.pomo = { phase: "focus", end: now + s.settings.focusMin * T.MIN, taskId: p.taskId }; })]
      ]));
    }
    if (p && p.phase === "restDone") {
      const t = S.tasks.find((x) => x.id === p.taskId);
      items.push(prompt("休憩おわり", [
        [t ? "「" + t.name + "」を再開" : "作業を選ぶ", () => t ? startTask(t) : mut((s) => { T.stop(s, now); s.pomo = null; })],
        ["休憩を続ける", () => mut((s) => { s.pomo = null; })]
      ]));
    }
    box.replaceChildren(...items);
  }
  function prompt(text, buttons) {
    return el("div", { class: "prompt" }, [el("div", { text }),
      el("div", { class: "chips" }, buttons.map(([t, fn]) => el("button", { type: "button", text: t, onclick: fn })))]);
  }

  function renderTimeline(sm) {
    const { segs, lo, hi, nowMin } = sm.r;
    const span = hi - lo || 1;
    const pct = (m) => (100 * (m - lo) / span).toFixed(3) + "%";
    const tl = $("timeline");
    const nodes = segs.filter((x) => x.type !== "free").map((x) => el("div", {
      class: "seg c-" + x.type + (x.future ? " future" : ""),
      style: "left:" + pct(x.a) + ";width:" + (100 * (x.b - x.a) / span).toFixed(3) + "%",
      title: T.fromMin(x.a) + "–" + T.fromMin(x.b) + " " + (x.name || ""),
      onclick: () => openSegSheet(x)
    }));
    if (nowMin > lo && nowMin < hi) nodes.push(el("div", { class: "now-line", style: "left:" + pct(nowMin) }));
    tl.replaceChildren(...nodes);
    const hrs = [];
    for (let h = Math.ceil(lo / 60); h * 60 <= hi; h++) if ((h * 60 - lo) / span > 0.03 && (hi - h * 60) / span > 0.03) hrs.push(el("span", { style: "left:" + pct(h * 60), text: String(h) }));
    $("tlHours").replaceChildren(...hrs);
  }

  function renderLog(sm) {
    const rows = sm.r.segs.filter((x) => !x.future && x.type !== "free" && x.b - x.a >= 1).slice().reverse();
    const ul = $("logList");
    if (!rows.length) { ul.replaceChildren(el("li", { class: "empty", text: "まだ記録がありません" })); return; }
    const run = T.findRunning(S);
    ul.replaceChildren(...rows.map((x) => {
      const live = run && x.ref === run.entry.id && x.b >= Math.floor(sm.r.nowMin);
      return el("li", { class: x.type, onclick: () => openSegSheet(x) }, [
        el("span", { class: "dot c-" + x.type }),
        el("span", { class: "t", text: T.fromMin(x.a) + "–" + (live ? "" : T.fromMin(x.b)) }),
        el("span", { class: "n", text: x.name + (x.type === "meeting" ? "（会議）" : "") }),
        el("span", { class: "d", text: T.dur(x.b - x.a) })
      ]);
    }));
  }

  // ---------- 編集シート ----------
  function openSheet(ctx) { sheetCtx = ctx; refreshSheet(); $("sheet").hidden = false; $("sheetBack").hidden = false; }
  function closeSheet() { sheetCtx = null; $("sheet").hidden = true; $("sheetBack").hidden = true; }
  $("sheetBack").onclick = closeSheet;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sheetCtx) closeSheet(); });

  function openSegSheet(x) {
    if (x.type === "gap") openSheet({ kind: "gap", a: x.a, b: x.b });
    else if (x.type === "meeting") openSheet({ kind: "meeting", id: x.ref });
    else if (x.type === "lunch") { if (x.ref === "lunch") { $("hoursCard").hidden = false; render(); $("hoursCard").scrollIntoView({ behavior: "smooth" }); } else openSheet({ kind: "meeting", id: x.ref }); }
    else if (x.ref) openSheet({ kind: "entry", id: x.ref });
  }
  function openTaskSheet(id) { openSheet({ kind: "task", id }); }

  function taskChips(onPick, currentName, withSpecial) {
    const list = T.sortedTasks(S).map((t) => [t.name, t]);
    if (withSpecial) list.push(["休憩", { id: null, name: "休憩", kind: "break" }], ["離席", { id: null, name: "離席", kind: "away" }]);
    return el("div", { class: "chips" }, list.map(([n, t]) => el("button", { type: "button", class: n === currentName ? "on" : "", text: n, onclick: () => onPick(t) })));
  }
  function timeInput(value, onchange) {
    const i = el("input", { type: "time", step: "60" });
    i.value = value;
    i.onchange = () => i.value && onchange(i.value);
    return i;
  }

  function refreshSheet() {
    const c = sheetCtx, sh = $("sheet"), date = today();
    if (!c) return;
    const kids = [];
    if (c.kind === "gap") {
      kids.push(el("h3", { text: "未入力 " + T.fromMin(c.a) + "–" + T.fromMin(c.b) + "（" + T.dur(c.b - c.a) + "）" }),
        el("div", { class: "muted", text: "何をしていましたか？ タップで記録します" }),
        taskChips((t) => { mut((s) => T.assignGap(s, date, T.atMin(date, c.a), T.atMin(date, c.b), t)); closeSheet(); }, "", true));
      const nm = el("input", { type: "text", placeholder: "新しい作業名" });
      kids.push(el("form", { onsubmit: (e) => { e.preventDefault(); const v = nm.value.trim(); if (!v) return; mut((s) => T.assignGap(s, date, T.atMin(date, c.a), T.atMin(date, c.b), T.addTask(s, v))); closeSheet(); } }, [nm]));
    } else if (c.kind === "entry") {
      const f = T.findEntry(S, c.id);
      if (!f) return closeSheet();
      const e = f.entry;
      const live = e.b == null;
      kids.push(el("h3", { text: e.name + "（" + T.dur(((live ? env.now() : e.b) - e.a) / T.MIN) + "）" }),
        taskChips((t) => mut((s) => T.applyEntryTask(s, e.id, t)), e.name, true),
        el("div", { class: "times" }, [
          timeInput(T.clock(e.a), (v) => mut((s) => T.updateEntry(s, e.id, { a: T.atMin(f.date, T.toMin(v)) }))),
          el("span", { text: "〜" }),
          live ? el("span", { class: "muted", text: "いま（計測中）" }) : timeInput(T.clock(e.b), (v) => mut((s) => T.updateEntry(s, e.id, { b: T.atMin(f.date, T.toMin(v)) })))
        ]));
      const mid = T.clock(e.a + ((live ? env.now() : e.b) - e.a) / 2);
      const at = timeInput(mid, () => {});
      kids.push(el("div", { class: "times" }, [el("span", { class: "muted", text: "分ける" }), at,
        el("button", { type: "button", text: "ここで分ける", onclick: () => mut((s) => { const n = T.splitEntry(s, e.id, T.atMin(f.date, T.toMin(at.value)), env.now()); if (n) sheetCtx = { kind: "entry", id: n.id }; }) })]));
      kids.push(el("div", { class: "row-end" }, [
        el("button", { type: "button", class: "danger", text: "削除", onclick: () => { mut((s) => T.deleteEntry(s, e.id)); closeSheet(); } }),
        live ? el("button", { type: "button", text: "止める", onclick: () => { mut((s) => T.stop(s, env.now())); closeSheet(); } }) : null,
        el("button", { type: "button", class: "primary", text: "閉じる", onclick: closeSheet })
      ]));
    } else if (c.kind === "meeting") {
      const d = T.day(S, date);
      const m = d.meetings.find((x) => x.id === c.id);
      if (!m) return closeSheet();
      const upd = (patch) => mut((s) => Object.assign(T.day(s, date).meetings.find((x) => x.id === c.id), patch));
      kids.push(el("h3", { text: m.title }),
        el("div", { class: "muted", text: [m.category, m.project].filter(Boolean).join("・") || "Outlookの予定" }),
        el("div", { class: "times" }, [timeInput(m.start, (v) => upd({ start: v })), el("span", { text: "〜" }), timeInput(m.end, (v) => upd({ end: v }))]),
        el("label", { class: "inline" }, [(() => { const cb = el("input", { type: "checkbox" }); cb.checked = !!m.skip; cb.onchange = () => upd({ skip: cb.checked }); return cb; })(), "出なかった（残り時間から引かない）"]),
        el("div", { class: "row-end" }, [
          el("button", { type: "button", text: "作業ボタンにする", onclick: () => { mut((s) => { T.addTask(s, m.title, m.project); Object.assign(T.day(s, date).meetings.find((x) => x.id === c.id), { skip: true }); }); closeSheet(); } }),
          el("button", { type: "button", class: "primary", text: "閉じる", onclick: closeSheet })
        ]));
    } else if (c.kind === "task") {
      const t = S.tasks.find((x) => x.id === c.id);
      if (!t) return closeSheet();
      const upd = (patch) => mut((s) => Object.assign(s.tasks.find((x) => x.id === c.id), patch));
      const name = el("input", { type: "text" }); name.value = t.name; name.onchange = () => name.value.trim() && upd({ name: name.value.trim() });
      const proj = el("input", { type: "text", placeholder: "プロジェクト（日報用）" }); proj.value = t.project || ""; proj.onchange = () => upd({ project: proj.value.trim() });
      kids.push(el("h3", { text: "作業ボタン" }), name, proj,
        el("label", { class: "inline" }, [(() => { const cb = el("input", { type: "checkbox" }); cb.checked = !!t.pinned; cb.onchange = () => upd({ pinned: cb.checked }); return cb; })(), "いつも上に出す"]),
        el("label", { class: "inline" }, [(() => { const cb = el("input", { type: "checkbox" }); cb.checked = t.kind === "misc"; cb.onchange = () => upd({ kind: cb.checked ? "misc" : "work" }); return cb; })(), "雑務として数える"]),
        el("div", { class: "row-end" }, [
          el("button", { type: "button", class: "danger", text: "ボタンを消す（ログは残る）", onclick: () => { mut((s) => { s.tasks = s.tasks.filter((x) => x.id !== c.id); }); closeSheet(); } }),
          el("button", { type: "button", class: "primary", text: "閉じる", onclick: closeSheet })
        ]));
    }
    sh.replaceChildren(...kids);
  }

  // ---------- Outlook・日報 ----------
  async function readOutlook() {
    const btn = $("fOutlook");
    btn.disabled = true; btn.textContent = "読み込み中…";
    try {
      const date = today();
      const evs = await env.fetchEvents(date);
      const workCats = String(S.settings.workCats || "").split(/[、,\s]+/).filter(Boolean);
      await mut((s) => {
        const meets = evs.filter((e) => !workCats.includes(e.category));
        evs.filter((e) => workCats.includes(e.category) && !e.allDay).forEach((e) => T.addTask(s, e.title, e.project));
        T.mergeMeetings(s, date, meets);
      });
      btn.textContent = "Outlookから会議を読む";
    } catch (e) {
      btn.textContent = e.code === "OUTLOOK_LOGIN" ? "Outlookにログインして再読込" : "読めませんでした・再読込";
      console.warn(e);
    } finally { btn.disabled = false; }
  }
  function autoOutlook() {
    const d = T.day(S, today());
    if (S.settings.autoOutlook && !d.fetchedAt) readOutlook();
  }
  $("fOutlook").onclick = readOutlook;
  $("fCopy").onclick = async () => {
    await env.copy(T.nippoText(S, today(), env.now()));
    $("fCopy").textContent = "コピーしました";
    setTimeout(() => { $("fCopy").textContent = "日報用にコピー"; }, 1500);
  };

  // ---------- 設定 ----------
  $("hSettings").onclick = () => { $("settingsCard").hidden = !$("settingsCard").hidden; if (!$("settingsCard").hidden) $("settingsCard").scrollIntoView({ behavior: "smooth" }); };
  const SET = { sStart: "start", sEnd: "end", sLunchS: "lunchStart", sLunchE: "lunchEnd", sFocus: "focusMin", sRest: "restMin", sIdle: "idleMin", sRound: "roundMin", sWorkCats: "workCats" };
  const CHK = { sPomo: "pomo", sLunch: "lunch", sAuto: "autoOutlook" };
  function renderSettings() {
    if ($("settingsCard").hidden) return;
    for (const id in SET) if (document.activeElement !== $(id)) $(id).value = S.settings[SET[id]] ?? "";
    for (const id in CHK) $(id).checked = !!S.settings[CHK[id]];
  }
  for (const id in SET) $(id).onchange = (e) => mut((s) => { const v = e.target.type === "number" ? +e.target.value : e.target.value; s.settings[SET[id]] = v; });
  for (const id in CHK) $(id).onchange = (e) => mut((s) => { s.settings[CHK[id]] = e.target.checked; if (id === "sPomo" && !e.target.checked) s.pomo = null; });

  // ---------- 時計 ----------
  render();
  if (T.day(S, today()).confirmed) autoOutlook();
  setInterval(renderNow, 1000);
  setInterval(render, 30000);
})();
