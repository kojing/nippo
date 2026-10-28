/* 日報まとめ
 * 1 日報システムを開く → 2 未提出日を読む → 3 その日のOutlookの予定を読む
 * → 4 勤務時間・プロジェクト別時間・分類を確認 → 5 入力して一時保存（分類を学習しConfluenceへ）
 */
(function () {
  "use strict";
  const C = window.NippoCore;
  const S = window.NippoSync;
  const env = window.NippoEnv;
  const root = document.getElementById("nippoApp");
  const $ = (id) => root.querySelector("#" + id);

  let data = null;           // { settings, learned, days, meta }
  let current = "";
  let busy = false;
  let lastResult = null;     // { date, kind, html }
  const steps = {
    nippo: { st: "todo", msg: "" },
    list: { st: "todo", msg: "" },
    outlook: { st: "todo", msg: "" }
  };

  const s = () => data.settings;
  const persist = (keys) => S.saveLocal(env, data, keys);
  const setSync = (msg) => { $("syncStatus").textContent = msg; };

  // ---------- 対象の日 ----------
  // 日報システムで未提出の日＋この画面で一時保存した日（一覧から消えても、その日のうちは表示する）
  function shownDates() {
    const list = (data.meta.list || []).map((x) => x.date);
    const recent = Object.keys(data.days).filter((d) => data.days[d].status === "saved" && Date.now() - (data.days[d].savedAt || 0) < 12 * 3600000);
    return [...new Set(list.concat(recent))].sort();
  }
  const listItem = (d) => (data.meta.list || []).find((x) => x.date === d) || { date: d, href: (data.days[d] && data.days[d].href) || "" };

  function compute(d) {
    const day = data.days[d];
    if (!day) return null;
    return C.computeDay(day.events, s(), day.overrides);
  }
  const reviewCount = (day) => day.events.filter((e) => e.review && e.catSource !== "manual" && e.projSource !== "manual"
    && (["similar", "none"].includes(e.catSource) || ["similar", "none"].includes(e.projSource))).length;

  // ---------- 案内 ----------
  function banner(text, label, action, retry) {
    $("bannerText").textContent = text;
    $("bannerAction").textContent = label || "";
    $("bannerAction").hidden = !label;
    $("bannerAction").onclick = action;
    $("bannerRetry").hidden = !retry;
    $("bannerRetry").onclick = retry;
    $("banner").hidden = false;
  }
  const hideBanner = () => { $("banner").hidden = true; };

  // ---------- 1〜3: 読み込み ----------
  async function run(opts) {
    opts = opts || {};
    if (busy) return;
    busy = true;
    hideBanner();
    try {
      const missing = C.nippoReady(s());
      if (missing.length) {
        steps.nippo = { st: "error", msg: "設定が必要です" };
        banner("日報システムの設定が足りません（" + missing.join("、") + "）。オプションで設定してください。", "オプションを開く", () => env.openOptions(), () => run(opts));
        return;
      }
      // 1・2 日報システムの一覧から未提出日を読む
      steps.nippo = { st: "doing", msg: "一覧を開いています" };
      steps.list = { st: "todo", msg: "" };
      render();
      let r;
      try {
        r = await env.nippo.readUnsubmitted(s());
      } catch (e) {
        steps.nippo = { st: "error", msg: e.code === "NIPPO_LOGIN" ? "ログインが必要です" : "開けません" };
        if (e.code === "NIPPO_LOGIN") banner(e.message + "。日報システムを表示してログインし、「もう一度試す」を押してください。", "日報システムを表示", () => env.nippo.showTab(e.tab), () => run(opts));
        else banner(e.message, "オプションを開く", () => env.openOptions(), () => run(opts));
        return;
      }
      steps.nippo = { st: "done", msg: r.title || "一覧を読みました" };
      data.meta.list = r.dates;
      data.meta.listAt = Date.now();
      steps.list = { st: "done", msg: r.dates.length ? r.dates.length + "日" : "ありません" };
      r.dates.forEach((x) => { if (data.days[x.date]) data.days[x.date].href = x.href; });
      await persist(["meta", "days"]);
      if (!shownDates().includes(current)) current = "";
      render();

      // 3 Outlookの予定を読む
      const need = r.dates.map((x) => x.date).filter((d) => {
        const day = data.days[d];
        if (!day) return true;
        return opts.refetch && day.status !== "saved" && !isEdited(day);
      });
      await fetchOutlook(need, r.dates.length);
    } finally {
      busy = false;
      render();
    }
  }
  const isEdited = (day) => day.events.some((e) => e.catSource === "manual" || e.projSource === "manual") || Object.keys(day.overrides || {}).length > 0;

  async function fetchOutlook(dates, total) {
    if (!dates.length) {
      steps.outlook = { st: "done", msg: "読み込み済み" };
      return;
    }
    steps.outlook = { st: "doing", msg: "0/" + dates.length + "日" };
    render();
    try {
      const r = await env.outlook.fetchDates(dates, s(), (p) => {
        steps.outlook = { st: "doing", msg: (p.current ? C.dateLabel(p.current) + " " : "") + p.done + "/" + p.total + "日" };
        renderSteps();
      });
      for (const d of dates) {
        const labels = r.byDate[d] || [];
        data.days[d] = {
          events: C.buildEvents(labels, s(), data.learned, d),
          overrides: {}, status: "new", rawCount: labels.length,
          fetchedAt: Date.now(), href: listItem(d).href
        };
        if (labels.length) data.lastRawLabels = labels;
      }
      await persist(["days"]);
      if (data.lastRawLabels) await env.store.set({ lastRawLabels: data.lastRawLabels });
      steps.outlook = { st: "done", msg: dates.length + "日分を読みました" };
    } catch (e) {
      steps.outlook = { st: "error", msg: e.code === "OUTLOOK_LOGIN" ? "ログインが必要です" : "読めません" };
      if (e.code === "OUTLOOK_LOGIN") banner("Outlookにログインしていません。サインインしてから「もう一度試す」を押してください。", "ログイン画面を表示", () => env.outlook.showTab(e.tab), () => fetchOutlookRetry(dates, total));
      else banner("Outlookの予定を読めませんでした: " + e.message, "", null, () => fetchOutlookRetry(dates, total));
    }
  }
  async function fetchOutlookRetry(dates, total) {
    if (busy) return;
    busy = true; hideBanner();
    try { await fetchOutlook(dates, total); } finally { busy = false; render(); }
  }

  // ---------- 5: 入力して一時保存 ----------
  async function submit(save) {
    const d = current;
    const day = data.days[d];
    if (!day || busy) return;
    const comp = compute(d);
    if (save && comp.rows.some((r) => !r.code) && s().nippoProjValue !== "name") {
      showResult(d, "ng", "プロジェクトコードがないプロジェクトがあるため保存しませんでした。予定のプロジェクトを選び直すか、オプションでコードを設定してください。");
      return;
    }
    busy = true;
    showResult(d, "", save ? "日報システムに入力して一時保存しています…" : "日報システムに入力しています…");
    updateButtons();
    try {
      const payload = C.buildPayload(d, day.events, comp, s());
      const r = await env.nippo.fill(s(), listItem(d), payload, save);
      if (r.error) { showResult(d, "ng", r.error, r.tab); return; }
      if (!r.ok) {
        showResult(d, "ng", "入れられなかった欄があるため保存していません。", r.tab, r.missing, "入れられなかった欄");
        return;
      }
      if (!save) {
        showResult(d, "ok", "入力しました（保存はしていません）。日報システムの画面で確認できます。", r.tab, r.filled, "入力した欄");
        return;
      }
      // 一時保存できた → 分類を覚える
      day.status = "saved";
      day.savedAt = Date.now();
      data.learned = C.learn(data.learned, day.events, d, s());
      for (const k in data.days) if (k !== d && data.days[k].status !== "saved") data.days[k].events.forEach((e) => C.repredict(e, s(), data.learned));
      await persist(["days", "learned"]);
      showResult(d, "ok", C.dateLabel(d) + " を一時保存しました。分類を覚えたので、ほかの日の予測も更新しています。", r.tab, r.filled, "入力した欄");
      pushLearned();
      const next = shownDates().find((x) => x > d && data.days[x] && data.days[x].status !== "saved")
        || shownDates().find((x) => data.days[x] && data.days[x].status !== "saved");
      if (next) current = next;
    } catch (e) {
      showResult(d, "ng", "入力できませんでした: " + e.message, e.tab);
    } finally {
      busy = false;
      render();
    }
  }
  function showResult(date, kind, text, tab, items, itemsLabel) {
    lastResult = { date, kind, text, tab, items: items || [], itemsLabel };
    renderResult();
  }
  async function pushLearned() {
    if (!S.configured(s())) return;
    setSync("分類をConfluenceに保存しています…");
    try {
      await S.pushPersonal(env, data);
      await persist(["meta"]);
      setSync("分類をConfluenceに保存しました");
    } catch (e) {
      setSync("Confluenceに保存できませんでした: " + e.message + "（このPCには保存済み）");
    }
  }

  // ---------- 表示 ----------
  function renderSteps() {
    const ol = $("steps");
    const dates = shownDates();
    const ready = dates.filter((d) => data.days[d]);
    const review = ready.reduce((n, d) => n + reviewCount(data.days[d]), 0);
    const saved = ready.filter((d) => data.days[d].status === "saved").length;
    const all = [
      ["日報システムを開く", steps.nippo],
      ["未提出の日", steps.list],
      ["その日の予定", steps.outlook],
      ["確認", ready.length ? { st: review ? "doing" : "done", msg: review ? "要確認の予定 " + review + "件" : "要確認なし" } : { st: "todo", msg: "" }],
      ["入力して一時保存", ready.length ? { st: saved === ready.length ? "done" : (saved ? "doing" : "todo"), msg: saved + "/" + ready.length + "日" } : { st: "todo", msg: "" }]
    ];
    ol.textContent = "";
    all.forEach(([name, st], i) => {
      const li = document.createElement("li");
      li.className = st.st;
      li.innerHTML = '<span class="n"></span><b></b><span class="s"></span>';
      li.querySelector(".n").textContent = String(i + 1);
      li.querySelector("b").textContent = name;
      li.querySelector(".s").textContent = st.msg || (st.st === "todo" ? "まだ" : "");
      if (st.msg) li.querySelector(".s").title = st.msg;
      ol.append(li);
    });
  }

  function statusOf(d) {
    const day = data.days[d];
    if (!day) return ["none", "予定待ち"];
    if (day.status === "saved") return ["saved", "一時保存済"];
    const n = reviewCount(day);
    return n ? ["review", "要確認 " + n] : ["ready", "確認待ち"];
  }

  function renderDates() {
    const ul = $("dateList");
    ul.textContent = "";
    const dates = shownDates();
    $("datesCount").textContent = dates.length ? dates.length + "日" : "";
    if (!dates.length) {
      ul.innerHTML = '<li class="empty">' + (data.meta.listAt ? "未提出の日はありません" : "日報システムから読み込みます") + "</li>";
      return;
    }
    for (const d of dates) {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.setAttribute("aria-current", d === current);
      const [cls, txt] = statusOf(d);
      const comp = compute(d);
      b.innerHTML = '<span class="d"></span><span class="st"></span><span class="s"></span>';
      b.querySelector(".d").textContent = C.dateLabel(d);
      b.querySelector(".st").className = "st st-" + cls;
      b.querySelector(".st").textContent = txt;
      b.querySelector(".s").textContent = comp ? C.fromMin(comp.workStart) + "–" + C.fromMin(comp.workEnd) + "・実働 " + C.hoursStr(comp.workedMin) + "h" : "―";
      b.onclick = () => { current = d; render(); };
      li.append(b);
      ul.append(li);
    }
  }

  function chipFor(ev) {
    const c = document.createElement("span");
    let cls, txt;
    if (ev.isBreak) { cls = "break"; txt = "休憩"; }
    else if (ev.catSource === "manual" || ev.projSource === "manual") { cls = "manual"; txt = "変更済み"; }
    else if (ev.catSource === "none" || ev.projSource === "none") { cls = "none"; txt = "分類できません"; }
    else if (ev.catSource === "similar" || ev.projSource === "similar") {
      cls = "similar"; txt = "似た予定から " + Math.round(ev.score * 100) + "%";
      c.title = "「" + ev.ref + "」の分類を使っています";
    }
    else if (ev.catSource === "same" || ev.projSource === "same") { cls = "same"; txt = "前回と同じ"; }
    else { cls = "rule"; txt = "キーワード"; }
    c.className = "chip src-" + cls;
    c.textContent = txt;
    return c;
  }
  function select(list, def, value, label, onChange) {
    const sel = document.createElement("select");
    sel.setAttribute("aria-label", label);
    list.map((x) => x.name).filter(Boolean).concat(def).forEach((n) => {
      const o = document.createElement("option");
      o.value = n;
      o.textContent = n;
      if (n === value) o.selected = true;
      sel.append(o);
    });
    sel.onchange = () => onChange(sel.value);
    return sel;
  }
  function eventRow(ev, day) {
    const tr = document.createElement("tr");
    if (ev.isBreak) tr.className = "break";
    else if (ev.catSource === "manual" || ev.projSource === "manual") tr.className = "manual";
    const tdT = document.createElement("td"); tdT.className = "time";
    tdT.textContent = ev.allDay ? "終日" : ev.start + "-" + ev.end;
    const tdN = document.createElement("td"); tdN.className = "title";
    const t = document.createElement("span"); t.className = "t"; t.textContent = ev.title; t.title = ev.raw;
    tdN.append(t, chipFor(ev));
    const tdC = document.createElement("td"), tdP = document.createElement("td");
    if (ev.isBreak) {
      tdC.textContent = "休憩"; tdP.textContent = "時間から引きます";
    } else {
      const change = (field, src) => async (v) => {
        ev[field] = v; ev[src] = "manual";
        if (day.overrides) delete day.overrides.projectMinutes;   // 分類を変えたら時間は計算し直す
        if (day.status === "saved") day.status = "new";
        await persist(["days"]);
        render();
      };
      tdC.append(select(s().categories, s().defaultCategory, ev.category, ev.title + " の業務区分", change("category", "catSource")));
      tdP.append(select(s().projects, s().defaultProject, ev.project, ev.title + " のプロジェクト", change("project", "projSource")));
    }
    tr.append(tdT, tdN, tdC, tdP);
    return tr;
  }

  function renderDetail() {
    const d = current;
    const day = d && data.days[d];
    $("detail").hidden = !d;
    if (!d) return;
    $("dTitle").textContent = C.dateLong(d);
    const [, st] = statusOf(d);
    $("dMeta").textContent = day ? st + "・Outlookの予定 " + day.events.filter((e) => !e.isBreak).length + "件" : "Outlookの予定を読み込むと表示されます";
    const has = !!day;
    ["tStart", "tEnd", "tBreak"].forEach((id) => { $(id).disabled = !has; });
    renderResult();
    if (!has) {
      ["allocBody", "reviewBody", "autoBody", "dWarn"].forEach((id) => { $(id).textContent = ""; });
      $("tWorked").textContent = "―"; $("allocTotal").textContent = ""; $("content").textContent = "";
      $("autoSummary").textContent = ""; $("reviewNote").textContent = ""; $("tNote").textContent = "";
      return;
    }
    const comp = compute(d);
    const ov = day.overrides || {};

    // 警告
    const w = $("dWarn");
    w.textContent = "";
    comp.warnings.forEach((m) => { const li = document.createElement("li"); li.textContent = m; w.append(li); });

    // 勤務時間
    const setIf = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v; };
    setIf("tStart", C.fromMin(comp.workStart));
    setIf("tEnd", C.fromMin(comp.workEnd));
    setIf("tBreak", comp.breakMin);
    $("tWorked").textContent = C.hoursStr(comp.workedMin) + "h";
    const mode = { wider: "既定の勤務時間と予定の広い方", events: "最初と最後の予定", default: "既定の勤務時間" }[s().workTimeMode] || "";
    const timesEdited = ov.workStart || ov.workEnd || (ov.breakMin != null && ov.breakMin !== "");
    $("tNote").textContent = timesEdited
      ? "手で変更しています（予定からだと " + C.fromMin(comp.autoStart) + "–" + C.fromMin(comp.autoEnd) + "）"
      : "予定から計算（" + mode + "。休憩は" + (comp.hadBreakEvent ? "休憩の予定から" : "既定の " + s().defaultBreakMin + "分") + "）";
    $("resetTimes").hidden = !timesEdited;

    // プロジェクト別
    const body = $("allocBody");
    body.textContent = "";
    if (!comp.rows.length) body.innerHTML = '<tr><td colspan="3" class="noevents">作業時間がありません</td></tr>';
    comp.rows.forEach((r) => {
      const tr = document.createElement("tr");
      const tdC = document.createElement("td"); tdC.className = "code" + (r.code ? "" : " missing"); tdC.textContent = r.code || "コードなし";
      const tdN = document.createElement("td"); tdN.textContent = r.project;
      const tdH = document.createElement("td"); tdH.className = "num";
      const inp = document.createElement("input");
      inp.type = "number"; inp.step = String((+s().roundUnit || 15) / 60); inp.min = "0";
      inp.value = C.hoursStr(r.minutes);
      inp.id = "alloc-" + r.project;
      inp.setAttribute("aria-label", r.project + " の作業時間");
      inp.onchange = async () => {
        const pm = {};
        comp.rows.forEach((x) => { pm[x.project] = x.minutes; });
        pm[r.project] = Math.max(0, Math.round((parseFloat(inp.value) || 0) * 60));
        day.overrides = Object.assign({}, day.overrides, { projectMinutes: pm });
        if (day.status === "saved") day.status = "new";
        await persist(["days"]);
        render();
      };
      tdH.append(inp);
      tr.append(tdC, tdN, tdH);
      body.append(tr);
    });
    $("allocTotal").textContent = C.hoursStr(comp.total) + "h";
    $("resetAlloc").hidden = !comp.manual;

    // 予定の分類
    const review = day.events.filter((e) => e.review);
    const auto = day.events.filter((e) => !e.review);
    const rb = $("reviewBody");
    rb.textContent = "";
    if (!review.length) rb.innerHTML = '<tr><td colspan="4" class="noevents">確認が必要な予定はありません</td></tr>';
    review.forEach((ev) => rb.append(eventRow(ev, day)));
    $("reviewNote").textContent = review.length ? "似た予定から推測したものと、分類できなかったものです" : "";
    const ab = $("autoBody");
    ab.textContent = "";
    auto.forEach((ev) => ab.append(eventRow(ev, day)));
    $("autoSummary").textContent = "前回と同じ・キーワードで決まった予定（" + auto.length + "件）";
    $("autoBox").hidden = !auto.length;

    $("content").textContent = C.buildPayload(d, day.events, comp, s()).content;
  }

  function renderResult() {
    const box = $("fillResult");
    if (!lastResult || lastResult.date !== current) { box.hidden = true; return; }
    box.hidden = false;
    box.className = "result" + (lastResult.kind ? " " + lastResult.kind : "");
    box.textContent = "";
    const p = document.createElement("div");
    p.textContent = lastResult.text;
    box.append(p);
    if (lastResult.items.length) {
      const cap = document.createElement("div");
      cap.className = "muted";
      cap.textContent = lastResult.itemsLabel;
      const ul = document.createElement("ul");
      lastResult.items.forEach((x) => { const li = document.createElement("li"); li.textContent = x; ul.append(li); });
      box.append(cap, ul);
    }
    if (lastResult.tab) {
      const b = document.createElement("button");
      b.textContent = "日報システムの画面を表示";
      b.onclick = () => env.nippo.showTab(lastResult.tab);
      box.append(b);
    }
  }

  function updateButtons() {
    const day = current && data.days[current];
    $("saveDay").disabled = busy || !day;
    $("tryFill").disabled = busy || !day;
    $("rerun").disabled = busy;
    $("copyJson").disabled = !day;
    $("saveDay").textContent = day && day.status === "saved" ? "もう一度入力して一時保存" : "確認OK・入力して一時保存";
  }

  function render() {
    const dates = shownDates();
    if (!dates.includes(current)) current = dates.find((d) => data.days[d] && data.days[d].status !== "saved") || dates[0] || "";
    renderSteps();
    renderDates();
    renderDetail();
    updateButtons();
  }

  // ---------- 入力欄の操作 ----------
  async function setOverride(key, value) {
    const day = data.days[current];
    if (!day) return;
    day.overrides = Object.assign({}, day.overrides);
    if (value === "" || value == null) delete day.overrides[key];
    else day.overrides[key] = value;
    delete day.overrides.projectMinutes;
    if (day.status === "saved") day.status = "new";
    await persist(["days"]);
    render();
  }

  // ---------- 初期化 ----------
  async function init() {
    data = await S.loadLocal(env);
    $("openOptions").onclick = () => env.openOptions();
    $("rerun").onclick = () => run({ refetch: true });
    $("saveDay").onclick = () => submit(true);
    $("tryFill").onclick = () => submit(false);
    $("tStart").onchange = () => setOverride("workStart", $("tStart").value);
    $("tEnd").onchange = () => setOverride("workEnd", $("tEnd").value);
    $("tBreak").onchange = () => setOverride("breakMin", $("tBreak").value === "" ? "" : Math.max(0, parseInt($("tBreak").value, 10) || 0));
    $("resetTimes").onclick = async () => {
      const day = data.days[current];
      if (!day) return;
      ["workStart", "workEnd", "breakMin", "projectMinutes"].forEach((k) => delete day.overrides[k]);
      await persist(["days"]);
      render();
    };
    $("resetAlloc").onclick = async () => {
      const day = data.days[current];
      if (!day) return;
      delete day.overrides.projectMinutes;
      await persist(["days"]);
      render();
    };
    $("copyJson").onclick = async () => {
      const day = data.days[current];
      if (!day) return;
      const json = JSON.stringify(C.toJSON(current, day.events, compute(current), s()), null, 2);
      try { await env.copy(json); setSync(C.dateLabel(current) + " のJSONをコピーしました"); }
      catch (e) { setSync("コピーできませんでした"); }
    };

    // オプションで設定が変わったら反映
    if (env.store.onChanged) env.store.onChanged((ch) => {
      let touched = false;
      if (ch.settings && JSON.stringify(ch.settings) !== JSON.stringify(data.settings)) { data.settings = C.mergeSettings(ch.settings); touched = true; }
      if (ch.learned && JSON.stringify(ch.learned) !== JSON.stringify(data.learned)) { data.learned = ch.learned; touched = true; }
      if (touched) {
        for (const k in data.days) if (data.days[k].status !== "saved") data.days[k].events.forEach((e) => C.repredict(e, s(), data.learned));
        render();
      }
    });

    render();
    // Confluenceからチームの設定と振り分けデータを読んでから始める
    if (S.configured(s())) {
      setSync("Confluenceから読み込んでいます…");
      try {
        const r = await S.pull(env, data);
        for (const k in data.days) if (data.days[k].status !== "saved") data.days[k].events.forEach((e) => C.repredict(e, s(), data.learned));
        await persist();
        setSync(r.notes.length ? r.notes.join("・") : "Confluenceと同期しました");
      } catch (e) {
        setSync("Confluence: " + e.message + "（このPCのデータで続けます）");
      }
    }
    run();
  }

  window.NippoApp = { init };
  if (!window.NippoAppManualInit) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();
  }
})();
