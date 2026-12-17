/* 業務カウントダウン：データと計算（DOMを使わない。サイドパネルとバックグラウンドの両方で読む） */
(function (g) {
  "use strict";
  const pad = (n) => String(n).padStart(2, "0");
  const MIN = 60000;

  function dateStr(t) { const d = new Date(t); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function toMin(hhmm) { const m = /^(\d{1,2}):(\d{2})/.exec(hhmm || ""); return m ? +m[1] * 60 + +m[2] : null; }
  function fromMin(m) { m = Math.round(m); return pad(Math.floor(m / 60)) + ":" + pad(((m % 60) + 60) % 60); }
  function minOfDay(t) { const d = new Date(t); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; }
  function atMin(date, min) { const [y, mo, d] = date.split("-").map(Number); return new Date(y, mo - 1, d).getTime() + Math.round(min * MIN); }
  function clock(t) { return fromMin(Math.floor(minOfDay(t))); }
  function dur(min) { min = Math.max(0, Math.round(min)); return Math.floor(min / 60) + ":" + pad(min % 60); }
  function hours(min, unit) { const u = unit || 15; const r = Math.round(min / u) * u; return String(+(r / 60).toFixed(2)); }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const WD = ["日", "月", "火", "水", "木", "金", "土"];
  // 入力する区分（未入力は自動）。古い記録の misc（雑務）は作業として扱う
  const KINDS = [
    { k: "work", name: "作業" }, { k: "think", name: "検討" }, { k: "talk", name: "相談" }, { k: "meeting", name: "会議" }
  ];
  const KIND_LABEL = { work: "作業", think: "検討", talk: "相談", meeting: "会議", away: "離席", gap: "未入力" };
  const kindOf = (k) => (k === "think" || k === "talk" || k === "meeting" || k === "away" || k === "break") ? k : "work";
  function dateLabel(date) { const [y, m, d] = date.split("-").map(Number); return m + "/" + d + "（" + WD[new Date(y, m - 1, d).getDay()] + "）"; }

  function defaults() {
    return {
      version: 1,
      settings: {
        start: "09:30", end: "18:30", lunch: true, lunchStart: "12:00", lunchEnd: "13:00",
        logRoundMin: 5, viewPageId: "", cfBase: "", theme: "",
        leaveFull: "全休、一日休、終日休、有給、有休、年休、休暇、代休、振休、特休", leaveAm: "午前休、午前半休、AM休", leavePm: "午後休、午後半休、PM休", workTypes: "プロジェクト業務、基礎研究（DRE）、非開発業務（NRE）", reportPageId: "", restMin: 5, idleMin: 5, gapMin: 3, roundMin: 15, autoOutlook: true, outlookEvery: "15", endChime: true, workCats: "制作、作業"
      },
      tasks: [],
      days: {},
      idle: null,        // { since }
      pendingAway: null  // { a, b }
    };
  }
  function normalize(s) {
    const d = defaults();
    if (!s || typeof s !== "object") return d;
    s.settings = Object.assign(d.settings, s.settings || {});
    s.tasks = Array.isArray(s.tasks) ? s.tasks : d.tasks;
    s.tasks.forEach((t) => { t.kind = kindOf(t.kind); });
    s.days = s.days || {};
    s.archive = s.archive || {};
    s.meetingTypes = s.meetingTypes || {};
    for (const k in s.days) s.days[k].plans = s.days[k].plans || [];
    renameType(s, "チーム作業", "プロジェクト業務");
    delete s.settings.pomo; delete s.settings.focusMin; delete s.pomo;   // ポモドーロはやめた
    mergeAdjacent(s);
    // 名前に DRE・NRE などが入っているのに既定の種類のままの候補は、その種類に直す
    s.tasks.forEach((t) => { if (!t.typeSet && (t.project === defaultType(s) || !t.project)) { const k = typeByKeyword(s, t.name); if (k) t.project = k; } });
    return s;
  }

  // 種類の名前を変えた（チーム作業→プロジェクト業務）。記録・記憶・設定をまとめて置き換える
  function renameType(s, from, to) {
    if (!String(s.settings.workTypes || "").includes(from)) return;
    s.settings.workTypes = String(s.settings.workTypes).split(from).join(to);
    const kw = s.settings.typeKeywords || {};
    if (kw[from] != null) { kw[to] = kw[from]; delete kw[from]; }
    s.tasks.forEach((t) => { if (t.project === from) t.project = to; });
    for (const k in s.meetingTypes) if (s.meetingTypes[k] === from) s.meetingTypes[k] = to;
    for (const d in s.days) {
      s.days[d].log.forEach((e) => { if (e.project === from) e.project = to; });
      s.days[d].meetings.forEach((m) => { if (m.project === from) m.project = to; });
    }
  }
  function day(state, date) {
    if (!state.days[date]) {
      const st = state.settings;
      state.days[date] = {
        start: st.start, end: st.end,
        lunch: st.lunch ? { start: st.lunchStart, end: st.lunchEnd } : null,
        meetings: [], log: [], plans: [], confirmed: true, fetchedAt: 0
      };
    }
    return state.days[date];
  }
  function running(state, date) {
    const d = state.days[date];
    return d ? d.log.find((e) => e.b == null) || null : null;
  }
  function findRunning(state) {
    for (const date of Object.keys(state.days).sort().reverse()) {
      const r = running(state, date);
      if (r) return { date, entry: r };
    }
    return null;
  }

  // ---------- 操作 ----------
  // ログの時刻は丸める（既定5分）。開始も止めたときも、同じ単位で切り捨て（10:33→10:30）
  function logUnit(state) { return Math.max(1, +state.settings.logRoundMin || 5) * MIN; }
  function floorTs(state, t) { const u = logUnit(state); return Math.floor(t / u) * u; }
  function nearTs(state, t) { const u = logUnit(state); return Math.round(t / u) * u; }
  function stop(state, now, at) {
    const r = findRunning(state);
    if (!r) return null;
    let b = at != null ? at : floorTs(state, now);   // 止めた時刻は丸めの単位で切り捨て（開始・会議を止めたとき・次を始めたときと同じ単位）
    if (at == null && b <= r.entry.a) b = Math.max(r.entry.a + MIN, now);   // 1単位に満たないときは、いまで止める（未来の時刻にしない）
    r.entry.b = b;
    if (r.entry.b - r.entry.a < MIN) state.days[r.date].log = state.days[r.date].log.filter((e) => e !== r.entry);
    return r.entry;
  }
  function start(state, task, now, opts) {
    let a = opts && opts.exact ? now : floorTs(state, now);   // 会議はその開始時刻ちょうどから（丸めない）
    const run = findRunning(state);
    if (run) stop(state, now, Math.max(a, run.entry.a));          // 切り替え：前の作業はこの開始時刻で終わる
    const date = dateStr(now);
    const d = day(state, date);
    // 直前に止めた作業の終わり（切り上がっていることがある）と重ならないように
    const lastEnd = d.log.reduce((m, e) => (e.b != null && e.b <= now + logUnit(state) && e.b > m ? e.b : m), 0);
    if (lastEnd > a) {
      if (lastEnd <= now) a = lastEnd;
      else {   // 前の記録の終わりが切り上げで「いま」より後ろ：新しい記録が未来から始まらないよう、前の記録をこの開始で終える
        d.log.forEach((e) => { if (e.b === lastEnd && e.a < a) e.b = a; });
        if (d.log.some((e) => e.b === lastEnd)) a = lastEnd;   // 前の記録が短すぎて縮められないときだけ後ろから
      }
    }
    d.confirmed = true;
    // 同じ作業にすぐ戻ったら、前の記録をつなげて続ける
    const prev = d.log.find((e) => e.b === a && (task.id ? e.taskId === task.id : e.name === task.name) && e.kind === kindOf(task.kind) && (e.project || "") === (task.project || "") && !e.meetingId && !e.planId);
    if (prev) { prev.b = null; if (task.id) { const t = state.tasks.find((x) => x.id === task.id); if (t) t.last = now; } return prev; }
    const kind = kindOf(task.kind);
    const e = { id: uid(), kind, taskId: task.id || null, name: task.name, project: task.project || "", a, b: null };
    d.log.push(e);
    if (task.id) { const t = state.tasks.find((x) => x.id === task.id); if (t) t.last = now; }
    return e;
  }
  // 自動で止める：会議が始まったら、その時刻で今の作業（会議を含む）を終える。会議は会議の終わりで止まる
  const LATE_START = 5;   // 会議を自動で始める・切り替えるのは、開始から何分以内か
  function autoStop(state, now) {
    const r = findRunning(state);
    if (!r) return null;
    const d = state.days[r.date];
    const cuts = [];
    // 会議以外は、終業時刻や予約の終わりでは止めない（■を押すまで続く）。会議が始まったときだけ切り替わる
    d.meetings.forEach((m) => {
      if (m.skip || m.ended || m.started || m.allDay || m.isBreak || toMin(m.start) == null) return;
      if (sameStart(state, r.date, m).length) return;   // 開始時刻が同じ会議が重なっているときは、自動では始めない（自分で始める）
      const at = atMin(r.date, toMin(m.start));
      // 始まってから5分以内のときだけ切り替える（あとから読み込んだ会議や、パソコンが止まっていた間の会議で、さかのぼって止めない）
      if (at > r.entry.a && now - at <= LATE_START * MIN) cuts.push({ at, reason: "meeting", title: m.title });
    });
    const own = r.entry.meetingId && d.meetings.find((x) => x.id === r.entry.meetingId);
    if (own) { const at = atMin(r.date, toMin(own.end)); if (at > r.entry.a) cuts.push({ at, reason: "meetingEnd", title: own.title }); }
    const hit = cuts.filter((c) => c.at <= now).sort((a, b) => a.at - b.at)[0];
    if (!hit) return null;
    const name = r.entry.name;
    stop(state, now, hit.at);
    // 会議の途中で別の会議が始まって切り替えたら、前の会議はそこで終わり
    if (own && hit.reason === "meeting") closeMeetingAt(own, minOfDay(hit.at));
    return Object.assign({ name }, hit);
  }
  // 開始の beforeMin 分前〜開始までの会議で、まだ知らせていないもの（時刻が変わったらもう一度知らせる）
  function meetingsSoon(state, now, beforeMin) {
    const d = state.days[dateStr(now)];
    if (!d) return [];
    const m = minOfDay(now);
    return d.meetings.filter((x) => !x.skip && !x.ended && !x.allDay && !x.isBreak && x.soonNotified !== x.start &&
      toMin(x.start) - beforeMin <= m && m < toMin(x.start));
  }
  // 開始時刻になった会議（開始から5分以内）で、まだ「時間です」を知らせていないもの
  function meetingsStarting(state, now) {
    const d = state.days[dateStr(now)];
    if (!d) return [];
    const m = minOfDay(now);
    return d.meetings.filter((x) => !x.skip && !x.ended && !x.allDay && !x.isBreak && x.nowNotified !== x.start &&
      toMin(x.start) <= m && m < Math.min(toMin(x.start) + 5, toMin(x.end)));
  }
  // 予約（事前に時間を決めた作業・検討）：開始時刻になったら、その時刻から計測を始める
  // 予約は自動では始めない。開始時刻を過ぎて、まだ始めていない予約を返す（通知・確認用）
  function duePlans(state, now) {
    const d = state.days[dateStr(now)];
    if (!d || !d.plans) return [];
    const m = minOfDay(now);
    // 始めたことがあっても、会議などで止まって計測していなければ、予約の時間内はもう一度出す（■で止めたときは予約の終わりが縮むので出ない）
    return d.plans.filter((x) => !x.dismissed && !x.stopped && toMin(x.start) <= m && m < toMin(x.end) &&
      (!x.started || !d.log.some((e) => e.planId === x.id && e.b == null)));
  }
  // これからの予約（まだ始めていないもの）
  function upcomingPlans(state, now) {
    const d = state.days[dateStr(now)];
    if (!d || !d.plans) return [];
    const m = minOfDay(now);
    return d.plans.filter((x) => !x.started && toMin(x.end) > m).sort((a, b) => toMin(a.start) - toMin(b.start));
  }
  // 予約を手動で始める（早めに始めてもよい）。いま会議中なら、その会議はいまで終わったことにする
  function startPlan(state, id, now) {
    const date = dateStr(now);
    const d = day(state, date);
    const p = (d.plans || []).find((x) => x.id === id);
    if (!p) return null;
    endMeetingEarly(state, now);
    p.started = true;
    // 予約の開始時刻を過ぎてから始めたら、予約の開始から「いま」までの未入力をこの予約で埋める
    // （何かを計測中なら埋めない。記録・会議・昼休みのあるところは避け、その後ろから埋める）
    let from = null;
    const ps = atMin(date, toMin(p.start));
    if (!findRunning(state) && ps < floorTs(state, now)) {
      from = Math.max(ps, atMin(date, toMin(d.start)));   // 勤務の開始より前は埋めない
      d.log.forEach((e) => { if (e.a < now && e.b != null && e.b > from) from = e.b; });
      d.meetings.forEach((m) => { if (m.skip || m.allDay) return; const me = atMin(date, toMin(m.end)), ms = atMin(date, toMin(m.start)); if (ms < now && me > from) from = Math.min(me, now); });
      if (d.lunch) { const ls = atMin(date, toMin(d.lunch.start)), le = atMin(date, toMin(d.lunch.end)); if (ls < now && le > from) from = Math.min(le, now); }
    }
    const t = p.taskId && state.tasks.find((x) => x.id === p.taskId);
    const e = start(state, { id: t ? t.id : null, name: p.name, kind: p.kind, project: p.project }, now);
    e.planId = p.id;
    if (from != null && from < e.a) e.a = from;
    // 予約の時刻より前に始めたら、予約をいまからに前倒しする（長さはそのまま）。
    // 元の時刻のままだと、止めたときに予約が別の時間帯で縮んで見える
    const began = from != null ? from : floorTs(state, now);   // つながった前の記録の開始ではなく、この予約を始めた時刻
    if (began < ps) {
      const len = toMin(p.end) - toMin(p.start), a = Math.floor(minOfDay(began));
      p.start = fromMin(a); p.end = fromMin(a + len);
      d.plans.sort((x, y) => toMin(x.start) - toMin(y.start));
    }
    return p;
  }
  // 会議が早く終わったとき：いまの会議の終わりを「いま」（丸め）にする
  // endMin を渡すとその時刻（分）で終える。渡さなければ「いま」を丸めの単位で切り捨て（作業を始めるときの開始と同じ時刻）
  function endMeetingEarly(state, now, endMin) {
    const date = dateStr(now);
    const d = state.days[date];
    if (!d) return null;
    const m = minOfDay(now);
    // 終えるのは計測中の会議だけ（計測していない会議には触らない。記録が正）
    const run = findRunning(state);
    const active = d.meetings.filter((x) => !x.skip && !x.ended && !x.allDay && !x.isBreak && toMin(x.start) <= m && m < toMin(x.end));
    const own = run && run.entry.meetingId ? active.find((x) => x.id === run.entry.meetingId) : null;
    const targets = own ? [own] : [];
    if (!targets.length) return null;
    const u = +state.settings.logRoundMin || 5;
    targets.forEach((mt) => {
      const endAt = Math.min(endMin != null ? endMin : Math.floor(m / u) * u, toMin(mt.end));
      mt.ended = true;   // 途中で終えた印。同期し直しても、もう一度始まったり「会議中」と判断されたりしない
      if (endAt <= toMin(mt.start)) mt.skip = true;
      else mt.end = fromMin(endAt);
    });
    return targets[0];
  }
  function autoPlan() { return null; }   // 互換のため（予約は手動で始める）
  // 会議は自動で始める：開始時刻になったら、その時刻から会議として計測する（止めれば早く終わったことになる）
  function autoMeeting(state, now) {
    const date = dateStr(now);
    const d = state.days[date];
    if (!d) return null;
    const m = minOfDay(now);
    // 始まってから5分以内の会議だけ自動で始める（あとから読み込んだ会議は、自分で始める）
    // 重なっていても開始時刻が違えば、それぞれの開始時刻に始める（前の会議はそこで終わる）。開始時刻が同じ会議が重なっているときは始めない
    const list = d.meetings.filter((x) => !x.skip && !x.ended && !x.allDay && !x.isBreak && !x.started && toMin(x.start) <= m && m < toMin(x.end) && m - toMin(x.start) <= LATE_START && !sameStart(state, date, x).length)
      .sort((p, q) => toMin(p.start) - toMin(q.start));
    let last = null;
    list.forEach((mt) => {
      const run = findRunning(state);
      if (run && run.entry.meetingId === mt.id) { mt.started = true; return; }
      const prev = run && run.entry.meetingId && d.meetings.find((x) => x.id === run.entry.meetingId);
      mt.started = true;
      const e = start(state, { id: null, name: mt.title, kind: "meeting", project: mt.project }, atMin(date, toMin(mt.start)), { exact: true });
      e.meetingId = mt.id;
      if (prev) closeMeetingAt(prev, toMin(mt.start));
      last = mt;
    });
    return last;
  }
  // 開始時刻が同じで重なっている会議（自動では始めない）
  function sameStart(state, date, mt) {
    return overlapsOf(state, date, mt).filter((o) => !o.ended && o.start === mt.start);
  }
  // 会議をその時刻で終わったことにする（別の会議に切り替えたとき）
  function closeMeetingAt(mt, min) {
    if (!mt || min >= toMin(mt.end)) return;
    if (min <= toMin(mt.start)) { mt.skip = true; return; }
    mt.end = fromMin(min); mt.ended = true;
  }
  // 会議を削除する：会議と、その会議の記録を消す
  // 消しただけの会議は、まだ始まっていなければ同期し直したときに戻る（予約と同じ）。
  // gone を渡したとき（検討などに変えて予約にしたとき）だけ、同期し直しても戻さない（予約と二重にならないように）
  function deleteMeeting(state, date, id, gone) {
    const d = day(state, date);
    const mt = d.meetings.find((x) => x.id === id);
    if (!mt) return;
    if (gone) d.removedMeetings = (d.removedMeetings || []).concat([mt.title + "|" + mt.origStart], mt.oid ? ["id:" + mt.oid] : []);
    d.meetings = d.meetings.filter((x) => x !== mt);
    d.log = d.log.filter((e) => e.meetingId !== id);
  }
  // 会議をいまから始める（プレビューの「▶ いま開始」）
  function startMeetingNow(state, date, id, now) {
    const d = state.days[date];
    const mt = d && d.meetings.find((x) => x.id === id);
    if (!mt) return null;
    const run = findRunning(state);
    const prev = run && run.entry.meetingId && run.entry.meetingId !== id && d.meetings.find((x) => x.id === run.entry.meetingId);
    mt.started = true;
    const e = start(state, { id: null, name: mt.title, kind: "meeting", project: mt.project }, now);
    e.meetingId = mt.id;
    if (prev) closeMeetingAt(prev, minOfDay(e.a));
    return mt;
  }
  // 時間が重なっている会議（出なかった・終日・昼休みは除く）
  function overlapsOf(state, date, mt) {
    const d = state.days[date];
    if (!d || !mt) return [];
    const a = toMin(mt.start), b = toMin(mt.end);
    return d.meetings.filter((x) => x !== mt && !x.skip && !x.allDay && !x.isBreak && toMin(x.start) < b && a < toMin(x.end));
  }
  // 会議を自分で始める（開始から時間がたっていても、会議の開始時刻から記録する）
  function startMeetingAt(state, date, id) {
    const d = state.days[date];
    const mt = d && d.meetings.find((x) => x.id === id);
    if (!mt) return null;
    const run = findRunning(state);
    const prev = run && run.entry.meetingId && run.entry.meetingId !== id && d.meetings.find((x) => x.id === run.entry.meetingId);
    mt.started = true;
    const e = start(state, { id: null, name: mt.title, kind: "meeting", project: mt.project }, atMin(date, toMin(mt.start)), { exact: true });
    e.meetingId = mt.id;
    if (prev) closeMeetingAt(prev, minOfDay(e.a));   // 別の会議に切り替えたら、前の会議はそこで終わり
    return mt;
  }
  // 会議の計測を止めたとき：会議は「いま」で終わったことにする
  // 今の記録を止める。会議なら会議はいまで終わり、予約なら予約の残りは空き時間になる
  // endAt を渡すと、その時刻で止める（タイムラインで計測中の記録の下の端を上へドラッグしたとき）
  function stopMeeting(state, now, endAt) {
    const r = findRunning(state);
    if (!r) return null;
    // 会議の計測を止めたら、会議の終わりと記録の終わりを同じ時刻にする（ずれるとログが分かれて見える）
    let at = null;
    if (endAt != null) {
      at = Math.max(r.entry.a + MIN, Math.min(endAt, now));
      if (r.entry.meetingId) endMeetingEarly(state, now, minOfDay(at));
    } else if (r.entry.meetingId) {
      // 切り捨てる（いまより後ろにすると、そのあいだ「会議中」のままになるため）。次に始める作業の開始とも同じ時刻になる
      at = floorTs(state, now);   // 丸めの単位で切り捨て（作業と同じ）
      if (at <= r.entry.a) at = Math.max(r.entry.a + MIN, now);   // 1単位に満たないときは、いまで止める（作業と同じ）
      const mt = endMeetingEarly(state, now, minOfDay(at));
      if (mt && !mt.skip) at = Math.min(at, atMin(r.date, toMin(mt.end)));
    }
    const e = at != null ? stop(state, now, at) : stop(state, now);
    if (e && e.planId) {
      const p = (state.days[r.date].plans || []).find((x) => x.id === e.planId);
      if (p && e.b != null) {
        const m = minOfDay(e.b); if (m < toMin(p.end)) p.end = fromMin(Math.max(toMin(p.start) + 5, Math.ceil(m)));
        p.stopped = true;   // ■で止めた予約は終わったものとして、もうバーに出さない
      }
    }
    return e;
  }
  // いま進行中の会議（Outlookの予定）を返す
  function currentMeeting(state, now) {
    const d = state.days[dateStr(now)];
    if (!d) return null;
    const m = minOfDay(now);
    const run = findRunning(state);   // 計測中の会議だけ（計測していない会議は「会議中」としない）
    return (run && run.entry.meetingId && d.meetings.find((x) => x.id === run.entry.meetingId && !x.skip && !x.ended && toMin(x.start) <= m && m < toMin(x.end))) || null;
  }
  // 編集画面から会議を別の区分にしたとき：会議は消して（同期し直しても戻さない）、過去の分は記録、これからの分は予約にする（場所と入口は予約に引き継ぐ）
  function convertMeeting(state, date, id, draft, now) {
    const d = day(state, date);
    const mt = d.meetings.find((x) => x.id === id);
    if (!mt) return;
    const place = { location: mt.location || "", joinUrl: mt.joinUrl || "" };   // 場所とZoomなどの入口は、予約にも過ぎた分の記録にも引き継ぐ
    deleteMeeting(state, date, id, true);
    const a = toMin(draft.start), b = toMin(draft.end);
    const nm = dateStr(now) === date ? minOfDay(now) : (date < dateStr(now) ? 24 * 60 : 0);
    const t = addTask(state, draft.name, draft.project, draft.kind);
    if (a < nm) d.log.push(Object.assign({ id: uid(), kind: kindOf(draft.kind), taskId: t ? t.id : null, name: draft.name, project: draft.project, a: atMin(date, a), b: atMin(date, Math.min(b, Math.floor(nm))), override: true }, place));   // 過ぎた分の記録にも場所と入口を残す
    if (b > nm) savePlan(state, date, Object.assign({ name: draft.name, kind: draft.kind, project: draft.project, start: fromMin(Math.max(a, Math.ceil(nm / 5) * 5)), end: draft.end }, place));
    sortLog(d);
  }
  function savePlan(state, date, plan) {
    const d = day(state, date);
    d.plans = d.plans || [];
    const t = addTask(state, plan.name, plan.project, plan.kind);
    const p = Object.assign({ id: uid(), started: false }, plan, { taskId: t ? t.id : null });
    const i = d.plans.findIndex((x) => x.id === p.id);
    if (i >= 0) d.plans[i] = p; else d.plans.push(p);
    d.plans.sort((a, b) => toMin(a.start) - toMin(b.start));
    return p;
  }
  function deletePlan(state, date, id) { const d = day(state, date); d.plans = (d.plans || []).filter((x) => x.id !== id); }
  // ---------- Outlookのお昼・休み（一日休・午前休・午後休） ----------
  const words = (s) => String(s || "").split(/[、,\n]+/).map((x) => x.trim()).filter(Boolean);
  function classifyLeave(state, title) {
    const st = state.settings, t = String(title || "");
    if (words(st.leaveAm).some((w) => t.includes(w))) return "am";
    if (words(st.leavePm).some((w) => t.includes(w))) return "pm";
    if (words(st.leaveFull).some((w) => t.includes(w))) return /午前|AM/i.test(t) ? "am" : /午後|PM/i.test(t) ? "pm" : "full";
    return "";
  }
  const isLunchEvent = (e) => !!e.isBreak || /昼休|お昼|ランチ|lunch/i.test(e.title || "");
  // お昼の予定はその日の昼休みに、休みの予定は勤務時間に反映し、残りの予定を返す。
  // 勤務時間を手で変えた日（manual）は勤務時間を変えない
  function applyDayEvents(state, date, events) {
    const d = day(state, date);
    if (d.baseStart == null) { d.baseStart = d.start; d.baseEnd = d.end; }
    let lunch = null;
    const leaves = [], rest = [];
    for (const e of events) {
      if (e.canceled) continue;
      const lk = classifyLeave(state, e.title);
      if (lk) { leaves.push({ kind: lk, e }); continue; }
      if (!e.allDay && e.start && e.end && isLunchEvent(e)) { if (!lunch) lunch = e; continue; }
      rest.push(e);
    }
    if (d.manual) return rest;
    if (lunch) d.lunch = { start: lunch.start, end: lunch.end, outlook: true };
    d.start = d.baseStart; d.end = d.baseEnd; d.leave = null;
    if (leaves.length) {
      const ks = leaves.map((x) => x.kind);
      const kind = ks.includes("full") || (ks.includes("am") && ks.includes("pm")) ? "full" : ks[0];
      const e = leaves.find((x) => x.kind === kind || kind === "full").e;
      d.leave = { kind, title: e.title };
      const ls = d.lunch ? d.lunch.start : "12:00", le = d.lunch ? d.lunch.end : "13:00";
      if (kind === "full") d.end = d.start;                                     // 働く時間なし
      else if (kind === "am") d.start = !e.allDay && e.end && toMin(e.end) > toMin(d.start) ? (toMin(e.end) >= toMin(ls) ? (toMin(e.end) <= toMin(le) ? le : e.end) : e.end) : le;
      else if (kind === "pm") d.end = !e.allDay && e.start && toMin(e.start) < toMin(d.end) ? (toMin(e.start) >= toMin(ls) && toMin(e.start) <= toMin(le) ? ls : e.start) : ls;
    }
    return rest;
  }
  const LEAVE_LABEL = { full: "お休み", am: "午前休", pm: "午後休" };
  // 勤務時間の欄から休みを切り替える（kind: "" | "am" | "pm" | "full"）。手で決めた日はOutlookで上書きしない
  function setLeave(state, date, kind) {
    const d = day(state, date), st = state.settings;
    if (d.baseStart == null) { d.baseStart = d.leave ? st.start : d.start; d.baseEnd = d.leave ? st.end : d.end; }
    d.start = d.baseStart; d.end = d.baseEnd;
    const ls = d.lunch ? d.lunch.start : (st.lunchStart || "12:00"), le = d.lunch ? d.lunch.end : (st.lunchEnd || "13:00");
    if (kind === "full") d.end = d.start;
    else if (kind === "am") d.start = le;
    else if (kind === "pm") d.end = ls;
    d.leave = kind ? { kind, title: LEAVE_LABEL[kind] } : null;
    d.manual = true;
    return d;
  }

  // 終業時刻を過ぎているか（今日の作業を始めてよいか）
  function afterEnd(state, now) {
    const date = dateStr(now);
    const d = day(state, date);
    return now >= atMin(date, toMin(d.end));
  }
  // 終業時刻を延ばす候補（いまから30分・1時間・2時間。15分単位に切り上げ）
  function extendOptions(now) {
    const m = minOfDay(now);
    return [30, 60, 120].map((x) => Math.min(24 * 60 - 1, Math.ceil((m + x) / 15) * 15)).map(fromMin);
  }
  function addTask(state, name, project, kind) {
    name = String(name || "").trim();
    if (!name) return null;
    const hit = state.tasks.find((t) => t.name === name);
    if (hit) return hit;
    const t = { id: uid(), name, project: project || typeByKeyword(state, name) || defaultType(state), kind: kindOf(kind), pinned: false, last: Date.now() };
    state.tasks.push(t);
    return t;
  }
  // 同じ内容（名前・区分・業務の種類）の記録が続いていたら1つにつなげる（会議は同じ会議どうしだけ）
  function mergeAdjacent(state) {
    let n = 0;
    for (const date of Object.keys(state.days)) {
      const log = state.days[date].log;
      if (log.length < 2) continue;
      log.sort((a, b) => a.a - b.a);
      for (let i = 1; i < log.length; i++) {
        const p = log[i - 1], e = log[i];
        if (p.b == null || e.a > p.b) continue;   // 間があいている（またはまだ計測中）
        if (p.name !== e.name || p.kind !== e.kind || typeOf(state, p.project) !== typeOf(state, e.project)) continue;   // 種類が空なのは既定の種類と同じ
        if ((p.meetingId || e.meetingId) && p.meetingId !== e.meetingId) continue;
        p.b = e.b == null ? null : Math.max(p.b, e.b);
        if (e.planId) p.planId = e.planId;   // つながった記録は、あとの予約のもの（止めて取り直した予約で再開しても、その予約の計測中になる）
        if (e.override) p.override = true;
        log.splice(i, 1); i--; n++;
      }
    }
    return n;
  }
  function sortedTasks(state) {
    return state.tasks.slice().sort((a, b) => (b.pinned - a.pinned) || (b.last - a.last));
  }
  // 離席：実行中の作業を [a, b) で切って、間を離席にし、b から同じ作業を続ける
  function markAway(state, a, b, asKind) {
    a = nearTs(state, a); b = nearTs(state, b);
    if (b <= a) return;
    const r = findRunning(state);
    const date = dateStr(a);
    const d = day(state, date);
    if (r && r.entry.a < a) {
      const cont = Object.assign({}, r.entry, { id: uid(), a: b, b: null });
      r.entry.b = a;
      d.log.push({ id: uid(), kind: asKind || "away", taskId: null, name: asKind === "break" ? "休憩" : "離席", project: "", a, b });
      state.days[dateStr(b)] = state.days[dateStr(b)] || day(state, dateStr(b));
      day(state, dateStr(b)).log.push(cont);
    } else {
      d.log.push({ id: uid(), kind: asKind || "away", taskId: null, name: asKind === "break" ? "休憩" : "離席", project: "", a, b });
    }
    sortLog(d);
  }
  function sortLog(d) { d.log.sort((x, y) => x.a - y.a); }
  function findEntry(state, id) {
    for (const date in state.days) { const e = state.days[date].log.find((x) => x.id === id); if (e) return { date, entry: e }; }
    return null;
  }
  function updateEntry(state, id, patch) {
    const f = findEntry(state, id);
    if (!f) return;
    Object.assign(f.entry, patch);
    if (f.entry.b != null && f.entry.b <= f.entry.a) f.entry.b = f.entry.a + MIN;
    sortLog(state.days[f.date]);
    if (f.entry.meetingId && ("a" in patch || "b" in patch)) fitMeetingToLog(state, f.date, f.entry.meetingId);
  }
  function deleteEntry(state, id) {
    const f = findEntry(state, id);
    if (!f) return;
    state.days[f.date].log = state.days[f.date].log.filter((e) => e.id !== id);
    if (f.entry.meetingId) fitMeetingToLog(state, f.date, f.entry.meetingId);
  }
  // 会議の記録を消したり端を動かしたりしたら、会議の予定も記録に合わせる。
  // 合わせないと、記録のなくなった所に会議の予定がまた出てくる（消した会議が戻って見える）
  // 記録がすべてなくなったら会議も消す。計測中なら終わりは変えない
  function fitMeetingToLog(state, date, meetingId) {
    const d = state.days[date];
    const mt = d && d.meetings.find((x) => x.id === meetingId);
    if (!mt) return;
    const logs = d.log.filter((e) => e.meetingId === meetingId);
    if (!logs.length) { deleteMeeting(state, date, meetingId); return; }   // 記録がすべてなくなったら会議も消す（記録と同じ）
    const a = Math.min(...logs.map((e) => e.a));
    mt.start = fromMin(Math.round(minOfDay(a)));
    if (logs.every((e) => e.b != null)) {
      const b = Math.max(...logs.map((e) => e.b));
      mt.end = fromMin(Math.round(minOfDay(b)));
      mt.ended = true;   // 同期し直しても、もとの時刻に戻さない
    }
    mt.started = true;
  }
  function splitEntry(state, id, at, now) {
    const f = findEntry(state, id);
    if (!f) return null;
    const e = f.entry, end = e.b == null ? (now || Date.now()) : e.b;
    if (!(at > e.a + MIN && at < end - MIN)) return null;
    const second = Object.assign({}, e, { id: uid(), a: at });
    e.b = at;
    state.days[f.date].log.push(second);
    sortLog(state.days[f.date]);
    return second;
  }
  function assignGap(state, date, a, b, task) {
    const d = day(state, date);
    a = nearTs(state, a); b = nearTs(state, b);
    if (b <= a) return;
    const e = { id: uid(), kind: kindOf(task.kind), taskId: task.id || null, name: task.name, project: task.project || "", a, b };
    if (task.location) e.location = task.location;   // 会議から作った記録は、場所と入口を残す（会議とつながっていなくても）
    if (task.joinUrl) e.joinUrl = task.joinUrl;
    if (task.meetingId) {   // 会議として記録する（未入力になった過去の会議）
      e.meetingId = task.meetingId;
      const mt = d.meetings.find((x) => x.id === task.meetingId);
      if (mt) mt.started = true;
    }
    d.log.push(e);
    sortLog(d);
    return e;
  }
  function applyEntryTask(state, id, task) {
    updateEntry(state, id, { kind: kindOf(task.kind), taskId: task.id || null, name: task.name, project: task.project || "", override: true });
  }

  // 区分を変える。作業の候補にも覚えさせ、次からその区分で始まるようにする
  function setEntryKind(state, id, kind) {
    const f = findEntry(state, id);
    if (!f) return;
    f.entry.kind = kindOf(kind);
    f.entry.override = true;   // 手で直した記録は、重なっている会議より優先して表示・集計する
    if (f.entry.kind !== "meeting" && f.entry.meetingId) {
      // 会議の記録を検討などに変えたら、会議とのつながりを切る。場所とZoomなどの入口は記録に残す（あとで会議に戻しても使える）
      const mid = f.entry.meetingId, mt = (state.days[f.date].meetings || []).find((x) => x.id === mid);
      if (mt) { if (mt.location) f.entry.location = mt.location; if (mt.joinUrl) f.entry.joinUrl = mt.joinUrl; }
      delete f.entry.meetingId;
      fitMeetingToLog(state, f.date, mid);   // 記録がなくなった会議は消える（会議の予定がその時間に残らないように）
    }
    const t = f.entry.taskId && state.tasks.find((x) => x.id === f.entry.taskId);
    if (t) t.kind = kindOf(kind);
  }

  // ConfluenceのURL：ページのURLを貼られても、ベースURL（サブパス込み）とページIDに分ける
  function parseConfluenceUrl(str) {
    const s = String(str || "").trim();
    if (!s) return { base: "", pageId: "" };
    let u;
    try { u = new URL(/^https?:\/\//i.test(s) ? s : "https://" + s); } catch (e) { return { base: s.replace(/\/+$/, ""), pageId: "" }; }
    const pageId = u.searchParams.get("pageId") || ((/\/pages\/(\d+)/.exec(u.pathname) || [])[1]) || "";
    const cut = u.pathname.search(/\/(pages|display|spaces|rest|download|plugins|label|questions)\b/);
    const path = (cut >= 0 ? u.pathname.slice(0, cut) : u.pathname).replace(/\/+$/, "");
    return { base: u.origin + path, pageId };
  }

  // オンライン会議の名前（ボタンの文字）
  function joinLabel(url) {
    return /zoom\.us/i.test(url) ? "Zoom" : /teams\.microsoft/i.test(url) ? "Teams" : /meet\.google/i.test(url) ? "Meet" : /webex/i.test(url) ? "Webex" : "会議";
  }
  // 場所にURLが入っていたら「Zoom」などの短い名前にする（会議室名などはそのまま）。同じ名前が続いたら1つに
  function placeLabel(loc) {
    if (!loc) return "";
    const parts = String(loc).split(/[;；,、\n]+/).map((x) => x.trim()).filter(Boolean)
      .map((x) => (/https?:\/\/\S+/i.test(x) ? x.replace(/https?:\/\/\S+/gi, (u) => { const l = joinLabel(u); return l === "会議" ? "オンライン" : l; }).trim() : x));
    return [...new Set(parts)].join("・");
  }
  // 場所に入っているURL（入口が別に取れていないとき、Zoomに入るボタンに使う）
  function urlInPlace(loc) {
    const m = String(loc || "").match(/https?:\/\/[^\s;；,、]+/i);
    return m ? m[0] : "";
  }
  // 会議の記録から、その会議の予定（場所・URL）を探す
  function meetingOf(state, date, entryOrId) {
    const d = state.days[date];
    if (!d) return null;
    const id = typeof entryOrId === "string" ? entryOrId : entryOrId && entryOrId.meetingId;
    return id ? d.meetings.find((x) => x.id === id) || null : null;
  }

  // ---------- 業務の種類（チーム作業・DRE・NRE） ----------
  function workTypes(state) { return String(state.settings.workTypes || "").split(/[、,\n]+/).map((x) => x.trim()).filter(Boolean); }
  function defaultType(state) { return workTypes(state)[0] || ""; }
  function typeOf(state, p) { const ts = workTypes(state); return ts.includes(p) ? p : defaultType(state); }
  // 定例など回ごとに番号や日付が付く会議も同じものとして覚えるための名前
  function meetingKey(title) {
    return String(title || "")
      .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
      .replace(/第\s*\d+\s*回/g, "")
      .replace(/\d+\s*月\s*\d+\s*日?/g, "")
      .replace(/(vol|no|#)\.?\s*\d+/gi, "")
      .replace(/\d{1,4}\s*[\/\-.年]\s*\d{1,2}(\s*[\/\-.月]\s*\d{1,2}\s*日?)?/g, "")
      .replace(/\d+/g, "")
      .replace(/[\s　【】\[\]（）()「」『』<>＜＞・:：\-_~〜]+/g, "")
      .toLowerCase() || String(title || "");
  }
  // 特定の文字が入っていたら自動で振り分ける（設定の「自動で入れる文字」）
  function typeByKeyword(state, title) {
    const kw = state.settings.typeKeywords || {};
    const t = String(title || "").toLowerCase();
    for (const type of workTypes(state)) {
      const words = String(kw[type] || "").split(/[、,\n]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
      // 種類の名前のかっこ内（DRE・NRE など）も、設定がなくても特定の文字として扱う（会議と作業で共通）
      const abbr = shortType(type);
      if (abbr && abbr !== type) words.push(abbr.toLowerCase());
      if (words.some((w) => t.includes(w))) return type;
    }
    return "";
  }
  // 会議の種類：覚えたもの ＞ 特定の文字 ＞ 既定
  function guessMeetingType(state, title) {
    const mem = state.meetingTypes || {};
    const ts = workTypes(state);
    const v = mem[meetingKey(title)] || mem[title];
    return ts.includes(v) ? v : (typeByKeyword(state, title) || defaultType(state));
  }
  function shortType(t) { const m = /[（(]([^）)]+)[）)]/.exec(t || ""); return m ? m[1] : t; }
  function setEntryType(state, id, type) {
    const f = findEntry(state, id);
    if (!f) return;
    f.entry.project = type;
    f.entry.override = true;
    const t = (f.entry.taskId && state.tasks.find((x) => x.id === f.entry.taskId)) || state.tasks.find((x) => x.name === f.entry.name);
    rememberType(state, t, type);
  }
  // 手で選んだ種類を作業の候補に覚える（次からその種類で始まる。DRE・NRE の自動の振り分けより優先）
  function rememberType(state, t, type) {
    if (!t || !type || t.project === type) return;
    t.project = type; t.typeSet = true;
  }
  function setMeetingType(state, date, id, type) {
    const m = day(state, date).meetings.find((x) => x.id === id);
    if (!m) return;
    m.project = type;
    state.meetingTypes = state.meetingTypes || {};
    if (meetingKey(m.title) !== m.title) delete state.meetingTypes[m.title];
    state.meetingTypes[meetingKey(m.title)] = type;
    // 同じ日の同じ会議（定例の別の回など）もそろえる
    day(state, date).meetings.forEach((x) => { if (meetingKey(x.title) === meetingKey(m.title)) x.project = type; });
  }
  // 日報サイトに貼る文章（種類ごと）。会議だけ時間を付ける
  // type が空なら全部の種類をまとめる。withPlans なら、これからの会議と予約も入れる
  function nippoReport(state, date, type, now, opts) {
    const sm = summary(state, date, now);
    const u = +state.settings.roundMin || 15;
    let all = sm.items.slice();
    if (opts && opts.withPlans) {
      const map = new Map(all.map((x) => [x.kind + "|" + x.name, Object.assign({}, x)]));
      sm.r.segs.filter((x) => x.future && (x.type === "meeting" || x.type === "plan") && x.a < sm.r.we).forEach((x) => {
        const kind = x.type === "plan" ? kindOf(x.kind) : "meeting";
        const k = kind + "|" + x.name;
        const o = map.get(k) || { kind, name: x.name, project: x.project || "", minutes: 0 };
        o.minutes += Math.min(x.b, sm.r.we) - x.a;
        map.set(k, o);
      });
      all = [...map.values()];
    }
    const its = all.filter((x) => (!type || typeOf(state, x.project) === type) && x.minutes >= 1);
    const sec = (kind) => its.filter((x) => x.kind === kind);
    // 区分ごとに合計時間を見出しにつけ、区分のあいだは1行あける（項目には時間を付けない。合計は各項目の丸めた時間の足し算）
    const hm = (min) => Math.max(u, Math.round(min / u) * u);
    const total = (list) => String(+(list.reduce((a, x) => a + hm(x.minutes), 0) / 60).toFixed(2));
    const lines = [];
    // 何もない区分は出さない。合計時間は半角（例：0.75h）
    [["meeting", "会議"], ["think", "検討"], ["work", "作業"], ["talk", "相談"]].forEach(([k, label]) => {
      const list = sec(k);
      if (!list.length) return;
      if (lines.length) lines.push("");
      lines.push("■ " + label + "（" + total(list) + "h）");   // ■・●のあとは半角スペース
      list.forEach((x) => lines.push("　● " + x.name));
    });
    return { text: lines.join("\n"), count: its.length, minutes: its.reduce((a, x) => a + x.minutes, 0) };
  }

  // ---------- 計算 ----------
  // 1分ごとに「何をしていたか」を決める。優先：休憩・離席の記録 ＞ 会議（出席）＞ 作業の記録 ＞ 昼休み ＞ 未入力
  function resolve(state, date, now) {
    const d = day(state, date);
    const s = state.settings;
    const ws = toMin(d.start), we = toMin(d.end);
    const nowMin = dateStr(now) === date ? minOfDay(now) : (date < dateStr(now) ? 24 * 60 : 0);
    const logs = d.log.map((e) => ({ e, a: minOfDay(e.a), b: e.b == null ? nowMin : (dateStr(e.b) === date ? minOfDay(e.b) : 24 * 60) }));
    const meets = d.meetings.filter((m) => !m.skip && !m.allDay).map((m) => ({ m, a: toMin(m.start), b: toMin(m.end) || 24 * 60 }))
      .filter((x) => x.a != null);
    const lunch = d.lunch ? { a: toMin(d.lunch.start), b: toMin(d.lunch.end) } : null;
    const plans = (d.plans || []).map((p) => ({ p, a: toMin(p.start), b: toMin(p.end) })).filter((x) => x.a != null && x.b > x.a);
    let lo = ws, hi = we;
    logs.forEach((x) => { lo = Math.min(lo, Math.floor(x.a)); hi = Math.max(hi, Math.ceil(x.b)); });
    const segs = [];
    let cur = null;
    for (let m = lo; m < hi; m++) {
      const c = m + 0.5;
      let label = null;
      const ex = logs.filter((x) => x.a <= c && c < x.b);
      const hard = ex.find((x) => x.e.kind === "break" || x.e.kind === "away");
      const ov = ex.filter((x) => x.e.override).pop();
      const meet = meets.filter((x) => x.a <= c && c < x.b).sort((p, q) => (p.b - p.a) - (q.b - q.a))[0];
      if (hard) label = { type: hard.e.kind, name: hard.e.name, ref: hard.e.id };
      else if (ov) label = { type: kindOf(ov.e.kind), name: ov.e.name, ref: ov.e.id, project: ov.e.project };
      // 記録は会議の予定より優先する（会議はOutlookからの予定、記録は自分が計測したもの）
      else if (ex.length) { const x = ex[ex.length - 1]; label = { type: kindOf(x.e.kind), name: x.e.name, ref: x.e.id, project: x.e.project }; }
      // 計測していない過去の会議は未入力（計測した会議が「出た」会議）。会議の名前は残し、押すと会議として記録できる
      else if (meet && !meet.m.isBreak && c < nowMin) label = { type: "gap", name: "未入力", ref: "", mref: meet.m.id, mname: meet.m.title };
      else if (meet && !meet.m.isBreak) label = { type: "meeting", name: meet.m.title, ref: meet.m.id, project: meet.m.project || "" };
      else if (c >= nowMin && plans.some((x) => x.a <= c && c < x.b)) {
        const x = plans.filter((q) => q.a <= c && c < q.b)[0];
        label = { type: "plan", name: x.p.name, ref: x.p.id, kind: x.p.kind, project: x.p.project };
      }
      else if ((meet && meet.m.isBreak) || (lunch && lunch.a <= c && c < lunch.b)) label = { type: "lunch", name: "昼休み", ref: meet ? meet.m.id : "lunch" };
      else if (m < ws || m >= we) label = { type: "off", name: "", ref: "" };
      else if (c < nowMin) label = { type: "gap", name: "未入力", ref: "" };
      else label = { type: "free", name: "", ref: "" };
      const future = c >= nowMin;
      const key = label.type + "|" + label.ref + "|" + (label.mref || "") + "|" + future;
      if (cur && cur.key === key) cur.b = m + 1;
      else { cur = Object.assign({ key, a: m, b: m + 1, future }, label); segs.push(cur); }
    }
    return { segs: segs.filter((x) => x.type !== "off"), lo, hi, ws, we, nowMin };
  }

  const WORKED = ["work", "think", "talk", "meeting"];
  function summary(state, date, now) {
    const r = resolve(state, date, now);
    const d = day(state, date);
    const totals = { work: 0, think: 0, talk: 0, meeting: 0, break: 0, away: 0, lunch: 0, gap: 0, free: 0 };
    const byName = new Map();
    let futureMeeting = 0, futureLunch = 0;
    for (const x of r.segs) {
      const len = x.b - x.a;
      if (x.future) {
        if (x.type === "meeting" && x.a < r.we) futureMeeting += Math.min(x.b, r.we) - x.a;
        if (x.type === "lunch" && x.a < r.we) futureLunch += Math.min(x.b, r.we) - x.a;
        continue;
      }
      totals[x.type] = (totals[x.type] || 0) + len;
      if (WORKED.includes(x.type)) {
        const k = x.type + "|" + x.name + "|" + (x.project || "");
        const o = byName.get(k) || { kind: x.type, name: x.name, project: x.project || "", minutes: 0 };
        o.minutes += len;
        byName.set(k, o);
      }
    }
    const untilEnd = Math.max(0, r.we - r.nowMin);
    const usable = Math.max(0, untilEnd - futureMeeting - futureLunch);
    const next = d.meetings.filter((m) => !m.skip && !m.allDay && !m.isBreak && toMin(m.start) >= r.nowMin)
      .sort((a, b) => toMin(a.start) - toMin(b.start))[0] || null;
    const gaps = r.segs.filter((x) => x.type === "gap" && x.b - x.a >= (+state.settings.gapMin || 0));
    return {
      r, totals, items: [...byName.values()], untilEnd, usable, futureMeeting, futureLunch, next,
      nextIn: next ? toMin(next.start) - r.nowMin : null, gaps,
      worked: totals.work + totals.think + totals.talk + totals.meeting, afterEnd: r.nowMin >= r.we, beforeStart: r.nowMin < r.ws
    };
  }

  // 日報用：予定と作業を1つのリストに（時間は丸めた h）
  function nippoText(state, date, now) {
    const sm = summary(state, date, now);
    const u = +state.settings.roundMin || 15;
    const lines = sm.items.filter((x) => x.minutes >= u / 2).sort((a, b) => b.minutes - a.minutes)
      .map((x) => "・" + x.name + (x.kind === "work" || x.name.includes(KIND_LABEL[x.kind]) ? "" : "（" + KIND_LABEL[x.kind] + "）") + " " + hours(x.minutes, u) + "h");
    const d = day(state, date);
    const head = dateLabel(date) + " " + d.start + "〜" + d.end;
    const foot = sm.totals.gap >= u / 2 ? ["", "※未入力 " + hours(sm.totals.gap, u) + "h"] : [];
    return [head].concat(lines, foot).join("\n");
  }

  // 会議（日報アシスタントの buildEvents の結果）を取り込む。手で付けた欠席・時刻の修正は残す
  // fromMin を渡すと、その時刻より前に始まる会議はそのままにして、それ以降だけを同期する
  // Outlookから読んだ予定を反映する（パネルのボタンと、バックグラウンドの定期同期で共通）
  // その日初めてなら全部、2回目以降は「いま」以降だけを入れ直す。結果の短い説明も返す
  function applyOutlook(state, date, evs, now) {
    const workCats = String(state.settings.workCats || "").split(/[、,\s]+/).filter(Boolean);
    const first = !day(state, date).fetchedAt || date !== dateStr(now);
    const from = first ? null : Math.floor(minOfDay(now));
    const rest = applyDayEvents(state, date, evs);   // お昼・休みは勤務時間に反映
    const meets = rest.filter((e) => !workCats.includes(e.category));
    // 「制作・作業」の分類の予定は候補に足さない（候補が溜まるため）
    const nowMin = date === dateStr(now) ? Math.floor(minOfDay(now)) : date < dateStr(now) ? 24 * 60 : -1;
    const r = mergeMeetings(state, date, meets, from, { keepMissing: evs.source !== "own", nowMin });
    const d = day(state, date);
    d.fetchSource = evs.source || "";   // own：自分の予定表／screen：画面の表示から
    const via = evs.source === "screen" ? "（画面から：他の人の予定が混ざることがあります）" : "";
    const ms = d.meetings;
    const placeNote = "・場所あり " + ms.filter((m) => m.location).length + "件・URLあり " + ms.filter((m) => m.joinUrl).length + "件";
    const parts = [r.added && "追加 " + r.added, r.changed && "変更 " + r.changed, r.removed && "削除 " + r.removed].filter(Boolean);
    const text = !r.incremental ? "予定を " + ms.length + "件 読みました" + placeNote + via
      : (parts.length ? fromMin(from) + " 以降：" + parts.join("・") : "変更はありません") + placeNote + via;
    return Object.assign(r, { text, changedAny: !r.incremental || parts.length > 0 });
  }
  // Outlookの会議は「取り込むだけ」。取り込んだあとは自分で直せる。
  // 同期し直したときに入れ直すのは、まだ始まっていない会議だけ（予約と同じ扱い）。
  // 始まった・途中で終えた・自分で直した・開始時刻を過ぎた会議は、時刻も有無もそのまま残す（Outlookで消えても消さない）。
  // その日はじめて取り込むときは、過ぎた会議も取り込む（まだ何もないため）
  function mergeMeetings(state, date, events, fromMin, opts) {
    const d = day(state, date);
    const key = (title, start) => title + "|" + start;
    // 同じ予定かどうか：OutlookのIDがあればIDで（件名や時刻が変わっても同じ予定）、なければ件名＋最初の開始時刻で
    const idsOf = (m) => [m.oid ? "id:" + m.oid : null, key(m.title, m.origStart)].filter(Boolean);
    const idsOfEv = (e) => [e.oid ? "id:" + e.oid : null, key(e.title, e.start)].filter(Boolean);
    const valid = events.filter((e) => !e.canceled && !e.allDay && e.start && e.end);
    const first = !d.fetchedAt;
    const nowM = opts && opts.nowMin != null ? opts.nowMin : (fromMin != null ? fromMin : -1);
    const locked = (m) => !!(m.started || m.ended || m.edited) || toMin(m.start) <= nowM;
    const findBy = (list, e) => { const ks = idsOfEv(e); return (e.oid && list.find((m) => m.oid && m.oid === e.oid)) || list.find((m) => idsOf(m).some((k) => ks.includes(k))); };
    const fixed = d.meetings.filter(locked);
    const fixedKeys = new Set(fixed.flatMap(idsOf));
    const removed = new Set(d.removedMeetings || []);
    // すでにある会議にも、場所とオンライン会議のURLを入れ直す（時刻は変えない）。IDがまだなければ覚える
    valid.forEach((e) => {
      const m = findBy(d.meetings, e);
      if (!m) return;
      if (e.oid && !m.oid) m.oid = e.oid;
      if (e.location) m.location = e.location;
      if (/^https:\/\//.test(e.joinUrl || "")) m.joinUrl = e.joinUrl;
    });
    const open = d.meetings.filter((m) => !locked(m));
    const seenKeys = new Set();   // 同じ予定が2回読まれても1つにする
    const incoming = valid.filter((e) => {
      const ks = idsOfEv(e).concat([meetingKey(e.title) + "|" + e.start + "|" + e.end]);   // 表記の少し違う同じ予定（全角・回数など）も1つに
      if (ks.some((k) => seenKeys.has(k))) return false;
      ks.forEach((k) => seenKeys.add(k));
      if (idsOfEv(e).some((k) => fixedKeys.has(k))) return false;   // 動かさない会議
      if (idsOfEv(e).some((k) => removed.has(k))) return false;     // 予約に変えた会議は戻さない
      return first || toMin(e.start) > nowM;                        // 2回目からは、まだ始まっていない予定だけ
    });
    const used = new Set();
    let added = 0, changed = 0;
    const next = incoming.map((e) => {
      const prev = findBy(open.filter((m) => !used.has(m)), e);
      const m = {
        id: uid(), oid: e.oid || "", title: e.title, start: e.start, end: e.end, origStart: e.start, origEnd: e.end, isBreak: !!e.isBreak,
        location: e.location || "", joinUrl: /^https:\/\//.test(e.joinUrl || "") ? e.joinUrl : "",
        project: guessMeetingType(state, e.title), category: e.category || "", skip: false
      };
      if (!prev) { added++; return m; }
      used.add(prev);
      if ((prev.origEnd && prev.origEnd !== e.end) || prev.origStart !== e.start || prev.title !== e.title) changed++;
      // 通知済みの印などは引き継ぐ
      return Object.assign(m, { id: prev.id, skip: prev.skip, soonNotified: prev.soonNotified, nowNotified: prev.nowNotified });
    });
    // なくなった会議（まだ始まっていないもの）を消すのは、読めた予定が確かなとき（自分の予定表から読めたとき）だけ。
    // 画面から読んだときや、1件も読めなかったときは消さない（読み損ないで会議が消えて、自動で始まらなくなるのを防ぐ）
    const missing = open.filter((m) => !used.has(m));
    const keepMissing = (opts && opts.keepMissing) || (!valid.length && missing.length > 0);
    const removedN = keepMissing ? 0 : missing.length;
    d.meetings = fixed.concat(next, keepMissing ? missing : []).sort((a, b) => toMin(a.start) - toMin(b.start));
    d.fetchedAt = Date.now();
    return { added, changed, removed: removedN, incremental: !first };
  }

  // 会議の時刻を自分で直す（タイムラインの端のドラッグ）。直した会議は、同期し直しても動かさない。
  // 会議の記録があれば、端がそろっている記録も一緒に動かす（計測中の記録の終わりは動かさない）
  function setMeetingTime(state, date, id, edge, min) {
    const d = day(state, date);
    const mt = d.meetings.find((x) => x.id === id);
    if (!mt) return;
    const oldA = toMin(mt.start), oldB = toMin(mt.end);
    if (edge === "a") { if (min >= oldB) return; mt.start = fromMin(min); }
    else { if (min <= oldA) return; mt.end = fromMin(min); }
    mt.edited = true;
    d.log.filter((e) => e.meetingId === id).forEach((e) => {
      if (edge === "a" && Math.abs(minOfDay(e.a) - oldA) < 1 && (e.b == null || atMin(date, min) < e.b)) e.a = atMin(date, min);
      if (edge === "b" && e.b != null && Math.abs(minOfDay(e.b) - oldB) < 1 && atMin(date, min) > e.a) e.b = atMin(date, min);
    });
    sortLog(d);
  }

  // ---------- 記録の保管（ローカル14日・それより前はConfluenceへ） ----------
  const KEEP_DAYS = 14;
  function addDays(date, n) { const [y, m, d] = date.split("-").map(Number); return dateStr(new Date(y, m - 1, d + n).getTime()); }
  const KIND = { work: "w", think: "k", talk: "s", meeting: "m" };
  // 1日分を小さくまとめる（Confluenceに送る形）
  function compactDay(state, date, now) {
    const d = state.days[date];
    const sm = summary(state, date, now || atMin(date, 24 * 60 - 1));   // 今日は「いま」まで
    const t = sm.totals;
    return {
      s: d.start, e: d.end,
      t: { w: t.work, k: t.think, s: t.talk, m: t.meeting, a: t.away, g: t.gap },
      i: sm.items.filter((x) => x.minutes >= 1).map((x) => [x.name, KIND[x.kind] || "w", x.project || "", Math.round(x.minutes)])
    };
  }
  function hasData(d) { return d && (d.log.length || d.meetings.length); }
  // 終わった日をまとめて archive に入れ、14日より前の細かい記録を消す（未送信のまとめは残す）
  function housekeep(state, now) {
    const today = dateStr(now);
    const oldest = addDays(today, -(KEEP_DAYS - 1));
    state.archive = state.archive || {};
    for (const date of Object.keys(state.days)) {
      const d = state.days[date];
      if (date < today && hasData(d) && !findRunningIn(d)) {
        const c = compactDay(state, date);
        const h = JSON.stringify(c);
        const a = state.archive[date];
        if (!a || a.h !== h) state.archive[date] = { c, h, sent: a && a.sent === h ? h : "" };
      }
      if (date < oldest && !findRunningIn(d)) delete state.days[date];
    }
    for (const date of Object.keys(state.archive)) {
      const a = state.archive[date];
      if (date < oldest && a.sent === a.h) delete state.archive[date];
    }
  }
  function findRunningIn(d) { return d.log.some((e) => e.b == null); }
  // 未送信の日を月ごとに
  function pendingByMonth(state) {
    const out = {};
    for (const date of Object.keys(state.archive || {})) {
      const a = state.archive[date];
      if (a.sent !== a.h) (out[date.slice(0, 7)] = out[date.slice(0, 7)] || {})[date] = a.c;
    }
    return out;
  }
  // 今日の途中の分（送るたびに上書き。翌日に確定した分で置き換わる）。前回送ったときから変わっていなければ null
  function todayPending(state, now, force) {
    const date = dateStr(now);
    const d = state.days[date];
    if (!hasData(d)) return null;
    const c = compactDay(state, date, now);
    const h = JSON.stringify(c.t) + JSON.stringify(c.i);
    if (!force && state.todayPush && state.todayPush.date === date && state.todayPush.h === h) return null;
    return { date, c, h };
  }
  function markSent(state, dates) { dates.forEach((date) => { const a = state.archive[date]; if (a) a.sent = a.h; }); }

  g.NippoTimer = {
    MIN, overlapsOf, startMeetingAt, placeLabel, urlInPlace, meetingsSoon, meetingsStarting, applyOutlook, applyDayEvents, classifyLeave, LEAVE_LABEL, setLeave, deleteMeeting, startMeetingNow, sameStart, setMeetingTime, autoStop, autoPlan, autoMeeting, stopMeeting, currentMeeting, convertMeeting, duePlans, upcomingPlans, startPlan, endMeetingEarly, savePlan, deletePlan, afterEnd, extendOptions, logUnit, floorTs, nearTs, KINDS, KIND_LABEL, kindOf, pad, dateStr, toMin, fromMin, minOfDay, atMin, clock, dur, hours, uid, dateLabel,
    defaults, normalize, day, running, findRunning, start, stop, addTask, sortedTasks, markAway,
    parseConfluenceUrl, joinLabel, meetingOf, workTypes, defaultType, typeOf, meetingKey, typeByKeyword, guessMeetingType, shortType, setEntryType, rememberType, mergeAdjacent, setMeetingType, nippoReport,
    findEntry, updateEntry, setEntryKind, deleteEntry, splitEntry, assignGap, applyEntryTask,
    resolve, summary, nippoText, mergeMeetings,
    KEEP_DAYS, addDays, compactDay, housekeep, pendingByMonth, todayPending, markSent
  };
})(globalThis);
