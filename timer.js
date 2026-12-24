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
    T.mergeAdjacent(S);   // 同じ内容の記録が続いたら1つに
    render();
    if (sheetCtx) refreshSheet();
    await env.save(S);
  }
  let lastNote = (S.outlookNote && S.outlookNote.at) || 0;   // 開いた時点より後の同期だけを知らせる
  env.onChange((s) => {
    S = s; render(); if (sheetCtx) refreshSheet();
    // バックグラウンドの定期同期で予定が変わったら知らせる
    const n = S.outlookNote;
    if (n && n.at > lastNote) { if (n.changed) syncMsg("Outlookと同期：" + n.text); lastNote = n.at; renderSyncTitle(); }
  });

  // ---------- 勤務時間 ----------
  function renderHours(d) {
    const st = S.settings;
    $("hsStart").value = d.start; $("hsEnd").value = d.end;
    $("hsLunch").checked = !!d.lunch;
    $("hsLunchS").value = d.lunch ? d.lunch.start : st.lunchStart;
    $("hsLunchE").value = d.lunch ? d.lunch.end : st.lunchEnd;
    const cur = d.leave ? d.leave.kind : "";
    $("hsLeave").replaceChildren(...[["", "勤務"], ["am", "午前休"], ["pm", "午後休"], ["full", "お休み"]].map(([k, n]) =>
      el("button", { type: "button", class: "kd" + (cur === k ? " on" : ""), text: n, "aria-pressed": String(cur === k),
        onclick: () => mut((s) => T.setLeave(s, today(), k)) })));
    const full = cur === "full";
    $("hsStart").disabled = full; $("hsEnd").disabled = full;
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
  // 会議中に別のものを始めると会議は終わってしまうので、先に確かめる
  function confirmMeeting(go, ok) {
    const mt = !ok && T.currentMeeting(S, env.now());
    if (mt) { setAsk({ text: "会議中です：" + mt.title, buttons: [["会議を終えて始める", go, true], ["やめる", null]] }); return true; }
    return false;
  }
  function beginTask(make, ok) {
    if (confirmMeeting(() => beginTask(make, true), ok)) return;
    if (!isPast() && T.afterEnd(S, env.now())) { askExtend((s) => T.start(s, make(s), env.now())); return; }
    mut((s) => { T.endMeetingEarly(s, env.now()); T.start(s, make(s), env.now()); });
  }
  function beginPlan(id, ok) {
    if (confirmMeeting(() => beginPlan(id, true), ok)) return;
    if (!isPast() && T.afterEnd(S, env.now())) { askExtend((s) => T.startPlan(s, id, env.now())); return; }
    mut((s) => T.startPlan(s, id, env.now()));
  }
  function startTask(t) { beginTask(() => t); }
  const skipPlan = (id) => mut((s) => { const q = (T.day(s, realToday()).plans || []).find((x) => x.id === id); if (q) q.dismissed = true; });
  $("nStop").onclick = () => mut((s) => T.stopMeeting(s, env.now()));   // 会議の計測を止めたら、会議は早く終わったことにする
  // ---------- 作業のプルダウン（選ぶ・自由入力・候補を消す） ----------
  // 名前の候補：過去2週間に記録した名前を、最後に使った順に最大 limit 件（既定8件。kind で区分を絞る）。q（小文字）を入れたら古い候補も含めて全部から探す
  // 作業のプルダウンと編集画面で共通
  function recentPool(kind, q, limit) {
    const nowTs = env.now(), since = T.dateStr(nowTs - 14 * 864e5);
    const byName = new Map(S.tasks.map((t) => [t.name, t]));
    const recent = new Map();   // 名前 → { name, kind, project, last }（区分は最後に使ったもの）
    const hidden = S.hiddenCands || {};   // ×で消した名前と、その時刻（それより後にまた使えば出てくる）
    const note = (name, kind, project, at) => {
      if (!name || (hidden[name] && hidden[name] >= at)) return;
      const r = recent.get(name);
      if (!r || at > r.last) recent.set(name, { name, kind, project: project || "", last: at });
    };
    Object.keys(S.days).filter((dt) => dt >= since).forEach((dt) => {
      const dd = S.days[dt];
      dd.log.forEach((e) => { const k = T.kindOf(e.kind); if (e.kind !== "away" && (k !== "meeting" || kind === "meeting")) note(e.name, k, e.project, e.b || nowTs); });
      if (kind === "meeting") dd.meetings.forEach((m) => { if (!m.isBreak && !m.allDay && !m.skip && T.atMin(dt, T.toMin(m.start)) <= nowTs) note(m.title, "meeting", m.project, T.atMin(dt, T.toMin(m.start))); });
    });
    const asItem = (r) => { const t = byName.get(r.name); return t ? Object.assign({}, t, { kind: r.kind, project: t.project || r.project }) : { id: null, name: r.name, project: r.project, kind: r.kind, last: r.last, hist: true }; };
    let pool = [...recent.values()].filter((r) => !kind || r.kind === kind).sort((a, b) => b.last - a.last).map(asItem);
    if (q) {   // 探すときは、2週間より前の候補も含める
      const names = new Set([...recent.values()].map((r) => r.name));
      S.tasks.filter((t) => !names.has(t.name) && !hidden[t.name] && (!kind || t.kind === kind)).sort((a, b) => b.last - a.last).forEach((t) => pool.push(t));
    } else pool = pool.slice(0, limit || 8);
    return q ? pool.filter((t) => t.name.toLowerCase().includes(q)) : pool;
  }
  const pick = $("pick"), list = $("pickList");
  let hi = 0, armed = null, pickKind = "";   // pickKind：プルダウン上部で選んだ区分（空ならすべて）
  function options() {
    const q = pick.value.trim().toLowerCase();
    const sm = T.summary(S, today(), env.now());
    const spent = new Map();   // 名前ごとの今日の時間
    sm.items.forEach((x) => spent.set(x.name, (spent.get(x.name) || 0) + x.minutes));
    const run = T.findRunning(S);
    const pool = recentPool(pickKind, q);
    const opts = pool.filter((t) => !q || t.name.toLowerCase().includes(q))
      .map((t) => ({ t, spent: spent.get(t.name) || 0, on: !!(run && run.entry.name === t.name && T.kindOf(run.entry.kind) === t.kind) }));
    // 同じ名前があっても、区分を選んで始められる行を出す（別の区分で始めると、その名前の区分を上書きする）
    const same = opts.filter((o) => o.t.name.toLowerCase() === q);
    if (q && !same.length && !S.tasks.some((t) => t.name.toLowerCase() === q && (!pickKind || t.kind === pickKind))) opts.unshift({ create: pick.value.trim(), kind: pickKind });
    else if (q && (pickKind ? !same.some((o) => o.t.kind === pickKind) : true)) opts.push({ create: pick.value.trim(), kind: pickKind });
    else if (!q && pickKind) opts.unshift({ create: T.KIND_LABEL[pickKind], kind: pickKind, bare: true });
    // 今日の予約（まだ始めていないもの）。何も入れていないときはいちばん上に（早めに始められる）。
    // 名前を入れたときは作業の候補の後ろに回す：Enterで入れた名前の作業を始めたつもりが、同じ名前の先の予約を始めて
    // （予約がいまに移り、止めると縮む）しまわないように
    const plans = viewDate ? [] : T.upcomingPlans(S, env.now()).filter((p) => (!q || p.name.toLowerCase().includes(q)) && (!pickKind || p.kind === pickKind)).map((p) => ({ plan: p }));
    return q ? opts.concat(plans) : plans.concat(opts);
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
      const isArmed = armed === o.t.name;
      return el("li", { class: "opt" + (i === hi ? " hi" : "") + (o.on ? " on" : ""), role: "option", onmousedown: down }, [
        el("span", { class: "tag k-" + o.t.kind, text: T.KIND_LABEL[o.t.kind] }),
        el("span", { class: "nm", text: o.t.name }),
        el("span", { class: "ty-s", text: T.shortType(T.typeOf(S, o.t.project)) }),
        el("span", { class: "sp", text: o.on ? "計測中" : (o.spent ? T.dur(o.spent) : "") }),
        el("button", { type: "button", class: "del" + (isArmed ? " armed" : ""), text: isArmed ? "消す" : "×", "aria-label": "候補から消す",
          onmousedown: (e) => { e.preventDefault(); e.stopPropagation(); removeTask(o.t.name); } })
      ]);
    }) : [el("li", { class: "opt empty", text: "名前を入れて、区分を押すかEnterで始めます" })]));
    list.hidden = false;
    pick.setAttribute("aria-expanded", "true");
  }
  function closeList() { list.hidden = true; armed = null; pickKind = ""; pick.setAttribute("aria-expanded", "false"); }
  function choose(o) {
    if (o.plan) beginPlan(o.plan.id);
    // 区分を選んで始めたら、その区分で始め、その名前の区分も上書きする（次からはその区分で出る）
    else if (o.create) beginTask((s) => { const t = T.addTask(s, o.create, "", o.kind || "work"); if (t && o.kind) t.kind = T.kindOf(o.kind); return t; });
    else if (!o.on) beginTask((s) => { const t = T.addTask(s, o.t.name, o.t.project, o.t.kind); return Object.assign({}, t, { kind: o.t.kind, project: t.project }); });
    pick.value = ""; hi = 0; closeList(); pick.blur();
  }
  // ×を押すと「消す」に変わり、もう一度押すと候補から消す（ログは残る）
  function removeTask(name) {
    if (armed !== name) { armed = name; openList(); return; }
    armed = null;
    mut((s) => { s.tasks = s.tasks.filter((x) => x.name !== name); s.hiddenCands = Object.assign({}, s.hiddenCands, { [name]: env.now() }); });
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
      setFlap("お休み");
      $("hero").classList.remove("over", "warn");
      $("mSub").textContent = "Outlookの予定から";
    } else if (isFuture()) {
      // 先の日：勤務時間のうち、会議・昼休みで埋まっていない時間（今日の「残り作業時間」と同じ数え方。予約は引かない）
      const free = sm.r.segs.filter((x) => (x.type === "free" || x.type === "plan") && x.a >= sm.r.ws && x.b <= sm.r.we).reduce((n, x) => n + x.b - x.a, 0);
      const planned = sm.r.segs.filter((x) => x.type === "plan").reduce((n, x) => n + x.b - x.a, 0);
      $("heroLabel").textContent = "空き時間";
      setFlap(T.dur(free));
      $("hero").classList.remove("over", "warn");
      $("mSub").textContent = "勤務 " + d.start + "–" + d.end + "・会議 " + T.dur(sm.futureMeeting) + "・予約 " + T.dur(planned);   // 下の行はどの日も「時間の枠・補足」の順
    } else if (isPast()) {
      // 過去の日：その日の実働を大きく
      $("heroLabel").textContent = "実働";
      setFlap(T.dur(sm.worked));
      $("hero").classList.remove("over", "warn");
      $("mSub").textContent = "勤務 " + d.start + "–" + d.end + "・" + (sm.totals.gap ? "未入力 " + T.dur(sm.totals.gap) : "未入力なし");
    } else {
      heroToday(d, sm);
    }
    heroIsToday = !(d.leave && d.leave.kind === "full" && !sm.worked) && !isFuture() && !isPast();
    $("hero").classList.toggle("today", heroIsToday);   // 今日は塗りつぶしで目立たせる

    renderPrompts();
    renderNow();
    renderTasks();
    renderVT(sm);
    renderNippo();
    const t = sm.totals;
    renderSettings();
    renderSyncTitle();
  }

  function setFlap(text) { const b = $("mUsable"); b.dataset.hm = ""; b.textContent = text; }   // 大きな数字（ふつうの文字）
  // 今日の大きな数字：残り作業時間（時:分）。残り2時間以内は警告の色
  var heroIsToday = false;   // render より先に呼ばれても困らないように var
  function heroToday(d, sm) {
    const warn = !sm.afterEnd && sm.usable <= 120;
    $("heroLabel").textContent = "残り作業時間";
    const min = Math.max(0, Math.floor(sm.usable));
    // 「:」は1秒ごとに点滅（今日だけ。時計が動いている合図）
    const hm = Math.floor(min / 60) + ":" + String(min % 60).padStart(2, "0");
    const box = $("mUsable");
    if (box.dataset.hm !== hm || !box.querySelector(".colon")) {   // 変わったときだけ作り直す（点滅が毎秒やり直しにならないように）
      box.dataset.hm = hm;
      box.replaceChildren(String(Math.floor(min / 60)), el("span", { class: "colon", text: ":" }), String(min % 60).padStart(2, "0"));
    }
    $("hero").classList.toggle("over", sm.afterEnd);
    $("hero").classList.remove("warn");   // 残り時間の色は変えない（グレーのまま）
    const sub = [sm.afterEnd ? "終業時刻を過ぎました" : "終業まで " + T.dur(sm.untilEnd)];
    if (sm.next) sub.push("次 " + sm.next.start + " " + sm.next.title + (sm.next.location ? "（" + T.placeLabel(sm.next.location) + "）" : ""));
    $("mSub").textContent = sub.join("・");
  }
  function renderNow() {
    const now = env.now();
    if ($("vtNowT")) $("vtNowT").textContent = T.clock(now);   // 「いま」の線の現在時刻
    if (heroIsToday && !viewDate) heroToday(T.day(S, today()), T.summary(S, today(), now));
    if (env.demo && !viewDate) {   // 拡張ではバックグラウンドが1分ごとに行う。デモは毎秒確かめる
      const a = T.autoStop(S, now), b = T.autoMeeting(S, now);
      if (a || b) { env.save(S); render(); syncMsg(b ? "会議が始まりました：" + b.title : "「" + a.name + "」を " + T.clock(a.at) + " で止めました"); return; }
    }
    const run = T.findRunning(S);
    $("picker").classList.toggle("idle", !run);
    // いまの区分の色で点を光らせる
    ["work", "think", "talk", "meeting", "away"].forEach((k) => $("picker").classList.toggle("k-" + k, !!run && T.kindOf(run.entry.kind) === k));
    // 残り作業時間の枠も、いま進めている区分の色にする（今日だけ）
    const hk = heroIsToday && !viewDate && run ? (run.entry.kind === "away" ? "away" : T.kindOf(run.entry.kind)) : "";
    ["work", "think", "talk", "meeting", "away"].forEach((k) => $("hero").classList.toggle("k-" + k, hk === k));
    $("hero").classList.remove("kc", "stopped");   // 残り時間の枠は作業の状態で色を変えない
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
    // 予約の時間が来ていてまだ始めていないとき：作業中でも止まっていても、バーの下に予約のバー（入れ替え）を重ねて出す
    // 会議の計測中は出さない（会議が終わってから出る）
    const due = !viewDate ? T.duePlans(S, now)[0] : null;
    const inMeeting = !!(run && (run.entry.kind === "meeting" || run.entry.meetingId));
    // 止まっているとき（会議が終わった後など）は、バーそのものを予約にして ▶ で始める。作業中は下に入れ替えのバーを重ねる
    const inBar = !!due && !run;
    const show = !!due && !!run && !inMeeting;
    const pk = $("picker");
    pk.classList.toggle("due", inBar);
    $("nName").toggleAttribute("data-late", inBar);   // 時間を過ぎた予約は、タイムラインと同じく名前の前に ⚠
    ["work", "think", "talk", "meeting"].forEach((k) => pk.classList.toggle("dk-" + k, inBar && due.kind === k));
    $("nPlay").hidden = $("nSkip").hidden = !inBar;
    if (inBar) {
      $("nName").textContent = due.name;
      $("nTime").textContent = "予約 " + due.start + "–" + due.end;
      $("nPlay").onclick = () => beginPlan(due.id);
      $("nSkip").onclick = () => skipPlan(due.id);
    }
    const chip = $("nDue");
    chip.hidden = !show;
    if (show && chip.dataset.key !== due.id + "|" + due.name + "|" + due.kind + "|" + due.start) {
      chip.dataset.key = due.id + "|" + due.name + "|" + due.kind + "|" + due.start;   // 変わったときだけ作り直す（押している間に入れ替わらないように）
      ["work", "think", "talk", "meeting"].forEach((k) => chip.classList.toggle("dk-" + k, due.kind === k));
      $("nDueName").textContent = due.name;
      $("nDueTime").textContent = "予約 " + due.start + "–" + due.end;
      $("nDueGo").onclick = () => beginPlan(due.id);
      $("nDueX").onclick = () => skipPlan(due.id);
    }
    if (!show) chip.dataset.key = "";
  }

  // 確認はすべて作業のバーの下に重ねて出す（1つずつ）。操作から出た確認を先に、PCから離れていた確認はその後
  let ask = null;
  function setAsk(a) { ask = a; renderPrompts(); }
  function askExtend(startFn) {
    const d = T.day(S, realToday());
    setAsk({ text: "終業時刻（" + d.end + "）を過ぎています", buttons: [
      ...T.extendOptions(env.now()).map((t) => [t + " まで延ばす", () => mut((s) => { T.day(s, realToday()).end = t; startFn(s); }), true]),
      ["延ばさずに始める", () => mut((s) => startFn(s))], ["やめる", null]] });
  }
  function renderPrompts() {
    $("prompts").replaceChildren();
    let a = ask;
    const box = $("barAsk");
    box.hidden = !a;
    if (!a) return;
    $("askText").textContent = a.text;
    $("askBtns").replaceChildren(...a.buttons.map(([t, fn, main]) => el("button", { type: "button", class: main ? "main" : "", text: t,
      onclick: () => { if (a === ask) ask = null; if (fn) fn(); renderPrompts(); } })));
  }

  // ---------- 縦のタイムライン（ログの編集） ----------
  let PX = 1.6;            // 1分の高さ（勤務時間が画面の高さに収まるように毎回決める）
  const snap = () => Math.max(1, +S.settings.logRoundMin || 5);   // ドラッグも丸めの単位できざむ
  let drag = null;
  function openLogAt(m) {
    const vt = $("vt"), sm = T.summary(S, today(), env.now());
    window.scrollTo({ top: vt.getBoundingClientRect().top + window.scrollY + (m - sm.r.lo) * PX - 120, behavior: "smooth" });
  }
  // タイムラインの会議ブロックから、その会議の予定（場所・URL）を探す
  function mtOf(x) {
    if (x.type !== "meeting") return null;
    const d = T.day(S, today());
    return d.meetings.find((m) => m.id === x.ref) || (T.findEntry(S, x.ref) ? T.meetingOf(S, today(), T.findEntry(S, x.ref).entry) : null);
  }
  // 会議のブロックに重なっている会議の数（今日・先の日）
  function ovCount(x) {
    const mt = mtOf(x);
    return mt ? T.overlapsOf(S, viewDate || today(), mt).length : 0;
  }
  // 開始時刻を過ぎてもまだ始めていない予約（今日だけ）
  function isLatePlan(x) {
    if (viewDate) return false;
    const p = (T.day(S, today()).plans || []).find((q) => q.id === x.ref);
    return !!p && !p.started && !p.dismissed && T.atMin(today(), T.toMin(p.start)) <= env.now();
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
    // 重なっている会議は横に並べる：重なりのある会議の組を作り、列に割り振る（その組の会議は、ふつうの描き方をしない）
    const vdate = viewDate || today();
    const dayMs = (T.day(S, vdate).meetings || []).filter((m) => !m.skip && !m.allDay && !m.isBreak);
    const ovIds = new Set(dayMs.filter((m) => T.overlapsOf(S, vdate, m).length).map((m) => m.id));
    const isOvSeg = (x) => {
      if (x.type !== "meeting") return false;
      if (ovIds.has(x.ref)) return true;
      const f2 = T.findEntry(S, x.ref);
      return !!(f2 && f2.entry.meetingId && ovIds.has(f2.entry.meetingId));
    };
    for (const x of segs) {
      if (x.type === "free" || x.b - x.a < 1) continue;
      if (isOvSeg(x)) continue;
      const h = (x.b - x.a) * PX;
      const f = x.ref && x.type !== "gap" && x.type !== "lunch" ? T.findEntry(S, x.ref) : null;
      // 進行中：止めていない記録、または計測中の会議（会議の区間は会議のIDで記録とつながる）。表現は上の欄と同じ
      const live = !x.future && x.b >= Math.floor(nowMin) && ((f && f.entry.b == null) || (run && run.entry.b == null && run.entry.meetingId && x.type === "meeting" && x.ref === run.entry.meetingId));
      const blk = el("div", {
        class: "vt-blk c-" + x.type + (x.type === "plan" ? " k-" + x.kind : "") + (x.mref ? " gap-mt" : "") + (x.future ? " future" : "") + (live ? " live" : "") + (h < 40 ? " thin" : "") + (h < 16 ? " tiny" : ""),
        style: "top:" + y(x.a) + ";height:" + Math.max(2, h - 1).toFixed(1) + "px",
        "data-label": (x.type === "gap" ? "未入力" : (x.name || "")) + "　" + T.fromMin(x.a) + "–" + T.fromMin(x.b) + "・" + T.dur(x.b - x.a),
        onclick: () => { if (!drag || !drag.moved) openSegSheet(x); }
      }, [
        el("span", { class: "vt-name", "data-late": x.type === "plan" && isLatePlan(x) ? "1" : null, text: x.type === "gap" ? (x.mname || "") : (x.name || "") + (h < 40 && h >= 16 && mtOf(x) && mtOf(x).location ? "・" + T.placeLabel(mtOf(x).location) : "") }),
        el("span", { class: "vt-time", text: T.fromMin(x.a) + "–" + (live ? "いま" : T.fromMin(x.b)) + "・" + T.dur(x.b - x.a) + (mtOf(x) && mtOf(x).location ? "・" + T.placeLabel(mtOf(x).location) : "") })
      ]);
      // 端が記録の開始・終了と一致するときだけ、つまんで動かせる
      if (f) {
        const ea = T.minOfDay(f.entry.a);
        if (Math.abs(ea - x.a) < 1) { blk.dataset.ea = f.entry.id; blk.append(handle("a", f, x, blk, sm)); }
        if (!live && f.entry.b != null && Math.abs(T.minOfDay(f.entry.b) - x.b) < 1) { blk.dataset.eb = f.entry.id; blk.append(handle("b", f, x, blk, sm)); }
        // 計測中の記録も下の端（いま）をつまめる。上へ動かすとその時刻で止める
        else if (live && !isPast() && Math.abs(x.b - sm.r.nowMin) < 1) { blk.dataset.eb = f.entry.id; blk.append(handle("b", f, x, blk, sm)); }
      }
      // カーソルを乗せている記録・予約は、Delete / Backspace で消せる
      const del = f ? { kind: "entry", id: f.entry.id } : x.type === "plan" && x.ref ? { kind: "plan", id: x.ref } : x.type === "meeting" && x.ref ? { kind: "meeting", id: x.ref } : null;
      if (del) { blk.onpointerenter = () => { hoverDel = del; }; blk.onpointerleave = () => { if (hoverDel === del) hoverDel = null; }; }
      // 会議も端をつまんで時刻を直せる（直した会議は、Outlookと同期し直しても動かさない）
      if (x.type === "meeting" && !live) {
        const mt = (T.day(S, vdate).meetings || []).find((q) => q.id === x.ref);
        if (mt && Math.abs(T.toMin(mt.start) - x.a) < 1) blk.append(meetingHandle("a", mt, blk, vdate));
        if (mt && Math.abs(T.toMin(mt.end) - x.b) < 1) blk.append(meetingHandle("b", mt, blk, vdate));
      }
      if (x.type === "plan") {
        const p = (T.day(S, today()).plans || []).find((q) => q.id === x.ref);
        if (p && (Math.abs(T.toMin(p.start) - x.a) < 1 || isLatePlan(x))) blk.append(planHandle("a", p, blk, x.a));   // 時間を過ぎた予約も上の端をつまめる
        if (p && Math.abs(T.toMin(p.end) - x.b) < 1) blk.append(planHandle("b", p, blk));
      }
      nodes.push(blk);
    }
    // 重なっている会議を列に分けて描く（左から開始の早い順。重なりがなくなったら左の列に戻る）
    if (ovIds.size) {
      const list = dayMs.filter((m) => ovIds.has(m.id)).sort((a, b) => T.toMin(a.start) - T.toMin(b.start) || T.toMin(b.end) - T.toMin(a.end));
      const groups = [];
      list.forEach((m) => { const g = groups.find((gg) => gg.some((o) => T.toMin(o.start) < T.toMin(m.end) && T.toMin(m.start) < T.toMin(o.end))); g ? g.push(m) : groups.push([m]); });
      groups.forEach((g) => {
        const colEnd = [];
        const col = new Map();
        g.forEach((m) => { let c = colEnd.findIndex((e) => e <= T.toMin(m.start)); if (c < 0) c = colEnd.length; colEnd[c] = T.toMin(m.end); col.set(m.id, c); });
        const n = colEnd.length;
        g.forEach((m) => {
          const a = Math.max(top, T.toMin(m.start)), b = Math.min(bottom, T.toMin(m.end));
          if (b - a < 1) return;
          const h = (b - a) * PX, c = col.get(m.id);
          const live = !!(run && run.entry.meetingId === m.id);
          const blk = el("div", {
            class: "vt-blk c-meeting ov" + (!past && a >= nowMin ? " future" : "") + (live ? " live" : "") + (h < 40 ? " thin" : "") + (h < 16 ? " tiny" : ""),
            style: "top:" + y(a) + ";height:" + Math.max(2, h - 1) + "px;left:calc(44px + (100% - 44px) * " + c + " / " + n + ");right:auto;width:calc((100% - 44px) / " + n + " - 3px)",
            "data-label": m.title + "　" + m.start + "–" + m.end,
            onclick: () => { if (drag && drag.moved) return; openSheet({ kind: "meeting", id: m.id, view: true }); }
          }, [el("span", { class: "vt-name", text: m.title }), h >= 40 ? el("span", { class: "vt-time", text: m.start + "–" + m.end + (m.location ? "・" + T.placeLabel(m.location) : "") }) : null].filter(Boolean));
          nodes.push(blk);
        });
      });
    }
    if (!past && nowMin >= top && nowMin <= bottom) nodes.push(el("div", { class: "vt-now", style: "top:" + y(nowMin) }, [el("span", { class: "vt-now-t", id: "vtNowT", text: T.clock(env.now()) })]));   // 現在時刻を「いま」の線に出す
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
    // 記録がないときも文字は出さない
  }

  // 予約の枠の上下の端をドラッグして時刻を変える
  function planHandle(edge, p, blk, segA) {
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
      // 開始は「いま」より前にもずらせる（時間を過ぎた予約の開始を直せるように）。終わりは開始より後ろ
      const minM = edge === "a" ? 0 : Math.max(other + snap(), date === realToday() ? Math.ceil(T.minOfDay(env.now()) / snap()) * snap() : 0), maxM = edge === "a" ? other - snap() : 24 * 60 - 5;
      drag = { moved: false, y0: ev.clientY, m: startMin };
      tip.hidden = false; tip.textContent = T.fromMin(startMin);
      blk.classList.add("dragging");
      const topPx = parseFloat(blk.style.top), hPx = parseFloat(blk.style.height);
      const move = (mv) => {
        const m = Math.max(minM, Math.min(maxM, Math.round((startMin + (mv.clientY - drag.y0) / PX) / snap()) * snap()));
        if (Math.abs(mv.clientY - drag.y0) > 3) drag.moved = true;
        drag.m = m;
        const d = (m - startMin) * PX;
        const shift = edge === "a" && segA != null ? (startMin - segA) * PX : 0;   // 見えているブロックの上端（時間を過ぎた予約は「いま」）からのずれ
        if (edge === "a") { blk.style.top = (topPx + d + shift) + "px"; blk.style.height = Math.max(2, hPx - d - shift) + "px"; }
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
  // 会議の枠の上下の端をドラッグして時刻を変える（会議の記録の端も一緒に動く）
  function meetingHandle(edge, mt, blk, date) {
    const hd = el("div", { class: "vt-h vt-h-" + edge, title: "ドラッグで時刻を変える" });
    const tip = el("div", { class: "vt-tip", hidden: "" });
    hd.append(tip);
    hd.addEventListener("pointerdown", (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      hd.setPointerCapture(ev.pointerId);
      const startMin = T.toMin(edge === "a" ? mt.start : mt.end), other = T.toMin(edge === "a" ? mt.end : mt.start);
      const minM = edge === "a" ? 0 : other + snap(), maxM = edge === "a" ? other - snap() : 24 * 60 - 5;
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
        mut((s) => T.setMeetingTime(s, date, mt.id, edge, m));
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
      const e = f.entry, date = f.date, liveEnd = edge === "b" && e.b == null;
      const startMin = edge === "a" ? T.minOfDay(e.a) : liveEnd ? sm.r.nowMin : T.minOfDay(e.b);
      // くっついている前後の記録：押し込むときは一緒に動かす（離れる向きなら動かさず、間が空く）
      const log = S.days[date].log;
      const neighbor = liveEnd ? null : log.find((o) => o !== e && (edge === "a" ? o.b != null && Math.abs(o.b - e.a) < T.MIN / 2 : Math.abs(o.a - e.b) < T.MIN / 2));
      const other = edge === "a" ? T.minOfDay(e.b == null ? env.now() : e.b) : T.minOfDay(e.a);
      let minM = edge === "a" ? 0 : other + snap(), maxM = edge === "a" ? other - snap() : Math.min(24 * 60, sm.r.nowMin);
      if (neighbor) {
        if (edge === "a") minM = Math.max(minM, T.minOfDay(neighbor.a) + snap());
        else maxM = Math.min(maxM, neighbor.b == null ? sm.r.nowMin - snap() : T.minOfDay(neighbor.b) - snap());
      }
      // 離れている前後の記録は飛び越えない（重ならないように、その手前で止める）
      log.forEach((o) => {
        if (o === e || o === neighbor) return;
        if (edge === "a" && o.b != null && o.b <= e.a + T.MIN / 2) minM = Math.max(minM, T.minOfDay(o.b));
        if (edge === "b" && o.a >= e.a + T.MIN / 2 && (e.b == null || o.a >= e.b - T.MIN / 2)) maxM = Math.min(maxM, T.minOfDay(o.a));
      });
      if (liveEnd) maxM = Math.min(maxM, Math.floor(sm.r.nowMin));   // いまより後ろには伸ばせない（上へ動かすと止める）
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
        // くっついている記録は、そちらへ押し込むときだけ一緒に動く。離れる向きに動かしたら、そのまま（間が空く）
        const follow = neighbor && (edge === "a" ? m < startMin : m > startMin);
        if (nb) {
          const dd = follow ? d : 0;
          if (edge === "a") nb.style.height = Math.max(2, nH + dd) + "px";
          else { nb.style.top = (nTop + dd) + "px"; nb.style.height = Math.max(2, nH - dd) + "px"; }
        }
        tip.textContent = T.fromMin(m) + (follow ? "（" + neighbor.name + "も）" : "");
      };
      const up = () => {
        hd.removeEventListener("pointermove", move);
        hd.removeEventListener("pointerup", up);
        hd.removeEventListener("pointercancel", up);
        const moved = drag.moved, m = drag.m;
        setTimeout(() => { drag = null; render(); }, 0);
        if (!moved || Math.abs(m - startMin) < 1) return;
        const at = T.atMin(date, m);
        if (liveEnd) { if (at < env.now() - T.MIN / 2) mut((s) => T.stopMeeting(s, env.now(), at)); return; }
        mut((s) => {
          T.updateEntry(s, e.id, edge === "a" ? { a: at } : { b: at });
          if (neighbor && (edge === "a" ? m < startMin : m > startMin)) T.updateEntry(s, neighbor.id, edge === "a" ? { b: at } : { a: at });   // 押し込んだときだけ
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
  // Delete / Backspace で消す：開いている記録・予約、なければカーソルを乗せている記録・予約。消したあと少しのあいだ「元に戻す」を出す
  let hoverDel = null, undoTimer = 0;
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Delete" && e.key !== "Backspace") return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    const c = sheetCtx ? (sheetCtx.kind === "entry" || sheetCtx.kind === "plan" || sheetCtx.kind === "meeting") && sheetCtx.id ? sheetCtx : null : hoverDel;
    if (!c) return;
    const md = blockModel(c, today());
    if (!md || !md.remove || md.remove.label !== "削除") return;
    e.preventDefault();
    const snap = JSON.stringify(S), label = md.draft && md.draft.name ? md.draft.name : (c.kind === "plan" ? "予約" : c.kind === "meeting" ? "会議" : "記録");
    hoverDel = null;
    mut((s) => md.remove.run(s, Object.assign({}, md.draft)));
    if (sheetCtx) closeSheet();
    showUndo(label + " を消しました", () => mut((s) => { Object.keys(s).forEach((k) => delete s[k]); Object.assign(s, JSON.parse(snap)); }));
  });
  // 欠席にする（元に戻すを出す）
  function absentNow(md) {
    const snap = JSON.stringify(S), name = md.draft && md.draft.name ? md.draft.name : "会議";
    mut((s) => md.absent(s));
    closeSheet();
    showUndo(name + " を欠席にしました", () => mut((s) => { Object.keys(s).forEach((k) => delete s[k]); Object.assign(s, JSON.parse(snap)); }));
  }
  function showUndo(text, undo) {
    let box = $("undoToast");
    if (!box) { box = el("div", { id: "undoToast", class: "undo-toast", role: "status" }); document.body.append(box); }
    clearTimeout(undoTimer);
    box.replaceChildren(el("span", { text }), el("button", { type: "button", text: "元に戻す", onclick: () => { clearTimeout(undoTimer); box.hidden = true; undo(); } }));
    box.hidden = false;
    undoTimer = setTimeout(() => { box.hidden = true; }, 6000);
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sheetCtx) closeSheet(); });

  // 未入力はすぐ編集画面。記録・予約・会議は、まず中身のプレビュー（右上の「編集」で編集画面へ）
  function openSegSheet(x) {
    if (x.type === "plan") return openSheet({ kind: "plan", id: x.ref, view: true });
    if (x.type === "gap") openSheet({ kind: "gap", a: x.a, b: x.b, mref: x.mref || null });
    else if (x.type === "meeting" && !T.findEntry(S, x.ref)) openSheet({ kind: "meeting", id: x.ref, view: true });
    else if (x.type === "lunch") { if (x.ref === "lunch") { $("hoursCard").hidden = false; render(); $("hoursCard").scrollIntoView({ behavior: "smooth" }); } else openSheet({ kind: "meeting", id: x.ref, view: true }); }
    else if (x.ref) openSheet({ kind: "entry", id: x.ref, view: true });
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

  // ---------- 同じ編集画面：記録（進行中・過去）・予約・会議・未入力 ----------
  // どれも「時刻・名前・区分・業務の種類」を同じ形で編集し、保存で反映する。止められるものには停止ボタンを出す
  function blockModel(c, date) {
    const d = T.day(S, date), now = env.now();
    const isToday = date === realToday();
    if (c.kind === "entry") {
      const f = T.findEntry(S, c.id);
      if (!f) return null;
      const e = f.entry, live = e.b == null;
      return {
        status: live ? (e.meetingId ? "会議・進行中" : "進行中") : "記録",
        draft: { name: e.name, kind: T.kindOf(e.kind), project: T.typeOf(S, e.project), start: T.clock(e.a), end: live ? "" : T.clock(e.b) },
        live,
        save: (s, dr) => {
          const ee = T.findEntry(s, e.id).entry;
          if (dr.name !== ee.name) { const t = T.addTask(s, dr.name, dr.project, dr.kind); T.applyEntryTask(s, e.id, Object.assign({}, t, { kind: dr.kind, project: dr.project })); }
          T.setEntryKind(s, e.id, dr.kind);
          T.setEntryType(s, e.id, dr.project);
          const patch = { a: T.atMin(f.date, T.toMin(dr.start)) };
          if (!live && dr.end) patch.b = T.atMin(f.date, T.toMin(dr.end));
          T.updateEntry(s, e.id, patch);
        },
        remove: { label: "削除", run: (s) => T.deleteEntry(s, e.id) },
        // 離席は手動で指定する：終わった記録を「離席」にする（未入力の枠の「離席にする」と同じ）
        away: !live && e.kind !== "away" && !e.meetingId ? (s) => T.updateEntry(s, e.id, { kind: "away", name: "離席", taskId: null, project: "", override: true }) : null,
        stop: live ? (s) => T.stopMeeting(s, env.now()) : null,
        // 過去の記録：同じ名前・区分・業務の種類で、いまから新しく始める（今日だけ）
        startNow: !live && isToday && T.kindOf(e.kind) !== "meeting" && e.kind !== "away" ? () => beginTask((s) => { const t = T.addTask(s, e.name, e.project, e.kind); return Object.assign({}, t, { kind: T.kindOf(e.kind), project: e.project }); }) : null,
        // 会議の記録は会議の場所と入口。会議から変えた記録は、記録に残した場所と入口
        place: T.placeLabel((T.meetingOf(S, f.date, e) || e).location), join: (T.meetingOf(S, f.date, e) || e).joinUrl || T.urlInPlace((T.meetingOf(S, f.date, e) || e).location)
      };
    }
    if (c.kind === "plan") {
      const p = c.id ? (d.plans || []).find((x) => x.id === c.id) : null;
      if (c.id && !p) return null;
      const overdue = p && !p.started && isToday && T.toMin(p.start) <= T.minOfDay(now);
      return {
        status: p ? (overdue ? "予約・まだ始めていません" : "予約") : "予約する",
        draft: p ? { name: p.name, kind: T.kindOf(p.kind), project: T.typeOf(S, p.project), start: p.start, end: p.end } : { name: "", kind: "think", project: T.defaultType(S), start: c.start, end: c.end },
        save: (s, dr) => {
          // 始めたことのある予約でも、開始をいまより後ろに入れ直したら「まだ始めていない」に戻す（時間が来たらまた知らせる）
          const fresh = !p || T.atMin(date, T.toMin(dr.start)) > env.now();
          T.savePlan(s, date, Object.assign(p ? { id: p.id, started: fresh ? false : p.started } : {}, dr, fresh ? { dismissed: false, notified: false } : {})); T.rememberType(s, s.tasks.find((x) => x.name === dr.name), dr.project); },
        remove: p ? { label: "削除", run: (s) => T.deletePlan(s, date, p.id) } : null,
        startNow: p && isToday ? () => beginPlan(p.id) : null,
        place: p ? T.placeLabel(p.location) : "", join: p ? p.joinUrl || T.urlInPlace(p.location) : ""
      };
    }
    if (c.kind === "meeting") {
      const m = d.meetings.find((x) => x.id === c.id);
      if (!m) return null;
      const inProgress = isToday && !m.skip && !m.ended && T.toMin(m.start) <= T.minOfDay(now) && T.minOfDay(now) < T.toMin(m.end);
      return {
        status: inProgress ? "会議・進行中" : "会議（Outlook）",
        draft: { name: m.title, kind: "meeting", project: T.typeOf(S, m.project), start: m.start, end: m.end },
        save: (s, dr) => {
          if (dr.kind !== "meeting") { T.convertMeeting(s, date, m.id, dr, env.now()); return; }
          const mm = T.day(s, date).meetings.find((x) => x.id === m.id);
          Object.assign(mm, { title: dr.name, start: dr.start, end: dr.end });
          if (T.typeOf(s, mm.project) !== dr.project) T.setMeetingType(s, date, m.id, dr.project);
        },
        remove: { label: "削除", run: (s) => T.deleteMeeting(s, date, m.id) },   // まだ始まっていない会議は、同期し直すと戻る（予約と同じ）
        // 欠席：会議を出さないようにして、同期し直しても戻さない（削除は、まだ始まっていなければ同期で戻る）。記録のある会議には出さない
        absent: !S.days[date].log.some((e) => e.meetingId === m.id) ? (s) => T.deleteMeeting(s, date, m.id, true) : null,
        startNow: isToday && !m.ended && !(T.findRunning(S) && T.findRunning(S).entry.meetingId === m.id) && T.toMin(m.start) <= T.minOfDay(now) && T.minOfDay(now) < T.toMin(m.end) ? () => mut((s) => T.startMeetingNow(s, date, m.id, env.now())) : null,
        stop: inProgress && T.findRunning(S) && T.findRunning(S).entry.meetingId === m.id ? (s) => T.stopMeeting(s, env.now()) : null,   // 計測中の会議だけ止められる
        note: "同じ会議（定例の別の回も）は、次から同じ業務の種類になります",
        place: T.placeLabel(m.location), join: m.joinUrl || T.urlInPlace(m.location),
        overlaps: T.overlapsOf(S, date, m), date, mid: m.id
      };
    }
    if (c.kind === "gap") {
      // 計測していない過去の会議：最初から会議の名前・区分で、保存すると会議として記録する
      const gm = c.mref && d.meetings.find((x) => x.id === c.mref);
      return {
        absent: gm ? (s) => T.deleteMeeting(s, date, gm.id, true) : null,   // 出なかった会議：名前を消して、同期し直しても戻さない
        status: gm ? "未入力（会議：" + gm.title + "）" : "未入力",
        draft: gm ? { name: gm.title, kind: "meeting", project: T.typeOf(S, gm.project), start: T.fromMin(c.a), end: T.fromMin(c.b) }
          : { name: "", kind: "work", project: T.defaultType(S), start: T.fromMin(c.a), end: T.fromMin(c.b) },
        save: (s, dr) => {
          const t = T.addTask(s, dr.name, dr.project, dr.kind); T.rememberType(s, t, dr.project);
          T.assignGap(s, date, T.atMin(date, T.toMin(dr.start)), T.atMin(date, T.toMin(dr.end)), Object.assign({}, t, { kind: dr.kind, project: dr.project }, gm ? (T.kindOf(dr.kind) === "meeting" ? { meetingId: gm.id } : { location: gm.location || "", joinUrl: gm.joinUrl || "" }) : {}));   // 会議として記録しないときも、場所と入口は残す
        },
        remove: { label: "離席にする", run: (s, dr) => T.assignGap(s, date, T.atMin(date, T.toMin(dr.start)), T.atMin(date, T.toMin(dr.end)), { id: null, name: "離席", kind: "away" }) }
      };
    }
    return null;
  }
  // プレビュー：名前・時刻・区分・業務の種類（会議なら場所とZoom）。止める・始めるはここからもできる
  function blockPreview(c, md, kids) {
    const dr = md.draft;
    const k = T.kindOf(dr.kind);
    const len = dr.start && (dr.end || md.live) ? (md.live ? T.minOfDay(env.now()) : T.toMin(dr.end)) - T.toMin(dr.start) : 0;
    kids.push(
      el("div", { class: "sheet-head" }, [
        el("span", { class: "st" + (md.live || /進行中/.test(md.status) ? " live" : ""), text: md.status }),
        el("button", { type: "button", class: "edit-btn", "aria-label": "編集", onclick: () => { c.view = false; c.draft = null; refreshSheet(); } }, [
          (() => { const d = document.createElement("span"); d.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 2.5l2.5 2.5L6 12.5H3.5V10z"/><path d="M9.5 4l2.5 2.5"/></svg>'; return d.firstChild; })(),
          "編集"])
      ]),
      el("div", { class: "pv-name" }, [el("span", { class: "pv-dot k-" + k }), el("b", { text: dr.name || "（名前なし）" })]),
      el("div", { class: "pv-meta" }, [
        el("span", { text: dr.start + "–" + (md.live ? "いま" : dr.end) + (len > 0 ? "・" + T.dur(len) : "") }),
        el("span", { class: "pv-chip k-" + k, text: T.KIND_LABEL[k] }),
        el("span", { class: "pv-chip pv-ty", text: T.shortType(dr.project) })
      ]),
      md.place || md.join ? el("div", { class: "place" }, [
        el("span", { class: "muted", text: md.place ? "場所：" + md.place : "" }),
        md.join ? el("button", { type: "button", class: "join-btn", text: T.joinLabel(md.join) + "に入る", onclick: () => env.openUrl(md.join) }) : null
      ]) : null,
      // 重なっている会議（見るだけ。出る・出ないの選択はしない）
      md.overlaps && md.overlaps.length ? el("div", { class: "overlaps" }, [el("span", { class: "muted", text: "重なっている会議" })].concat(md.overlaps.map((o) => el("div", { class: "ov-row" }, [
        el("span", { text: o.start + "–" + o.end + "　" + o.title })])))) : null,
      md.stop || md.startNow || md.absent ? el("div", { class: "row-end" }, [
        md.absent ? el("button", { type: "button", text: "欠席", title: "この会議を出さない（同期し直しても戻りません）", onclick: () => absentNow(md) }) : el("span"),
        el("div", { class: "row-actions" }, [
        md.stop ? el("button", { type: "button", class: "stop-btn", text: "■ 停止", onclick: () => { mut((s) => md.stop(s)); closeSheet(); } }) : null,
        md.startNow ? el("button", { type: "button", class: "primary", text: "▶ いま開始", onclick: () => { closeSheet(); md.startNow(); } }) : null
      ])]) : null);
  }
  function blockSheet(c, kids) {
    const date = today();
    const md = blockModel(c, date);
    if (!md) { closeSheet(); return false; }
    if (c.view) { blockPreview(c, md, kids); return true; }
    const cur = c.draft = c.draft || md.draft;
    const nm = el("input", { type: "text", class: "name-input", "aria-label": "名前" });
    nm.value = cur.name;
    // 入力のたびに候補を絞り直す（日本語の変換中は待つ）
    const onName = () => {
      cur.name = nm.value;
      const ss = nm.selectionStart, se = nm.selectionEnd, dir = nm.selectionDirection;   // キャレットの位置を覚えておく
      const t = S.tasks.find((x) => x.name === nm.value.trim());
      if (t && c.kind !== "meeting") cur.project = T.typeOf(S, t.project);   // 区分は選んでいるまま（同じ名前でも予測の区分に変えない）
      else if (!t) { const k = T.typeByKeyword(S, nm.value); if (k) cur.project = k; }   // DRE・NRE などが入っていれば種類を合わせる
      refreshSheet();
      const n = $("sheet").querySelector(".name-input");
      if (n) { n.focus(); const L = n.value.length; n.setSelectionRange(Math.min(ss ?? L, L), Math.min(se ?? L, L), dir || "none"); }   // 末尾に飛ばさず、元の位置に戻す
    };
    nm.oninput = (ev) => { if (!ev.isComposing) onName(); };
    nm.addEventListener("compositionend", onName);
    // 名前の候補は入力欄の下にボタンで出す（いまの区分で過去2週間に使った名前・最大8件。入力中はそれで絞る）
    const sugg = recentPool(c.kind === "meeting" ? "meeting" : cur.kind, (nm.value || "").trim() && !S.tasks.some((t) => t.name === nm.value.trim()) ? nm.value.trim().toLowerCase() : "", 9)
      .filter((t) => t.name !== cur.name).slice(0, 8);
    // 入力欄を押すと下にプルダウンで開く（入力中も開いたまま）
    const list = el("ul", { class: "name-dd", role: "listbox" }, sugg.map((t) => el("li", { role: "option",
      onmousedown: (ev) => { ev.preventDefault(); cur.name = t.name; if (c.kind !== "meeting") { cur.kind = t.kind; cur.project = T.typeOf(S, t.project); } c.ddOpen = false; refreshSheet(); } }, [
      el("span", { class: "tag k-" + t.kind, text: T.KIND_LABEL[t.kind] }), el("span", { class: "nm", text: t.name })])));
    // いつも入力欄の上に開き、入りきらなければ中でスクロールする
    const place = () => {
      if (list.hidden) return;
      const r = nm.getBoundingClientRect(), below = window.innerHeight - r.bottom - 8, above = r.top - 8;
      const up = true;   // 編集画面は画面の下にあるので、いつも上に開く
      // 編集画面の外にはみ出しても切れないように、画面に対して位置を決める
      Object.assign(list.style, { position: "fixed", left: r.left + "px", width: r.width + "px", right: "auto",
        top: up ? "auto" : (r.bottom + 4) + "px", bottom: up ? (window.innerHeight - r.top + 4) + "px" : "auto",
        maxHeight: Math.max(120, Math.floor((up ? above : below) - 4)) + "px" });
    };
    list.hidden = !(c.ddOpen && sugg.length);
    if (!list.hidden) requestAnimationFrame(place);
    $("sheet").onscroll = place;   // 編集画面がスクロールしたら位置を合わせ直す
    nm.addEventListener("focus", () => { c.ddOpen = true; list.hidden = !sugg.length; place(); });
    nm.addEventListener("blur", () => setTimeout(() => { c.ddOpen = false; list.hidden = true; }, 120));
    const names = null;
    const ts = (v, set) => { const i = el("input", { type: "time", step: "300" }); i.value = v; i.onchange = () => i.value && set(i.value); return i; };
    const save = () => {
      cur.name = nm.value.trim();
      if (!cur.name) cur.name = T.KIND_LABEL[c.kind === "meeting" ? "meeting" : cur.kind] || "作業";   // 名前はどこでも任意（空なら区分の名前にする）
      if (!cur.name) { nm.focus(); return; }
      if (cur.end && T.toMin(cur.end) <= T.toMin(cur.start)) return;
      mut((s) => md.save(s, Object.assign({}, cur)));
      closeSheet();
    };
    nm.onkeydown = (ev) => { if (ev.key === "Enter" && !ev.isComposing) save(); };
    kids.push(
      el("div", { class: "sheet-head" }, [el("span", { class: "st" + (md.live || /進行中/.test(md.status) ? " live" : ""), text: md.status })]),
      // 時刻は編集画面では変えない（タイムラインのドラッグで変える）
      el("div", { class: "times ro" }, [el("span", { text: cur.start }), el("span", { text: "〜" }), el("span", { text: md.live ? "いま" : cur.end })]),
      el("div", { class: "name-wrap" }, [nm, list]),
      kindChips(cur.kind, (k) => { cur.kind = k; refreshSheet(); }),
      typeChips(cur.project, (t) => { cur.project = t; refreshSheet(); }),
      md.note ? el("div", { class: "muted", text: md.note }) : null,
      el("div", { class: "row-end" }, [
        el("div", { class: "row-actions" }, [
          md.remove ? el("button", { type: "button", class: "danger", text: md.remove.label, onclick: () => { mut((s) => md.remove.run(s, Object.assign({}, cur))); closeSheet(); } }) : null,
          md.away ? el("button", { type: "button", text: "離席にする", onclick: () => { mut((s) => md.away(s)); closeSheet(); } }) : null,
          md.absent ? el("button", { type: "button", text: "欠席", title: "この会議を出さない（同期し直しても戻りません）", onclick: () => absentNow(md) }) : null
        ]),
        el("div", { class: "row-actions" }, [
          md.stop ? el("button", { type: "button", class: "stop-btn", text: "■ 停止", onclick: () => { mut((s) => { md.save(s, Object.assign({}, cur, { name: cur.name || md.draft.name })); md.stop(s); }); closeSheet(); } }) : null,
          md.startNow ? el("button", { type: "button", text: "▶ いま開始", onclick: () => { closeSheet(); md.startNow(); } }) : null,
          el("button", { type: "button", class: "primary", text: "保存", onclick: save })
        ])
      ]));
    return true;
  }

  function refreshSheet() {
    const c = sheetCtx, sh = $("sheet"), date = today();
    if (!c) return;
    const kids = [];
    if (c.kind === "plan" || c.kind === "gap" || c.kind === "entry" || c.kind === "meeting") {
      if (!blockSheet(c, kids)) return;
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
    sh.replaceChildren(...kids.filter(Boolean));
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
      let r;
      await mut((s) => { r = T.applyOutlook(s, date, evs, env.now()); });
      syncMsg(r.text);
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
  const SET = { sEvery: "outlookEvery", sStart: "start", sEnd: "end", sLunchS: "lunchStart", sLunchE: "lunchEnd", sRound: "roundMin", sLogRound: "logRoundMin", sWorkCats: "workCats", sTypes: "workTypes", sLeaveFull: "leaveFull", sLeaveAm: "leaveAm", sLeavePm: "leavePm", sReport: "reportPageId", sView: "viewPageId" };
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
      const r = await env.pushNow(await env.target(S));
      b.textContent = "送りました";
      $("arcStatus").textContent = r && r.reason === "nothing" ? "送るものはありません（前回から変わっていません）"
        : "送りました（" + ((r && r.sent) || 0) + "日分。今日の分は途中まで。送るたびに上書きし、翌日に確定した分で置き換わります）";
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
  // 読み込んだ会議の確認：場所とオンライン会議のURLが取れているか
  function renderMeetingCheck() {
    const date = today(), d = T.day(S, date);
    $("mtSource").textContent = !d.fetchedAt ? "この日はまだOutlookから読み込んでいません（右上の同期のアイコン）"
      : T.dateLabel(date) + "・" + T.clock(d.fetchedAt) + " に読み込み（" + (d.fetchSource === "screen" ? "画面の表示から。場所やURLが取れないことがあります" : d.fetchSource === "own" ? "自分の予定表から" : "読み込み方は不明") + "）";
    const ms = d.meetings.filter((m) => !m.allDay);
    $("mtCheck").replaceChildren(...(ms.length ? ms.map((m) => el("li", {}, [
      el("b", { text: m.start + " " + m.title }),
      el("span", { class: m.location ? "" : "none", text: "場所：" + (T.placeLabel(m.location) || "なし") }),
      m.joinUrl ? el("a", { href: m.joinUrl, target: "_blank", rel: "noopener", text: T.joinLabel(m.joinUrl) + "：" + m.joinUrl.replace(/^https:\/\//, "").slice(0, 40) + (m.joinUrl.length > 48 ? "…" : "") }) : el("span", { class: "none", text: "URL：なし" })
    ])) : [el("li", { class: "none", text: "会議はありません" })]));
  }
  function renderSettings() {
    applyTheme(S.settings.theme);
    if (!$("settingsCard").hidden) renderMeetingCheck();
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
  for (const id in CHK) $(id).onchange = (e) => mut((s) => { s.settings[CHK[id]] = e.target.checked; });

  // ---------- 開いたときの会議の判定 ----------
  // 拡張を開いたとき・戻ってきたときにも、会議の開始を判定する（裏の処理と同じ）
  // 始まって5分以内の会議は自動で始める。それより時間がたっている会議は、作業のバーの下で確かめる
  const askedLate = new Set();
  async function checkMeetings() {
    if (viewDate) return;
    const now = env.now();
    const a = T.autoStop(S, now), b = T.autoMeeting(S, now);
    if (a || b) { await env.save(S); render(); if (b) syncMsg("会議が始まりました：" + b.title); return; }
    const run = T.findRunning(S);
    const date = realToday(), m = T.minOfDay(now);
    // いま進行中で、まだ始めていない会議（途中で終えたものは除く）
    const active = T.day(S, date).meetings.filter((x) => !x.skip && !x.ended && !x.allDay && !x.isBreak && T.toMin(x.start) <= m && m < T.toMin(x.end));
    const waiting = active.filter((x) => !x.started && !(run && run.entry.meetingId === x.id) && !askedLate.has(x.id));
    if (!waiting.length) return;
    // 開始時刻が同じで重なっている会議は、自動でも確認でも始めない（プレビューの「▶ いま開始」で自分で始める）
    waiting.filter((x) => T.sameStart(S, date, x).length).forEach((x) => askedLate.add(x.id));
    const one = waiting.filter((x) => !askedLate.has(x.id));
    if (!one.length) return;
    const mt = one[0];
    askedLate.add(mt.id);
    setAsk({ text: "会議が始まっています：" + mt.title + "（" + mt.start + "〜）", buttons: [
      ["会議を始める（" + mt.start + "から）", () => mut((s) => T.startMeetingAt(s, date, mt.id)), true],
      ["始めない", null]] });
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkMeetings(); });
  window.addEventListener("focus", () => checkMeetings());

  // ---------- 時計 ----------
  render();
  checkMeetings();
  autoOutlook();
  setInterval(renderNow, 1000);
  setInterval(checkMeetings, 5000);   // 開いている間も、会議の開始・重なりを確かめる
  setInterval(render, 30000);
  let resizeT = 0;
  window.addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(render, 150); });
})();
