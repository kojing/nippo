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
  T.housekeep(S, env.now());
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
    if (o.create) mut((s) => T.start(s, T.addTask(s, o.create, "", o.kind || "work"), env.now()));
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
    renderVT(sm);
    const t = sm.totals;
    $("tlStats").textContent = "実働 " + T.dur(sm.worked) + (t.gap ? "・未入力 " + T.dur(t.gap) : "") + (t.talk ? "・相談 " + T.dur(t.talk) : "") + (t.away ? "・離席 " + T.dur(t.away) : "");
    $("logBox").classList.toggle("has-gap", t.gap >= (+S.settings.gapMin || 0) && t.gap > 0);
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
    const p = S.pomo;
    const bar = $("pomoBar");
    if (S.settings.pomo && p && (p.phase === "focus" || p.phase === "rest")) {
      const total = (p.phase === "focus" ? S.settings.focusMin : S.settings.restMin) * T.MIN;
      const left = Math.max(0, p.end - now);
      bar.hidden = false;
      bar.classList.toggle("rest", p.phase === "rest");
      $("pomoFill").style.width = (100 * (1 - left / total)).toFixed(1) + "%";
      bar.title = "集中 のこり " + T.dur(left / T.MIN);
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
      class: "seg c-" + x.type + (x.future ? " future" : ""),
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
  const PX = 1.6;          // 1分の高さ
  const SNAP = 5;          // ドラッグは5分きざみ
  let drag = null;
  function openLogAt(m) {
    const box = $("logBox");
    box.open = true;
    render();
    const vt = $("vt"), sm = T.summary(S, today(), env.now());
    const top = Math.floor(sm.r.lo / 30) * 30;
    window.scrollTo({ top: vt.getBoundingClientRect().top + window.scrollY + (m - top) * PX - 120, behavior: "smooth" });
  }
  function renderVT(sm) {
    const { segs, lo, hi, nowMin } = sm.r;
    const vt = $("vt");
    if (drag) return;      // ドラッグ中は描き直さない
    const top = Math.floor(lo / 30) * 30, bottom = Math.ceil(Math.max(hi, nowMin) / 30) * 30;
    const y = (m) => ((m - top) * PX).toFixed(1) + "px";
    vt.style.height = ((bottom - top) * PX) + "px";
    const nodes = [];
    for (let m = top; m <= bottom; m += 30) {
      nodes.push(el("div", { class: "vt-line" + (m % 60 ? " half" : ""), style: "top:" + y(m) }, [m % 60 ? null : el("span", { text: T.fromMin(m) })]));
    }
    const run = T.findRunning(S);
    for (const x of segs) {
      if (x.type === "free" || x.b - x.a < 1) continue;
      const h = (x.b - x.a) * PX;
      const f = x.ref && x.type !== "gap" && x.type !== "lunch" ? T.findEntry(S, x.ref) : null;
      const live = f && f.entry.b == null && x.b >= Math.floor(nowMin);
      const blk = el("div", {
        class: "vt-blk c-" + x.type + (x.future ? " future" : "") + (h < 34 ? " thin" : ""),
        style: "top:" + y(x.a) + ";height:" + Math.max(2, h - 1).toFixed(1) + "px",
        onclick: () => { if (!drag || !drag.moved) openSegSheet(x); }
      }, [
        el("span", { class: "vt-name", text: x.type === "gap" ? "未入力・タップで記録" : (x.name || "") + (x.type !== "work" && T.KIND_LABEL[x.type] && x.type !== "away" ? "（" + T.KIND_LABEL[x.type] + "）" : "") }),
        el("span", { class: "vt-time", text: T.fromMin(x.a) + "–" + (live ? "いま" : T.fromMin(x.b)) + "・" + T.dur(x.b - x.a) })
      ]);
      // 端が記録の開始・終了と一致するときだけ、つまんで動かせる
      if (f) {
        const ea = T.minOfDay(f.entry.a);
        if (Math.abs(ea - x.a) < 1) { blk.dataset.ea = f.entry.id; blk.append(handle("a", f, x, blk, sm)); }
        if (!live && f.entry.b != null && Math.abs(T.minOfDay(f.entry.b) - x.b) < 1) { blk.dataset.eb = f.entry.id; blk.append(handle("b", f, x, blk, sm)); }
      }
      nodes.push(blk);
    }
    if (nowMin >= top && nowMin <= bottom) nodes.push(el("div", { class: "vt-now", style: "top:" + y(nowMin) }));
    vt.replaceChildren(...nodes);
    if (!segs.some((x) => !x.future && x.type !== "free")) vt.append(el("div", { class: "vt-empty", text: "まだ記録がありません" }));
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
      let minM = edge === "a" ? 0 : other + SNAP, maxM = edge === "a" ? other - SNAP : Math.min(24 * 60, sm.r.nowMin);
      if (neighbor) {
        if (edge === "a") minM = Math.max(minM, T.minOfDay(neighbor.a) + SNAP);
        else maxM = Math.min(maxM, neighbor.b == null ? sm.r.nowMin - SNAP : T.minOfDay(neighbor.b) - SNAP);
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
        const m = Math.max(minM, Math.min(maxM, Math.round(raw / SNAP) * SNAP));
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
    if (c.kind === "gap") {
      kids.push(el("h3", { text: "未入力 " + T.fromMin(c.a) + "–" + T.fromMin(c.b) + "（" + T.dur(c.b - c.a) + "）" }),
        el("div", { class: "muted", text: "何をしていましたか？ タップで記録します" }),
        taskChips((t) => { mut((s) => T.assignGap(s, date, T.atMin(date, c.a), T.atMin(date, c.b), t)); closeSheet(); }, "", true));
      const nm = el("input", { type: "text", placeholder: "新しい名前を入れて区分を押す" });
      const add = (k) => { const v = nm.value.trim(); if (!v) { nm.focus(); return; } mut((s) => T.assignGap(s, date, T.atMin(date, c.a), T.atMin(date, c.b), T.addTask(s, v, "", k))); closeSheet(); };
      kids.push(el("form", { class: "new-row", onsubmit: (e) => { e.preventDefault(); add("work"); } }, [nm,
        el("span", { class: "kinds" }, T.KINDS.map((k) => el("button", { type: "button", class: "kd k-" + k.k, text: k.name, onclick: () => add(k.k) })))]));
    } else if (c.kind === "entry") {
      const f = T.findEntry(S, c.id);
      if (!f) return closeSheet();
      const e = f.entry;
      const live = e.b == null;
      const end = live ? env.now() : e.b;
      const sm = T.summary(S, f.date, env.now());
      const aM = T.minOfDay(e.a), bM = T.minOfDay(end);
      const gapBefore = sm.r.segs.find((x) => x.type === "gap" && Math.abs(x.b - aM) < 1.5);
      const gapAfter = live ? null : sm.r.segs.find((x) => x.type === "gap" && Math.abs(x.a - bM) < 1.5);
      const setA = (m) => mut((s) => T.updateEntry(s, e.id, { a: T.atMin(f.date, m) }));
      const setB = (m) => mut((s) => T.updateEntry(s, e.id, { b: T.atMin(f.date, m) }));
      const stepRow = (label, m, set, isLive) => el("div", { class: "step-row" }, [
        el("span", { class: "lbl", text: label }),
        isLive ? el("span", { class: "muted grow", text: "いま（計測中）" }) : el("div", { class: "stepper" }, [
          el("button", { type: "button", text: "−5", onclick: () => set(Math.round(m / 5) * 5 - 5) }),
          timeInput(T.fromMin(Math.floor(m)), (v) => set(T.toMin(v))),
          el("button", { type: "button", text: "+5", onclick: () => set(Math.round(m / 5) * 5 + 5) })
        ])
      ]);
      kids.push(el("h3", { text: e.name + "（" + T.dur((end - e.a) / T.MIN) + "）" }),
        kindChips(e.kind, (k) => mut((s) => T.setEntryKind(s, e.id, k))),
        el("div", { class: "muted", text: "付け替える" }),
        taskChips((t) => mut((s) => T.applyEntryTask(s, e.id, t)), e.name, true),
        stepRow("開始", aM, setA), stepRow("終了", bM, setB, live));
      const fills = [];
      if (gapBefore) fills.push(el("button", { type: "button", text: "↑ 前の未入力 " + T.dur(gapBefore.b - gapBefore.a) + " を含める", onclick: () => setA(gapBefore.a) }));
      if (gapAfter) fills.push(el("button", { type: "button", text: "↓ 後の未入力 " + T.dur(gapAfter.b - gapAfter.a) + " を含める", onclick: () => setB(gapAfter.b) }));
      if (fills.length) kids.push(el("div", { class: "chips" }, fills));
      const mid = T.clock(e.a + (end - e.a) / 2);
      const at = timeInput(mid, () => {});
      kids.push(el("div", { class: "step-row" }, [el("span", { class: "lbl", text: "分ける" }), at,
        el("button", { type: "button", text: "ここで2つに分ける", onclick: () => mut((s) => { const n = T.splitEntry(s, e.id, T.atMin(f.date, T.toMin(at.value)), env.now()); if (n) sheetCtx = { kind: "entry", id: n.id }; }) })]));
      kids.push(el("div", { class: "row-end" }, [
        el("button", { type: "button", class: "danger", text: "削除", onclick: () => { mut((s) => T.deleteEntry(s, e.id)); closeSheet(); } }),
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
      const first = !T.day(S, date).fetchedAt;
      const from = first ? null : Math.floor(T.minOfDay(env.now()));
      let r;
      await mut((s) => {
        const meets = evs.filter((e) => !workCats.includes(e.category));
        evs.filter((e) => workCats.includes(e.category) && !e.allDay && (from == null || T.toMin(e.start) >= from)).forEach((e) => T.addTask(s, e.title, e.project));
        r = T.mergeMeetings(s, date, meets, from);
      });
      if (!r.incremental) syncMsg("予定を " + T.day(S, date).meetings.length + "件 読みました");
      else {
        const parts = [r.added && "追加 " + r.added, r.changed && "変更 " + r.changed, r.removed && "削除 " + r.removed].filter(Boolean);
        syncMsg(parts.length ? T.fromMin(from) + " 以降：" + parts.join("・") : "変更はありません");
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
  $("fCopy").onclick = async () => {
    await env.copy(T.nippoText(S, today(), env.now()));
    $("fCopy").textContent = "コピーしました";
    setTimeout(() => { $("fCopy").textContent = "日報用にコピー"; }, 1500);
  };

  // ---------- 設定 ----------
  $("hSettings").onclick = () => { $("settingsCard").hidden = !$("settingsCard").hidden; render(); if (!$("settingsCard").hidden) $("settingsCard").scrollIntoView({ behavior: "smooth" }); };
  const SET = { sStart: "start", sEnd: "end", sLunchS: "lunchStart", sLunchE: "lunchEnd", sFocus: "focusMin", sIdle: "idleMin", sRound: "roundMin", sWorkCats: "workCats", sReport: "reportPageId" };
  const CHK = { sPomo: "pomo", sLunch: "lunch", sAuto: "autoOutlook" };
  async function renderArchive() {
    const pend = Object.values(T.pendingByMonth(S)).reduce((n, m) => n + Object.keys(m).length, 0);
    const local = Object.keys(S.days).length;
    const t = await env.target(S);
    $("arcStatus").textContent = "この端末に " + local + "日分（最大" + T.KEEP_DAYS + "日）・Confluenceに未送信 " + pend + "日" +
      (S.lastPush ? "・前回の送信 " + T.dateLabel(T.dateStr(S.lastPush)) + " " + T.clock(S.lastPush) : "") +
      (S.pushError ? "・前回のエラー：" + S.pushError : "") + (t ? "" : "・送り先が未設定（日報アシスタントのオプションでConfluenceを設定）");
  }
  $("arcPush").onclick = async () => {
    const b = $("arcPush");
    b.textContent = "送っています…";
    try {
      await env.pushNow(await env.target(S));
      b.textContent = "送りました";
    } catch (e) { b.textContent = "いま送る"; $("arcStatus").textContent = e.message; return; }
    setTimeout(() => { b.textContent = "いま送る"; }, 1500);
  };
  $("openReport").onclick = async () => {
    const t = await env.target(S);
    if (t) env.openUrl(window.NippoTimerSync.pageUrl(t)); else $("arcStatus").textContent = "日報アシスタントのオプションでConfluenceのURLとページIDを設定してください";
  };
  $("openApp").onclick = () => env.openApp();
  function renderSettings() {
    if ($("settingsCard").hidden) return;
    renderArchive();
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
