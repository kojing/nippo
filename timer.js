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

  // テーマ（自動・ライト・ダーク）。早めに当てて、ちらつきを防ぐ
  function applyTheme(t) {
    if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
    else document.documentElement.removeAttribute("data-theme");
    try { localStorage.setItem("nippoTheme", t || ""); } catch (e) { /* なくてもよい */ }
  }
  try { applyTheme(localStorage.getItem("nippoTheme") || ""); } catch (e) { /* なくてもよい */ }
  let S = await env.load();
  applyTheme(S.settings.theme);
  T.housekeep(S, env.now());
  let sheetCtx = null;
  // 表示している日（空なら今日）。過去14日まで戻れる
  let viewDate = "";
  const realToday = () => T.dateStr(env.now());
  const today = () => viewDate || realToday();
  const isPast = () => !!viewDate && viewDate < realToday();
  const isFuture = () => !!viewDate && viewDate > realToday();
  const AHEAD = 7;   // 先の予定は7日先まで組める
  function goDay(n) {
    const t = realToday(), min = T.addDays(t, -(T.KEEP_DAYS - 1)), max = T.addDays(t, AHEAD);
    let d = n === 0 ? t : T.addDays(today(), n);
    if (d > max) d = max; if (d < min) d = min;
    viewDate = d === t ? "" : d;
    closeSheet && sheetCtx && closeSheet();
    render();
  }

  async function mut(fn) {
    fn(S);
    render();
    if (sheetCtx) refreshSheet();
    await env.save(S);
  }
  env.onChange((s) => { S = s; render(); if (sheetCtx) refreshSheet(); });

  // ---------- 勤務時間 ----------
  function renderHours(d) {
    const st = S.settings;
    $("hsStart").value = d.start; $("hsEnd").value = d.end;
    $("hsLunch").checked = !!d.lunch;
    $("hsLunchS").value = d.lunch ? d.lunch.start : st.lunchStart;
    $("hsLunchE").value = d.lunch ? d.lunch.end : st.lunchEnd;
  }
  // 勤務時間を手で変えたら、その日はOutlookの休みで上書きしない
  function setDay(patch) { mut((s) => Object.assign(T.day(s, today()), patch, { manual: true })); }
  $("hsStart").onchange = (e) => e.target.value && setDay({ start: e.target.value });
  $("hsEnd").onchange = (e) => e.target.value && setDay({ end: e.target.value });
  const lunchChange = () => setDay({ lunch: $("hsLunch").checked ? { start: $("hsLunchS").value, end: $("hsLunchE").value } : null });
  $("hsLunch").onchange = lunchChange; $("hsLunchS").onchange = lunchChange; $("hsLunchE").onchange = lunchChange;
  $("hHours").onclick = () => { $("hoursCard").hidden = !$("hoursCard").hidden; render(); };

  // ---------- 作業 ----------
  // 作業を始める。終業時刻を過ぎていたら、先に終了時刻を延ばすか聞く
  // 作業を始める。会議中なら会議は早く終わったことにする。終業時刻を過ぎていたら、先に終了時刻を延ばすか聞く
  function beginTask(make) {
    if (!isPast() && T.afterEnd(S, env.now())) { openSheet({ kind: "extend", make }); return; }
    mut((s) => { T.endMeetingEarly(s, env.now()); T.start(s, make(s), env.now()); });
  }
  function beginPlan(id) {
    if (!isPast() && T.afterEnd(S, env.now())) { const p = (T.day(S, realToday()).plans || []).find((x) => x.id === id); if (p) openSheet({ kind: "extend", make: () => p, planId: id }); return; }
    mut((s) => T.startPlan(s, id, env.now()));
  }
  function startTask(t) { beginTask(() => t); }
  $("nStop").onclick = () => mut((s) => T.stopMeeting(s, env.now()));   // 会議の計測を止めたら、会議は早く終わったことにする
  // ---------- 作業のプルダウン（選ぶ・自由入力・候補を消す） ----------
  const pick = $("pick"), list = $("pickList");
  let hi = 0, armed = null, pickKind = "";   // pickKind：プルダウン上部で選んだ区分（空ならすべて）
  function options() {
    const q = pick.value.trim().toLowerCase();
    const sm = T.summary(S, today(), env.now());
    const spent = new Map(sm.items.map((x) => [x.name, x.minutes]));
    const run = T.findRunning(S);
    const opts = T.sortedTasks(S).filter((t) => (!q || t.name.toLowerCase().includes(q)) && (!pickKind || t.kind === pickKind))
      .map((t) => ({ t, spent: spent.get(t.name) || 0, on: !!(run && run.entry.taskId === t.id) }));
    if (q && !S.tasks.some((t) => t.name.toLowerCase() === q && (!pickKind || t.kind === pickKind))) opts.unshift({ create: pick.value.trim(), kind: pickKind });
    else if (!q && pickKind) opts.unshift({ create: T.KIND_LABEL[pickKind], kind: pickKind, bare: true });
    // 今日の予約（まだ始めていないもの）をいちばん上に。早めに始められる
    if (!viewDate) T.upcomingPlans(S, env.now()).filter((p) => (!q || p.name.toLowerCase().includes(q)) && (!pickKind || p.kind === pickKind)).reverse()
      .forEach((p) => opts.unshift({ plan: p }));
    return opts;
  }
  function openList() {
    const opts = options();
    hi = Math.min(hi, Math.max(0, opts.length - 1));
    const tabs = el("li", { class: "kind-tabs", role: "presentation" }, T.KINDS.map((k) => el("button", {
      type: "button", class: "kd k-" + k.k + (pickKind === k.k ? " on" : ""), text: k.name, "aria-pressed": String(pickKind === k.k),
      onmousedown: (e) => { e.preventDefault(); pickKind = pickKind === k.k ? "" : k.k; hi = 0; openList(); }
    })));
    list.replaceChildren(tabs, ...(opts.length ? opts.map((o, i) => {
      const down = (e) => { e.preventDefault(); choose(o); };
      if (o.plan) return el("li", { class: "opt plan" + (i === hi ? " hi" : ""), role: "option", onmousedown: down }, [
        el("span", { class: "tag k-" + o.plan.kind, text: "予約" }),
        el("span", { class: "nm", text: o.plan.name }),
        el("span", { class: "sp", text: o.plan.start + "–" + o.plan.end })
      ]);
      if (o.create && o.kind) return el("li", { class: "opt create one" + (i === hi ? " hi" : ""), role: "option", onmousedown: down }, [
        el("span", { class: "tag k-" + o.kind, text: T.KIND_LABEL[o.kind] }),
        el("span", { class: "nm", text: o.bare ? "名前なしで始める（あとで付けられます）" : "「" + o.create + "」を始める" })
      ]);
      if (o.create) return el("li", { class: "opt create" + (i === hi ? " hi" : ""), role: "option", onmousedown: down }, [
        el("span", { class: "nm", text: "「" + o.create + "」" }),
        el("span", { class: "kinds" }, T.KINDS.map((k) => el("button", { type: "button", class: "kd k-" + k.k, text: k.name,
          onmousedown: (e) => { e.preventDefault(); e.stopPropagation(); choose({ create: o.create, kind: k.k }); } })))
      ]);
      const isArmed = armed === o.t.id;
      return el("li", { class: "opt" + (i === hi ? " hi" : "") + (o.on ? " on" : ""), role: "option", onmousedown: down }, [
        el("span", { class: "tag k-" + o.t.kind, text: T.KIND_LABEL[o.t.kind] }),
        el("span", { class: "nm", text: o.t.name }),
        el("span", { class: "ty-s", text: T.shortType(T.typeOf(S, o.t.project)) }),
        el("span", { class: "sp", text: o.on ? "計測中" : (o.spent ? T.dur(o.spent) : "") }),
        el("button", { type: "button", class: "del" + (isArmed ? " armed" : ""), text: isArmed ? "消す" : "×", "aria-label": "候補から消す",
          onmousedown: (e) => { e.preventDefault(); e.stopPropagation(); removeTask(o.t.id); } })
      ]);
    }) : [el("li", { class: "opt empty", text: "名前を入れて、区分を押すかEnterで始めます" })]));
    list.hidden = false;
    pick.setAttribute("aria-expanded", "true");
  }
  function closeList() { list.hidden = true; armed = null; pickKind = ""; pick.setAttribute("aria-expanded", "false"); }
  function choose(o) {
    if (o.plan) beginPlan(o.plan.id);
    else if (o.create) beginTask((s) => T.addTask(s, o.create, "", o.kind || "work"));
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
  pick.addEventListener("focus", () => { hi = 0; pickKind = ""; openList(); });
  pick.addEventListener("input", () => { hi = 0; armed = null; openList(); });
  pick.addEventListener("blur", () => setTimeout(closeList, 120));
  pick.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    const opts = options();
    if (e.key === "ArrowDown") { e.preventDefault(); hi = Math.min(opts.length - 1, hi + 1); openList(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); hi = Math.max(0, hi - 1); openList(); }
    else if (e.key === "Enter") { e.preventDefault(); const o = opts[hi]; if (o) choose(o); }
    else if (e.key === "Escape") { closeList(); pick.blur(); }
    else if (e.key === "Tab") {   // Tabで区分を切り替える（すべて→作業→検討→相談→会議）
      e.preventDefault();
      const ks = [""].concat(T.KINDS.map((k) => k.k));
      pickKind = ks[(ks.indexOf(pickKind) + (e.shiftKey ? ks.length - 1 : 1)) % ks.length]; hi = 0; openList();
    }
  });
  $("pickToggle").onmousedown = (e) => { e.preventDefault(); if (list.hidden) pick.focus(); else { closeList(); pick.blur(); } };

  function renderTasks() {
    const run = T.findRunning(S);
    if (!list.hidden) openList();
  }

  $("dPrev").onclick = () => goDay(-1);
  $("dNext").onclick = () => goDay(1);
  $("dToday").onclick = () => goDay(0);

  // ---------- 画面全体 ----------
  function render() {
    const now = env.now();
    if (env.demo) { const a = T.autoStop(S, now), b = T.autoMeeting(S, now); if (a || b) env.save(S); }   // 拡張ではバックグラウンドが行う
    const date = today();
    const d = T.day(S, date);
    $("hDate").textContent = T.dateLabel(date);
    $("dToday").hidden = !viewDate;
    $("dNext").disabled = date >= T.addDays(realToday(), AHEAD);
    $("dPrev").disabled = date <= T.addDays(realToday(), -(T.KEEP_DAYS - 1));
    document.body.classList.toggle("past", isPast() || isFuture());
    $("hHours").textContent = (d.leave ? T.LEAVE_LABEL[d.leave.kind] + " " : "") + (d.leave && d.leave.kind === "full" ? "" : d.start + "–" + d.end) + (d.lunch ? "" : "（昼休みなし）") + " ✎";
    if (!$("hoursCard").hidden) renderHours(d);

    const sm = T.summary(S, date, now);
    if (d.leave && d.leave.kind === "full" && !sm.worked) {
      $("heroLabel").textContent = d.leave.title;
      $("mUsable").textContent = "お休み";
      $("hero").classList.remove("over");
      $("mSub").textContent = "Outlookの予定から";
    } else if (isFuture()) {
      // 先の日：勤務時間のうち、会議・昼休み・予約で埋まっていない時間
      const free = sm.r.segs.filter((x) => x.type === "free" && x.a >= sm.r.ws && x.b <= sm.r.we).reduce((n, x) => n + x.b - x.a, 0);
      const planned = sm.r.segs.filter((x) => x.type === "plan").reduce((n, x) => n + x.b - x.a, 0);
      $("heroLabel").textContent = "空き時間";
      $("mUsable").textContent = T.dur(free);
      $("hero").classList.remove("over");
      $("mSub").textContent = "会議 " + T.dur(sm.futureMeeting) + "・予約 " + T.dur(planned) + "・" + d.start + "–" + d.end;
    } else if (isPast()) {
      // 過去の日：その日の実働を大きく
      $("heroLabel").textContent = "実働";
      $("mUsable").textContent = T.dur(sm.worked);
      $("hero").classList.remove("over");
      $("mSub").textContent = sm.totals.gap ? "未入力 " + T.dur(sm.totals.gap) : "未入力なし";
    } else {
      $("heroLabel").textContent = "作業に使える";
      $("mUsable").textContent = T.dur(sm.usable);
      $("hero").classList.toggle("over", sm.afterEnd);
      const sub = [sm.afterEnd ? "終業時刻を過ぎました" : d.end + " まで " + T.dur(sm.untilEnd)];
      if (sm.next) sub.push("次 " + sm.next.start + " " + sm.next.title);
      $("mSub").textContent = sub.join("・");
    }

    renderPrompts();
    renderNow();
    renderTasks();
    renderTimeline(sm);
    renderVT(sm);
    renderNippo();
    const t = sm.totals;
    renderSettings();
    renderSyncTitle();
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
  }

  function renderPrompts() {
    const box = $("prompts");
    const items = [];
    const now = env.now();
    if (!viewDate) T.duePlans(S, now).forEach((p) => {
      items.push(prompt("予約の時間です：" + p.name + "（" + p.start + "–" + p.end + "）・まだ始めていません", [
        ["開始する", () => beginPlan(p.id)],
        ["今日はやらない", () => mut((s) => { const q = (T.day(s, realToday()).plans || []).find((x) => x.id === p.id); if (q) q.dismissed = true; })]
      ]));
    });
    if (S.pendingAway) {
      const { a, b } = S.pendingAway;
      items.push(prompt(T.clock(a) + "〜" + T.clock(b) + "（" + T.dur((b - a) / T.MIN) + "）PCから離れていました", [
        ["作業していた", () => mut((s) => { s.pendingAway = null; })],
        ["離席にする", () => mut((s) => { T.markAway(s, a, b, "away"); s.pendingAway = null; })]
      ]));
    }
    const p = S.pomo;
    if (p && p.phase === "focusDone") {
      items.push(prompt(S.settings.focusMin + "分たちました", [
        ["続ける", () => mut((s) => { s.pomo = { phase: "focus", end: now + s.settings.focusMin * T.MIN, taskId: p.taskId }; })],
        ["止める", () => mut((s) => { T.stop(s, now); s.pomo = null; })]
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
      class: "seg c-" + x.type + (x.type === "plan" ? " k-" + x.kind : "") + (x.future ? " future" : ""),
      style: "left:" + pct(x.a) + ";width:" + (100 * (x.b - x.a) / span).toFixed(3) + "%",
      title: T.fromMin(x.a) + "–" + T.fromMin(x.b) + " " + (x.name || ""),
      onclick: () => openLogAt(x.a)
    }));
    if (nowMin > lo && nowMin < hi) nodes.push(el("div", { class: "now-line", style: "left:" + pct(nowMin) }));
    tl.replaceChildren(...nodes);
    const hrs = [];
    for (let h = Math.ceil(lo / 60); h * 60 <= hi; h++) if ((h * 60 - lo) / span > 0.03 && (hi - h * 60) / span > 0.03) hrs.push(el("span", { style: "left:" + pct(h * 60), text: String(h) }));
    $("tlHours").replaceChildren(...hrs);
  }

  // ---------- 縦のタイムライン（ログの編集） ----------
  let PX = 1.6;            // 1分の高さ（勤務時間が画面の高さに収まるように毎回決める）
  const snap = () => Math.max(1, +S.settings.logRoundMin || 5);   // ドラッグも丸めの単位できざむ
  let drag = null;
  function openLogAt(m) {
    const vt = $("vt"), sm = T.summary(S, today(), env.now());
    window.scrollTo({ top: vt.getBoundingClientRect().top + window.scrollY + (m - sm.r.lo) * PX - 120, behavior: "smooth" });
  }
  function renderVT(sm) {
    const { segs, lo, hi, nowMin } = sm.r;
    const vt = $("vt");
    if (drag) return;      // ドラッグ中は描き直さない
    const past = nowMin >= 24 * 60;   // 過去の日は「いま」を描かない
    // 就業時間（記録がはみ出していればその分も）を、画面の残りの高さにぴったり合わせる
    const top = lo, bottom = hi;
    const docTop = vt.getBoundingClientRect().top + window.scrollY;
    const avail = Math.max(240, window.innerHeight - docTop - 10);
    PX = avail / Math.max(60, bottom - top);
    const y = (m) => ((m - top) * PX).toFixed(1) + "px";
    vt.style.height = ((bottom - top) * PX) + "px";
    const nodes = [];
    for (let m = Math.ceil(top / 30) * 30; m <= bottom; m += 30) {
      nodes.push(el("div", { class: "vt-line" + (m % 60 ? " half" : ""), style: "top:" + y(m) }, [m % 60 ? null : el("span", { text: T.fromMin(m) })]));
    }
    const run = T.findRunning(S);
    for (const x of segs) {
      if (x.type === "free" || x.b - x.a < 1) continue;
      const h = (x.b - x.a) * PX;
      const f = x.ref && x.type !== "gap" && x.type !== "lunch" ? T.findEntry(S, x.ref) : null;
      const live = f && f.entry.b == null && x.b >= Math.floor(nowMin);
      const blk = el("div", {
        class: "vt-blk c-" + x.type + (x.type === "plan" ? " k-" + x.kind : "") + (x.future ? " future" : "") + (h < 40 ? " thin" : "") + (h < 16 ? " tiny" : ""),
        style: "top:" + y(x.a) + ";height:" + Math.max(2, h - 1).toFixed(1) + "px",
        "data-label": (x.type === "gap" ? "未入力" : (x.name || "") + (x.type !== "work" && T.KIND_LABEL[x.type] && x.type !== "away" ? "（" + T.KIND_LABEL[x.type] + "）" : "")) + "　" + T.fromMin(x.a) + "–" + T.fromMin(x.b) + "・" + T.dur(x.b - x.a),
        onclick: () => { if (!drag || !drag.moved) openSegSheet(x); }
      }, [
        el("span", { class: "vt-name", text: x.type === "gap" ? "" : x.type === "plan" ? x.name + "（予約・" + (((T.day(S, today()).plans || []).find((q) => q.id === x.ref) || {}).start < T.fromMin(nowMin) ? "まだ始めていません" : T.KIND_LABEL[x.kind]) + "）" : (x.name || "") + (x.type !== "work" && T.KIND_LABEL[x.type] && x.type !== "away" ? "（" + T.KIND_LABEL[x.type] + "）" : "") }),
        el("span", { class: "vt-time", text: T.fromMin(x.a) + "–" + (live ? "いま" : T.fromMin(x.b)) + "・" + T.dur(x.b - x.a) })
      ]);
      // 端が記録の開始・終了と一致するときだけ、つまんで動かせる
      if (f) {
        const ea = T.minOfDay(f.entry.a);
        if (Math.abs(ea - x.a) < 1) { blk.dataset.ea = f.entry.id; blk.append(handle("a", f, x, blk, sm)); }
        if (!live && f.entry.b != null && Math.abs(T.minOfDay(f.entry.b) - x.b) < 1) { blk.dataset.eb = f.entry.id; blk.append(handle("b", f, x, blk, sm)); }
      }
      if (x.type === "plan") {
        const p = (T.day(S, today()).plans || []).find((q) => q.id === x.ref);
        if (p && Math.abs(T.toMin(p.start) - x.a) < 1) blk.append(planHandle("a", p, blk));
        if (p && Math.abs(T.toMin(p.end) - x.b) < 1) blk.append(planHandle("b", p, blk));
      }
      nodes.push(blk);
    }
    if (!past && nowMin >= top && nowMin <= bottom) nodes.push(el("div", { class: "vt-now", style: "top:" + y(nowMin) }));
    vt.replaceChildren(...nodes);
    // 空いている「これから」の時間をタップすると予約できる
    // 「これから」の空いている所をドラッグして枠を作る（タップだけなら1時間）→ 詳細を設定する
    vt.onclick = null;
    vt.onpointerdown = (ev) => {
      if (ev.target !== vt && !ev.target.classList.contains("vt-line")) return;
      const y0 = ev.clientY, vtTop = vt.getBoundingClientRect().top;
      const minAt = (y) => top + (y - vtTop) / PX;
      const floorM = Math.ceil(nowMin / snap()) * snap();
      if (past || minAt(y0) < nowMin) return;
      ev.preventDefault();
      vt.setPointerCapture(ev.pointerId);
      const s0 = Math.max(floorM, Math.floor(minAt(y0) / snap()) * snap());
      const ghost = el("div", { class: "vt-blk c-plan k-think vt-ghost" }, [el("span", { class: "vt-name", text: "" })]);
      vt.append(ghost);
      let a = s0, b = s0 + snap(), moved = false;
      const draw = () => {
        ghost.style.top = ((a - top) * PX) + "px";
        ghost.style.height = Math.max(2, (b - a) * PX - 1) + "px";
        ghost.firstChild.textContent = T.fromMin(a) + "–" + T.fromMin(b) + "・" + T.dur(b - a);
      };
      draw();
      const move = (mv) => {
        if (Math.abs(mv.clientY - y0) > 4) moved = true;
        const m = Math.round(minAt(mv.clientY) / snap()) * snap();
        a = Math.max(floorM, Math.min(s0, m));
        b = Math.min(Math.max(bottom, 24 * 60 - 5), Math.max(s0 + snap(), m));
        draw();
      };
      const up = () => {
        vt.removeEventListener("pointermove", move);
        vt.removeEventListener("pointerup", up);
        vt.removeEventListener("pointercancel", up);
        ghost.remove();
        if (!moved) { a = s0; b = Math.min(24 * 60 - 5, s0 + 60); }
        openSheet({ kind: "plan", id: null, start: T.fromMin(a), end: T.fromMin(b) });
      };
      vt.addEventListener("pointermove", move);
      vt.addEventListener("pointerup", up);
      vt.addEventListener("pointercancel", up);
    };
    const dd = T.day(S, today());
    if (dd.leave && dd.leave.kind === "full" && !segs.length) vt.append(el("div", { class: "vt-empty", text: "お休み（" + dd.leave.title + "）" }));
    else if (!isFuture() && !segs.some((x) => !x.future && x.type !== "free")) vt.append(el("div", { class: "vt-empty", text: "まだ記録がありません" }));
  }

  // 予約の枠の上下の端をドラッグして時刻を変える
  function planHandle(edge, p, blk) {
    const hd = el("div", { class: "vt-h vt-h-" + edge, title: "ドラッグで時刻を変える" });
    const tip = el("div", { class: "vt-tip", hidden: "" });
    hd.append(tip);
    hd.addEventListener("pointerdown", (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      hd.setPointerCapture(ev.pointerId);
      const date = today();
      const nowM = date === realToday() ? Math.ceil(T.minOfDay(env.now()) / snap()) * snap() : date > realToday() ? 0 : 24 * 60;   // 先の日は好きな時刻まで動かせる
      const startMin = T.toMin(edge === "a" ? p.start : p.end);
      const other = T.toMin(edge === "a" ? p.end : p.start);
      const minM = edge === "a" ? nowM : other + snap(), maxM = edge === "a" ? other - snap() : 24 * 60 - 5;
      drag = { moved: false, y0: ev.clientY, m: startMin };
      tip.hidden = false; tip.textContent = T.fromMin(startMin);
      blk.classList.add("dragging");
      const topPx = parseFloat(blk.style.top), hPx = parseFloat(blk.style.height);
      const move = (mv) => {
        const m = Math.max(minM, Math.min(maxM, Math.round((startMin + (mv.clientY - drag.y0) / PX) / snap()) * snap()));
        if (Math.abs(mv.clientY - drag.y0) > 3) drag.moved = true;
        drag.m = m;
        const d = (m - startMin) * PX;
        if (edge === "a") { blk.style.top = (topPx + d) + "px"; blk.style.height = Math.max(2, hPx - d) + "px"; }
        else blk.style.height = Math.max(2, hPx + d) + "px";
        tip.textContent = T.fromMin(m);
      };
      const up = () => {
        hd.removeEventListener("pointermove", move);
        hd.removeEventListener("pointerup", up);
        hd.removeEventListener("pointercancel", up);
        const moved = drag.moved, m = drag.m;
        setTimeout(() => { drag = null; render(); }, 0);
        if (!moved || m === startMin) return;
        mut((s) => { const q = (T.day(s, date).plans || []).find((z) => z.id === p.id); if (q) q[edge === "a" ? "start" : "end"] = T.fromMin(m); });
      };
      hd.addEventListener("pointermove", move);
      hd.addEventListener("pointerup", up);
      hd.addEventListener("pointercancel", up);
    });
    return hd;
  }
  function handle(edge, f, x, blk, sm) {
    const hd = el("div", { class: "vt-h vt-h-" + edge, title: "ドラッグで時刻を変える" });
    const tip = el("div", { class: "vt-tip", hidden: "" });
    hd.append(tip);
    hd.addEventListener("pointerdown", (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      hd.setPointerCapture(ev.pointerId);
      const e = f.entry, date = f.date;
      const startMin = edge === "a" ? T.minOfDay(e.a) : T.minOfDay(e.b);
      // くっついている前後の記録も一緒に動かす
      const log = S.days[date].log;
      const neighbor = log.find((o) => o !== e && (edge === "a" ? o.b != null && Math.abs(o.b - e.a) < T.MIN / 2 : Math.abs(o.a - e.b) < T.MIN / 2));
      const other = edge === "a" ? T.minOfDay(e.b == null ? env.now() : e.b) : T.minOfDay(e.a);
      let minM = edge === "a" ? 0 : other + snap(), maxM = edge === "a" ? other - snap() : Math.min(24 * 60, sm.r.nowMin);
      if (neighbor) {
        if (edge === "a") minM = Math.max(minM, T.minOfDay(neighbor.a) + snap());
        else maxM = Math.min(maxM, neighbor.b == null ? sm.r.nowMin - snap() : T.minOfDay(neighbor.b) - snap());
      }
      drag = { moved: false, y0: ev.clientY, m: startMin };
      tip.hidden = false; tip.textContent = T.fromMin(startMin);
      blk.classList.add("dragging");
      const topPx = parseFloat(blk.style.top), hPx = parseFloat(blk.style.height);
      const nb = neighbor ? $("vt").querySelector(edge === "a" ? '[data-eb="' + neighbor.id + '"]' : '[data-ea="' + neighbor.id + '"]') : null;
      const nTop = nb ? parseFloat(nb.style.top) : 0, nH = nb ? parseFloat(nb.style.height) : 0;
      if (nb) nb.classList.add("dragging");
      const move = (mv) => {
        const raw = startMin + (mv.clientY - drag.y0) / PX;
        const m = Math.max(minM, Math.min(maxM, Math.round(raw / snap()) * snap()));
        if (Math.abs(mv.clientY - drag.y0) > 3) drag.moved = true;
        drag.m = m;
        const d = (m - startMin) * PX;
        if (edge === "a") { blk.style.top = (topPx + d) + "px"; blk.style.height = Math.max(2, hPx - d) + "px"; }
        else blk.style.height = Math.max(2, hPx + d) + "px";
        if (nb) {
          if (edge === "a") nb.style.height = Math.max(2, nH + d) + "px";
          else { nb.style.top = (nTop + d) + "px"; nb.style.height = Math.max(2, nH - d) + "px"; }
        }
        tip.textContent = T.fromMin(m) + (neighbor ? "（" + neighbor.name + "も）" : "");
      };
      const up = () => {
        hd.removeEventListener("pointermove", move);
        hd.removeEventListener("pointerup", up);
        hd.removeEventListener("pointercancel", up);
        const moved = drag.moved, m = drag.m;
        setTimeout(() => { drag = null; render(); }, 0);
        if (!moved || Math.abs(m - startMin) < 1) return;
        const at = T.atMin(date, m);
        mut((s) => {
          T.updateEntry(s, e.id, edge === "a" ? { a: at } : { b: at });
          if (neighbor) T.updateEntry(s, neighbor.id, edge === "a" ? { b: at } : { a: at });
        });
      };
      hd.addEventListener("pointermove", move);
      hd.addEventListener("pointerup", up);
      hd.addEventListener("pointercancel", up);
    });
    return hd;
  }

  // ---------- 編集シート ----------
  function openSheet(ctx) { sheetCtx = ctx; refreshSheet(); $("sheet").hidden = false; $("sheetBack").hidden = false; }
  function closeSheet() { sheetCtx = null; $("sheet").hidden = true; $("sheetBack").hidden = true; }
  $("sheetBack").onclick = closeSheet;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sheetCtx) closeSheet(); });

  function openSegSheet(x) {
    if (x.type === "plan") return openSheet({ kind: "plan", id: x.ref });
    if (x.type === "gap") openSheet({ kind: "gap", a: x.a, b: x.b });
    else if (x.type === "meeting" && !T.findEntry(S, x.ref)) openSheet({ kind: "meeting", id: x.ref });
    else if (x.type === "lunch") { if (x.ref === "lunch") { $("hoursCard").hidden = false; render(); $("hoursCard").scrollIntoView({ behavior: "smooth" }); } else openSheet({ kind: "meeting", id: x.ref }); }
    else if (x.ref) openSheet({ kind: "entry", id: x.ref });
  }
  function openTaskSheet(id) { openSheet({ kind: "task", id }); }

  function taskChips(onPick, currentName, withSpecial) {
    const list = T.sortedTasks(S).map((t) => [t.name, t]);
    if (withSpecial) list.push(["離席", { id: null, name: "離席", kind: "away" }]);
    return el("div", { class: "chips" }, list.map(([n, t]) => el("button", { type: "button", class: "kdot k-" + T.kindOf(t.kind) + (n === currentName ? " on" : ""), text: n, onclick: () => onPick(t) })));
  }
  function typeChips(cur, onPick) {
    return el("div", { class: "types" }, T.workTypes(S).map((t) => el("button", { type: "button", class: "ty" + (cur === t ? " on" : ""), text: T.shortType(t), title: t, onclick: () => onPick(t) })));
  }
  function kindChips(cur, onPick) {
    return el("div", { class: "kinds big" }, T.KINDS.map((k) => el("button", { type: "button", class: "kd k-" + k.k + (T.kindOf(cur) === k.k ? " on" : ""), text: k.name, onclick: () => onPick(k.k) })));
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
    if (c.kind === "plan") {
      const date = today();
      const d = T.day(S, date);
      const p = c.id ? (d.plans || []).find((x) => x.id === c.id) : null;
      if (c.id && !p) return closeSheet();
      const cur = c.draft = c.draft || (p ? { name: p.name, kind: p.kind, project: p.project, start: p.start, end: p.end } : { name: "", kind: "think", project: T.defaultType(S), start: c.start, end: c.end });
      const nm = el("input", { type: "text", class: "name-input", placeholder: "予約する検討・作業の名前", list: "planNames", "aria-label": "名前" });
      nm.value = cur.name;
      nm.oninput = () => { cur.name = nm.value; const t = S.tasks.find((x) => x.name === nm.value.trim()); if (t) { cur.kind = t.kind; cur.project = T.typeOf(S, t.project); refreshSheet(); nm.focus(); } };
      const names = el("datalist", { id: "planNames" }, T.sortedTasks(S).map((t) => el("option", { value: t.name })));
      const ts = (v, set) => { const i = el("input", { type: "time", step: "300" }); i.value = v; i.onchange = () => i.value && set(i.value); return i; };
      const save = () => {
        const v = nm.value.trim();
        if (!v) { nm.focus(); return; }
        if (T.toMin(cur.end) <= T.toMin(cur.start)) return;
        mut((s) => T.savePlan(s, date, Object.assign(p ? { id: p.id } : {}, { name: v, kind: cur.kind, project: cur.project, start: cur.start, end: cur.end })));
        closeSheet();
      };
      nm.onkeydown = (ev) => { if (ev.key === "Enter" && !ev.isComposing) save(); };
      kids.push(el("h3", { text: p ? "予約" : "予約する" }),
        el("div", { class: "times" }, [ts(cur.start, (v) => { cur.start = v; }), el("span", { text: "〜" }), ts(cur.end, (v) => { cur.end = v; })]),
        nm, names,
        kindChips(cur.kind, (k) => { cur.kind = k; refreshSheet(); }),
        typeChips(cur.project, (t) => { cur.project = t; refreshSheet(); }),
        el("div", { class: "muted", text: "開始時刻になったら知らせます。始めるのは手動で、早めに始めることもできます。終わりの時刻で止まります" }),
        el("div", { class: "row-end" }, [
          p ? el("button", { type: "button", class: "danger", text: "削除", onclick: () => { mut((s) => T.deletePlan(s, date, p.id)); closeSheet(); } }) : el("span"),
          p && !p.started && date === realToday() ? el("button", { type: "button", text: "いま開始", onclick: () => { closeSheet(); beginPlan(p.id); } }) : null,
          el("button", { type: "button", class: "primary", text: "保存", onclick: save })
        ]));
    } else if (c.kind === "extend") {
      const d = T.day(S, realToday());
      kids.push(el("h3", { text: "終業時刻（" + d.end + "）を過ぎています" }),
        el("div", { class: "muted", text: "終了時刻を延ばして始めますか？ 延ばさないと終業時刻で止まります" }),
        el("div", { class: "kinds big" }, T.extendOptions(env.now()).map((t) => el("button", { type: "button", class: "kd k-work", text: t + " まで", onclick: () => {
          closeSheet();
          mut((s) => { T.day(s, realToday()).end = t; if (c.planId) T.startPlan(s, c.planId, env.now()); else T.start(s, c.make(s), env.now()); });
        } }))),
        el("div", { class: "row-end" }, [el("span"), el("button", { type: "button", text: "やめる", onclick: closeSheet })]));
    } else if (c.kind === "gap") {
      // 未入力：予約と同じ入力（時刻・名前・区分・業務の種類）で記録する
      const cur = c.draft = c.draft || { name: "", kind: "work", project: T.defaultType(S), start: T.fromMin(c.a), end: T.fromMin(c.b) };
      const nm = el("input", { type: "text", class: "name-input", placeholder: "何をしていましたか？", list: "gapNames", "aria-label": "名前" });
      nm.value = cur.name;
      nm.oninput = () => { cur.name = nm.value; const t = S.tasks.find((x) => x.name === nm.value.trim()); if (t) { cur.kind = t.kind; cur.project = T.typeOf(S, t.project); refreshSheet(); nm.focus(); } };
      const names = el("datalist", { id: "gapNames" }, T.sortedTasks(S).map((t) => el("option", { value: t.name })));
      const ts = (v, set) => { const i = el("input", { type: "time", step: "300" }); i.value = v; i.onchange = () => i.value && set(i.value); return i; };
      const save = () => {
        const v = nm.value.trim();
        if (!v) { nm.focus(); return; }
        if (T.toMin(cur.end) <= T.toMin(cur.start)) return;
        mut((s) => {
          const t = T.addTask(s, v, cur.project, cur.kind);
          T.assignGap(s, date, T.atMin(date, T.toMin(cur.start)), T.atMin(date, T.toMin(cur.end)), Object.assign({}, t, { kind: cur.kind, project: cur.project }));
        });
        closeSheet();
      };
      nm.onkeydown = (ev) => { if (ev.key === "Enter" && !ev.isComposing) save(); };
      kids.push(el("h3", { text: "未入力を記録する" }),
        el("div", { class: "times" }, [ts(cur.start, (v) => { cur.start = v; }), el("span", { text: "〜" }), ts(cur.end, (v) => { cur.end = v; })]),
        nm, names,
        kindChips(cur.kind, (k) => { cur.kind = k; refreshSheet(); }),
        typeChips(cur.project, (t) => { cur.project = t; refreshSheet(); }),
        el("div", { class: "row-end" }, [
          el("button", { type: "button", text: "離席にする", onclick: () => { mut((s) => T.assignGap(s, date, T.atMin(date, T.toMin(cur.start)), T.atMin(date, T.toMin(cur.end)), { id: null, name: "離席", kind: "away" })); closeSheet(); } }),
          el("button", { type: "button", class: "primary", text: "保存", onclick: save })
        ]));
    } else if (c.kind === "entry") {
      const f = T.findEntry(S, c.id);
      if (!f) return closeSheet();
      const e = f.entry;
      const end = e.b == null ? env.now() : e.b;
      // 業務内容：名前を変える（候補にあればその作業に付け替え、なければ新しい候補にする）
      const nm = el("input", { type: "text", class: "name-input", "aria-label": "業務内容", list: "taskNames" });
      nm.value = e.name;
      nm.onchange = () => {
        const v = nm.value.trim();
        if (!v || v === e.name) return;
        mut((s) => { const t = T.addTask(s, v, e.project, e.kind); T.applyEntryTask(s, e.id, Object.assign({}, t, { kind: e.kind })); });
      };
      nm.onkeydown = (ev) => { if (ev.key === "Enter" && !ev.isComposing) nm.blur(); };
      const names = el("datalist", { id: "taskNames" }, T.sortedTasks(S).map((t) => el("option", { value: t.name })));
      kids.push(el("div", { class: "muted", text: T.clock(e.a) + "–" + (e.b == null ? "いま" : T.clock(e.b)) + "・" + T.dur((end - e.a) / T.MIN) }),
        nm, names,
        kindChips(e.kind, (k) => mut((s) => T.setEntryKind(s, e.id, k))),
        typeChips(T.typeOf(S, e.project), (t) => mut((s) => T.setEntryType(s, e.id, t))),
        el("div", { class: "row-end" }, [
          el("button", { type: "button", class: "danger", text: "削除", onclick: () => { mut((s) => T.deleteEntry(s, e.id)); closeSheet(); } }),
          el("button", { type: "button", class: "primary", text: "閉じる", onclick: () => { if (nm.value.trim() !== e.name) nm.onchange(); closeSheet(); } })
        ]));
    } else if (c.kind === "meeting") {
      const d = T.day(S, date);
      const m = d.meetings.find((x) => x.id === c.id);
      if (!m) return closeSheet();
      const upd = (patch) => mut((s) => Object.assign(T.day(s, date).meetings.find((x) => x.id === c.id), patch));
      kids.push(el("h3", { text: m.title }),
        el("div", { class: "muted", text: "Outlookの予定" + (m.category ? "・" + m.category : "") }),
        typeChips(T.typeOf(S, m.project), (t) => mut((s) => T.setMeetingType(s, date, m.id, t))),
        el("div", { class: "muted", text: "同じ会議（定例の別の回も）は次から同じ種類になります" }),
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
        kindChips(t.kind, (k) => upd({ kind: k })),
        el("div", { class: "row-end" }, [
          el("button", { type: "button", class: "danger", text: "ボタンを消す（ログは残る）", onclick: () => { mut((s) => { s.tasks = s.tasks.filter((x) => x.id !== c.id); }); closeSheet(); } }),
          el("button", { type: "button", class: "primary", text: "閉じる", onclick: closeSheet })
        ]));
    }
    sh.replaceChildren(...kids);
  }

  // ---------- Outlook・日報 ----------
  // まだ読んでいない日は全部、読んだ日は「いま」以降の予定だけを同期する
  let msgTimer = 0;
  function syncMsg(text) {
    $("syncMsg").textContent = text;
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => { $("syncMsg").textContent = ""; }, 4000);
  }
  async function readOutlook() {
    const btn = $("fOutlook");
    if (btn.classList.contains("busy")) return;
    btn.classList.add("busy");
    try {
      const date = today();
      const evs = await env.fetchEvents(date);
      const workCats = String(S.settings.workCats || "").split(/[、,\s]+/).filter(Boolean);
      const first = !T.day(S, date).fetchedAt || date !== realToday();
      const from = first ? null : Math.floor(T.minOfDay(env.now()));
      let r;
      await mut((s) => {
        const rest = T.applyDayEvents(s, date, evs);   // お昼・休みは勤務時間に反映
        const meets = rest.filter((e) => !workCats.includes(e.category));
        rest.filter((e) => workCats.includes(e.category) && !e.allDay && (from == null || T.toMin(e.start) >= from)).forEach((e) => T.addTask(s, e.title, e.project));
        r = T.mergeMeetings(s, date, meets, from);
      });
      const via = evs.source === "screen" ? "（画面から：他の人の予定が混ざることがあります）" : "";
      if (!r.incremental) syncMsg("予定を " + T.day(S, date).meetings.length + "件 読みました" + via);
      else {
        const parts = [r.added && "追加 " + r.added, r.changed && "変更 " + r.changed, r.removed && "削除 " + r.removed].filter(Boolean);
        syncMsg((parts.length ? T.fromMin(from) + " 以降：" + parts.join("・") : "変更はありません") + via);
      }
    } catch (e) {
      syncMsg(e.code === "OUTLOOK_LOGIN" ? "Outlookにログインしてください" : "読めませんでした");
      console.warn(e);
    } finally {
      btn.classList.remove("busy");
      renderSyncTitle();
    }
  }
  function renderSyncTitle() {
    const d = T.day(S, today());
    $("fOutlook").title = d.fetchedAt ? "Outlookと同期（前回 " + T.clock(d.fetchedAt) + "・いま以降の予定を更新）" : "Outlookから今日の予定を読み込む";
    $("fOutlook").classList.toggle("fresh", !d.fetchedAt);
  }
  function autoOutlook() {
    const d = T.day(S, today());
    if (S.settings.autoOutlook && !d.fetchedAt) readOutlook();
  }
  $("fOutlook").onclick = readOutlook;
  // 日報：アイコンを押すと種類ごとのメニューが開き、選んだ種類をコピーする
  // 日報：アイコンを押すとメニュー。種類ごと（プロジェクト業務・DRE・NRE）と、予約も含めた全部
  function renderNippo() {
    const menu = $("copyMenu");
    if (menu.hidden) return;
    const date = today(), now = env.now();
    const item = (label, type, opts, cls) => {
      const r = T.nippoReport(S, date, type, now, opts);
      return el("button", { type: "button", role: "menuitem", class: "copy-item" + (r.count ? "" : " none") + (cls ? " " + cls : ""), onclick: async () => {
        const x = T.nippoReport(S, today(), type, env.now(), opts);
        await env.copy(x.text);
        closeCopy();
        syncMsg(label + " をコピーしました");
      } }, [el("b", { text: label }), el("small", { text: r.count ? r.count + "件・" + T.dur(r.minutes) : "なし" })]);
    };
    menu.replaceChildren(el("div", { class: "copy-head", text: "日報にコピー・" + T.dateLabel(date) }),
      ...T.workTypes(S).map((t) => item(T.shortType(t), t, null)),
      item("予約含む全て", "", { withPlans: true }, "all"));
  }
  function closeCopy() { $("copyMenu").hidden = true; $("fCopyBtn").setAttribute("aria-expanded", "false"); }
  $("fCopyBtn").onclick = (e) => {
    e.stopPropagation();
    const m = $("copyMenu");
    m.hidden = !m.hidden;
    $("fCopyBtn").setAttribute("aria-expanded", String(!m.hidden));
    renderNippo();
  };
  document.addEventListener("click", (e) => { if (!e.target.closest(".copy-wrap")) closeCopy(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeCopy(); });


  // ---------- 設定 ----------
  $("hSettings").onclick = () => { $("settingsCard").hidden = !$("settingsCard").hidden; $("hSettings").classList.toggle("on", !$("settingsCard").hidden); $("hSettings").classList.toggle("on", !$("settingsCard").hidden); render(); if (!$("settingsCard").hidden) $("settingsCard").scrollIntoView({ behavior: "smooth" }); };
  const SET = { sStart: "start", sEnd: "end", sLunchS: "lunchStart", sLunchE: "lunchEnd", sIdle: "idleMin", sRound: "roundMin", sLogRound: "logRoundMin", sWorkCats: "workCats", sTypes: "workTypes", sLeaveFull: "leaveFull", sLeaveAm: "leaveAm", sLeavePm: "leavePm", sReport: "reportPageId", sView: "viewPageId" };
  const CHK = { sLunch: "lunch", sAuto: "autoOutlook" };
  async function renderArchive() {
    const pend = Object.values(T.pendingByMonth(S)).reduce((n, m) => n + Object.keys(m).length, 0);
    const local = Object.keys(S.days).length;
    const t = await env.target(S);
    $("arcStatus").textContent = "この端末に " + local + "日分（最大" + T.KEEP_DAYS + "日）・Confluenceに未送信 " + pend + "日" +
      (S.lastPush ? "・前回の送信 " + T.dateLabel(T.dateStr(S.lastPush)) + " " + T.clock(S.lastPush) : "") +
      (S.pushError ? "・前回のエラー：" + S.pushError : "") + (t ? "" : "・送り先が未設定（下にConfluenceのURLと保存先ページのIDを入れてください）");
    if (document.activeElement !== $("sCfUrl")) $("sCfUrl").value = S.settings.cfBase || (t ? t.base : "");
  }
  // ConfluenceのURL：ページのURLを貼ったら、ベースURLとページIDに分けて入れる
  $("sCfUrl").onchange = (e) => {
    const r = T.parseConfluenceUrl(e.target.value);
    mut((s) => { s.settings.cfBase = r.base; if (r.pageId && !s.settings.reportPageId) s.settings.reportPageId = r.pageId; });
    e.target.value = r.base;
    $("arcStatus").textContent = r.base ? "ConfluenceのURL：" + r.base + (r.pageId ? "（ページID " + r.pageId + " も入れました）" : "") : "";
  };
  $("cfTest").onclick = async () => {
    const b = $("cfTest");
    b.textContent = "確認しています…";
    try {
      const r = await env.testConfluence(await env.target(S));
      $("arcStatus").textContent = "接続できました：" + r.user + "・保存先「" + r.page + "」";
    } catch (e) { $("arcStatus").textContent = e.message; }
    b.textContent = "接続を確認";
  };
  $("arcPush").onclick = async () => {
    const b = $("arcPush");
    b.textContent = "送っています…";
    try {
      await env.pushNow(await env.target(S));
      b.textContent = "送りました";
      $("arcStatus").textContent = "送りました（今日の分は途中まで。送るたびに上書きし、翌日に確定した分で置き換わります）";
    } catch (e) { b.textContent = "いま送る"; $("arcStatus").textContent = e.message; return; }
    setTimeout(() => { b.textContent = "いま送る"; }, 1500);
  };
  $("openReport").onclick = async () => {
    const t = await env.target(S);
    if (t) env.openUrl(window.NippoTimerSync.pageUrl(S.settings.viewPageId ? Object.assign({}, t, { pageId: S.settings.viewPageId }) : t)); else $("arcStatus").textContent = "日報アシスタントのオプションでConfluenceのURLとページIDを設定してください";
  };
  $("openApp").onclick = () => env.openApp();
  document.querySelectorAll("[data-theme-v]").forEach((b) => {
    b.onclick = () => mut((s) => { s.settings.theme = b.dataset.themeV; applyTheme(s.settings.theme); });
  });
  function renderSettings() {
    applyTheme(S.settings.theme);
    document.querySelectorAll("[data-theme-v]").forEach((b) => { const on = (S.settings.theme || "") === b.dataset.themeV; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); });
    if ($("settingsCard").hidden) return;
    // 種類ごとの「自動で入れる文字」（会議の件名・作業名に含まれていたらその種類にする）
    const box = $("typeKw");
    const types = T.workTypes(S);
    if (box.dataset.types !== types.join("|")) {
      box.dataset.types = types.join("|");
      box.replaceChildren(...types.map((t) => {
        const i = el("input", { type: "text", placeholder: "例：定例、バトル" });
        i.dataset.type = t;
        i.onchange = () => mut((s) => { s.settings.typeKeywords = Object.assign({}, s.settings.typeKeywords, { [t]: i.value.trim() }); });
        return el("label", {}, [T.shortType(t) + " に自動で入れる文字（読点区切り）", i]);
      }));
    }
    box.querySelectorAll("input").forEach((i) => { if (document.activeElement !== i) i.value = (S.settings.typeKeywords || {})[i.dataset.type] || ""; });
    renderArchive();
    for (const id in SET) if (document.activeElement !== $(id)) $(id).value = S.settings[SET[id]] ?? "";
    for (const id in CHK) $(id).checked = !!S.settings[CHK[id]];
  }
  for (const id in SET) $(id).onchange = (e) => mut((s) => { const v = e.target.type === "number" ? +e.target.value : e.target.value; s.settings[SET[id]] = v; });
  for (const id in CHK) $(id).onchange = (e) => mut((s) => { s.settings[CHK[id]] = e.target.checked; if (id === "sPomo" && !e.target.checked) s.pomo = null; });

  // ---------- 時計 ----------
  render();
  autoOutlook();
  setInterval(renderNow, 1000);
  setInterval(render, 30000);
  let resizeT = 0;
  window.addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(render, 150); });
})();
