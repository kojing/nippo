(function () {
  "use strict";
  const C = window.NippoCore;
  const S = window.NippoSync;
  const env = window.NippoEnv;
  const root = document.getElementById("nippoOptions");
  const $ = (id) => root.querySelector("#" + id);

  // 画面で選ぶ欄: [設定キー, 名前, 説明, 必須, 行の中か]
  const PICK_LIST = [
    ["nippoRowSelector", "未提出の行", "一覧で1日分を表す行のどれか1つをクリックすると、同じ形の行すべてが対象になります", true, false]
  ];
  const PICK_FORM = [
    ["nippoStartSelector", "業務開始の欄", "", true, false],
    ["nippoEndSelector", "業務終了の欄", "", true, false],
    ["nippoBreakSelector", "休憩の欄", "ない場合は空のままにします", false, false],
    ["nippoProjRowSelector", "プロジェクトの行", "プロジェクトを入れる行のどこかをクリックします", true, false],
    ["nippoProjCodeSelector", "行の中のプロジェクト欄", "先に「プロジェクトの行」を選んでから、1行目のプロジェクト欄をクリックします", true, true],
    ["nippoProjHoursSelector", "行の中の作業時間欄", "1行目の作業時間欄をクリックします", true, true],
    ["nippoAddRowSelector", "行を追加するボタン", "行が足りないときに押します。ない場合は空", false, false],
    ["nippoContentSelector", "作業内容の欄", "予定の一覧を文章で入れます。ない場合は空", false, false],
    ["nippoSaveSelector", "一時保存ボタン", "", true, false]
  ];
  const PICKS = PICK_LIST.concat(PICK_FORM);

  const TEXT = ["nippoListUrl", "nippoRowFilter", "nippoFormUrl", "nippoTimeFormat", "nippoHoursFormat", "nippoBreakFormat", "nippoProjValue",
    "workStartDefault", "workEndDefault", "workTimeMode", "breakKeywords", "gapMode", "gapProject",
    "defaultProject", "defaultCategory", "matchFields", "confluenceBaseUrl", "confluencePageId",
    "customSelector", "excludeKeywords", "lineTemplate", "allDayLineTemplate", "projectHeaderTemplate", "contentTemplate"]
    .concat(PICKS.map((p) => p[0]));
  const NUM = { defaultBreakMin: [0, 180, true], roundUnit: [1, 60, true], learnThreshold: [0.3, 0.95, false], learnMaxEntries: [50, 3000, true] };
  const CHECKS = ["excludeCanceled", "excludeAllDay", "learnEnabled"];
  const RADIOS = ["fetchUnit", "extractMode", "readFrom"];
  const RULES = {
    projects: { box: "projs", code: true, newName: "新しいプロジェクト" },
    categories: { box: "cats", code: false, newName: "新しい区分" }
  };

  let data = null;
  let dirty = false;

  // ---------- 画面で選ぶ欄を作る ----------
  function buildPicks() {
    const make = (box, list) => {
      $(box).textContent = "";
      for (const [key, name, hint, req, inRow] of list) {
        const w = document.createElement("div");
        w.className = "pick" + (req ? " req" : "");
        w.innerHTML = `<label for="${key}"></label>
          <div class="row"><input type="text" id="${key}" class="code"><button type="button" data-pick="${key}">画面で選ぶ</button></div>
          <div class="found" id="${key}Found"></div>`;
        w.querySelector("label").textContent = name;
        if (hint) {
          const h = document.createElement("p");
          h.className = "hint";
          h.textContent = hint;
          w.insertBefore(h, w.querySelector(".found"));
        }
        w.querySelector("button").onclick = () => pick(key, name, inRow);
        $(box).append(w);
      }
    };
    make("pickList", PICK_LIST);
    make("pickForm", PICK_FORM);
  }

  async function pick(key, name, inRow) {
    collect();
    const s = data.settings;
    const permission = env.requestOrigins([s.nippoListUrl]);   // クリック直後に許可を求める
    if (!s.nippoListUrl) { found(key, "先に「一覧ページのURL」を入れてください", true); return; }
    if (inRow && !s.nippoProjRowSelector) { found(key, "先に「プロジェクトの行」を選んでください", true); return; }
    if (!(await permission.catch(() => false))) { found(key, "日報システムへのアクセスが許可されませんでした", true); return; }
    found(key, "日報システムの画面で「" + name + "」をクリックしてください（Escでやめる）");
    try { await env.nippo.pick(s, key, name, inRow ? s.nippoProjRowSelector : ""); }
    catch (e) { found(key, e.message, true); }
  }
  function found(key, msg, ng) {
    const el = $(key + "Found");
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle("ng", !!ng);
  }
  function onPicked(p) {
    if (!p || !p.field || !$(p.field)) return;
    if (p.cancelled) { found(p.field, "やめました"); return; }
    $(p.field).value = p.selector;
    const rows = p.field === "nippoRowSelector" || p.field === "nippoProjRowSelector";
    found(p.field, p.note || ((rows ? p.count + "行に一致" : "選んだ要素") + (p.sample ? "：「" + p.sample + "」" : "")), !!p.note);
    markDirty();
    update();
  }

  // ---------- 画面 ⇄ 設定 ----------
  function fillGapProjects() {
    const sel = $("gapProject");
    const cur = data.settings.gapProject;
    sel.textContent = "";
    data.settings.projects.map((p) => p.name).filter(Boolean).concat(data.settings.defaultProject).forEach((n) => {
      const o = document.createElement("option");
      o.value = n; o.textContent = n;
      sel.append(o);
    });
    sel.value = cur && [...sel.options].some((o) => o.value === cur) ? cur : sel.options[0] && sel.options[0].value;
  }
  function fill() {
    const s = data.settings;
    fillGapProjects();
    for (const k of TEXT) if ($(k)) $(k).value = s[k] ?? "";
    for (const k in NUM) $(k).value = s[k];
    for (const k of CHECKS) $(k).checked = !!s[k];
    for (const k of RADIOS) root.querySelectorAll(`input[name=${k}]`).forEach((r) => { r.checked = r.value === s[k]; });
    for (const k in RULES) renderRules(k);
    renderLearned();
    update();
  }
  function collect() {
    const s = data.settings;
    for (const k of TEXT) if ($(k)) s[k] = $(k).tagName === "TEXTAREA" ? $(k).value : $(k).value.trim();
    for (const k in NUM) {
      const [min, max, int] = NUM[k];
      let v = int ? parseInt($(k).value, 10) : parseFloat($(k).value);
      if (!Number.isFinite(v)) v = C.DEFAULT_SETTINGS[k];
      s[k] = Math.max(min, Math.min(max, v));
    }
    for (const k of CHECKS) s[k] = $(k).checked;
    for (const k of RADIOS) { const r = root.querySelector(`input[name=${k}]:checked`); if (r) s[k] = r.value; }
    for (const k in RULES) {
      s[k] = [...$(RULES[k].box).querySelectorAll(".rule")].map((row) => {
        const o = { name: row.querySelector(".name").value.trim(), keywords: row.querySelector(".kw").value };
        if (RULES[k].code) o.code = row.querySelector(".code-in").value.trim();
        return o;
      });
    }
  }

  function renderRules(key) {
    const conf = RULES[key];
    const box = $(conf.box);
    box.textContent = "";
    const list = data.settings[key];
    list.forEach((r, i) => {
      const row = document.createElement("div");
      row.className = "rule";
      row.innerHTML = `
        <span class="order">${i + 1}</span>
        <input type="text" class="name" id="${conf.box}Name${i}" aria-label="名前" placeholder="名前">
        ${conf.code ? `<input type="text" class="code-in code" id="${conf.box}Code${i}" aria-label="コード" placeholder="コード">` : ""}
        <textarea class="kw code" id="${conf.box}Kw${i}" rows="2" aria-label="キーワード（1行に1つ）" placeholder="キーワードを1行に1つ"></textarea>
        <div class="ops">
          <button type="button" data-op="up" aria-label="上へ" title="上へ" ${i === 0 ? "disabled" : ""}>↑</button>
          <button type="button" data-op="down" aria-label="下へ" title="下へ" ${i === list.length - 1 ? "disabled" : ""}>↓</button>
          <button type="button" data-op="del">削除</button>
        </div>`;
      row.querySelector(".name").value = r.name || "";
      row.querySelector(".kw").value = r.keywords || "";
      if (conf.code) row.querySelector(".code-in").value = r.code || "";
      row.querySelectorAll("button").forEach((b) => {
        b.onclick = () => {
          collect();
          const l = data.settings[key];
          if (b.dataset.op === "up" && i > 0) [l[i - 1], l[i]] = [l[i], l[i - 1]];
          if (b.dataset.op === "down" && i < l.length - 1) [l[i + 1], l[i]] = [l[i], l[i + 1]];
          if (b.dataset.op === "del") l.splice(i, 1);
          renderRules(key); fillGapProjects(); markDirty(); update();
        };
      });
      box.append(row);
    });
  }

  // ---------- 覚えている分類 ----------
  function renderLearned() {
    const body = $("learnedBody");
    body.textContent = "";
    const q = $("learnedFilter").value.trim().toLowerCase();
    const keys = Object.keys(data.learned).sort((a, b) => (data.learned[b].updated || "").localeCompare(data.learned[a].updated || ""));
    $("learnedCount").textContent = keys.length + "件";
    const shown = keys.filter((k) => !q || (data.learned[k].title + data.learned[k].category + data.learned[k].project).toLowerCase().includes(q));
    if (!shown.length) {
      body.innerHTML = `<tr><td colspan="6" class="muted">${keys.length ? "当てはまるものがありません" : "まだありません。日報まとめで一時保存すると増えます"}</td></tr>`;
      return;
    }
    for (const k of shown.slice(0, 300)) {
      const e = data.learned[k];
      const tr = document.createElement("tr");
      [e.title, e.project, e.category, e.count, e.updated ? e.updated.slice(5).replace("-", "/") : ""].forEach((v, i) => {
        const td = document.createElement("td");
        td.textContent = v;
        if (i >= 3) td.className = "n";
        tr.append(td);
      });
      const td = document.createElement("td");
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = "忘れる";
      b.setAttribute("aria-label", "「" + e.title + "」を忘れる");
      b.onclick = async () => {
        delete data.learned[k];
        await S.saveLocal(env, data, ["learned"]);
        renderLearned(); update();
        setStatus("「" + e.title + "」を忘れました");
        pushLearnedQuiet();
      };
      td.append(b);
      tr.append(td);
      body.append(tr);
    }
  }
  async function pushLearnedQuiet() {
    if (!S.configured(data.settings)) return;
    try { await S.pushPersonal(env, data); await S.saveLocal(env, data, ["meta"]); }
    catch (e) { cfStatus("Confluence: " + e.message, true); }
  }

  // ---------- プレビュー ----------
  function cell(tr, text, cls) { const td = document.createElement("td"); td.textContent = text; if (cls) td.className = cls; tr.append(td); return td; }
  function update() {
    collect();
    const s = data.settings;
    $("selectorBox").hidden = s.extractMode !== "selector";
    $("gapProjectBox").hidden = s.gapMode !== "project";
    const useLast = data.lastRawLabels.length > 0;
    const labels = useLast ? data.lastRawLabels : C.SAMPLE_LABELS;
    $("pvSource").textContent = useLast ? "最後にOutlookから読んだ1日分で表示しています" : "サンプルの1日で表示しています（Outlookから読むと実際の予定に変わります）";
    const events = C.buildEvents(labels, s, data.learned);
    const date = (events.find((e) => e.date) || {}).date || env.today();
    const comp = C.computeDay(events, s, {});
    const payload = C.buildPayload(date, events, comp, s);

    $("pvTimes").innerHTML = "";
    [["開始", C.fromMin(comp.workStart)], ["終了", C.fromMin(comp.workEnd)], ["休憩", comp.breakMin + "分"], ["実働", C.hoursStr(comp.workedMin) + "h"]].forEach(([k, v]) => {
      const d = document.createElement("div");
      d.innerHTML = "<span></span><b></b>";
      d.querySelector("span").textContent = k; d.querySelector("b").textContent = v;
      $("pvTimes").append(d);
    });
    const ab = $("pvAlloc"); ab.textContent = "";
    comp.rows.forEach((r) => { const tr = document.createElement("tr"); cell(tr, r.code || "―", "c"); cell(tr, r.project); cell(tr, C.hoursStr(r.minutes) + "h", "num"); ab.append(tr); });
    const w = $("pvWarn"); w.textContent = "";
    comp.warnings.forEach((m) => { const li = document.createElement("li"); li.textContent = m; w.append(li); });

    const fb = $("pvFields"); fb.textContent = "";
    const rows = [["業務開始", payload.startText], ["業務終了", payload.endText]];
    if (s.nippoBreakSelector) rows.push(["休憩", payload.breakText]);
    payload.projects.forEach((p, i) => rows.push([(i + 1) + "行目", p.valueText + "　" + p.hoursText]));
    if (s.nippoContentSelector) rows.push(["作業内容", payload.content]);
    rows.forEach(([k, v]) => { const tr = document.createElement("tr"); cell(tr, k); cell(tr, v, "v"); fb.append(tr); });

    const t = $("parsed"); t.textContent = "";
    events.filter((e) => !e.isBreak).forEach((ev) => {
      const tr = document.createElement("tr");
      cell(tr, ev.allDay ? "終日" : ev.start, "t");
      cell(tr, ev.title);
      const td = cell(tr, "");
      const chip = document.createElement("span");
      const src = ev.projSource === "none" || ev.catSource === "none" ? "none" : (ev.projSource === "similar" || ev.catSource === "similar") ? "similar" : (ev.projSource === "same" ? "same" : "");
      chip.className = "chip" + (src ? " src-" + src : "");
      chip.textContent = ev.project + " / " + ev.category;
      if (src === "similar") chip.title = "「" + ev.ref + "」から推測";
      td.append(chip);
      t.append(tr);
    });
  }

  function setStatus(msg) { $("saveStatus").textContent = msg; }
  function markDirty() { dirty = true; setStatus("未保存の変更があります"); }

  // ---------- 保存 ----------
  async function save() {
    collect();
    const permission = env.requestOrigins([data.settings.nippoListUrl, data.settings.confluenceBaseUrl].filter(Boolean));
    let ok = true;
    try { ok = await permission; } catch (e) { ok = false; }
    await S.saveLocal(env, data, ["settings"]);
    dirty = false;
    const missing = C.nippoReady(data.settings);
    setStatus(!ok ? "保存しました。日報システムまたはConfluenceへのアクセスが許可されていないため、そのままでは読み書きできません"
      : missing.length ? "保存しました（日報システムの設定がまだ足りません: " + missing.join("、") + "）" : "保存しました");
  }
  function reset() {
    const keep = {};
    ["confluenceBaseUrl", "confluencePageId"].forEach((k) => { keep[k] = data.settings[k]; });
    data.settings = C.mergeSettings(keep);
    fill();
    markDirty();
    setStatus("初期値に戻しました（保存で確定）");
  }
  function exportSettings() {
    collect();
    const blob = new Blob([JSON.stringify(data.settings, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "nippo-settings.json";
    a.click();
    URL.revokeObjectURL(a.href);
  }
  function importSettings(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        data.settings = C.mergeSettings(JSON.parse(reader.result));
        fill(); markDirty();
        setStatus("読み込みました（保存で確定）");
      } catch (e) { setStatus("読み込めませんでした。JSONの形式を確認してください"); }
    };
    reader.readAsText(file);
  }

  // ---------- 日報システムのテスト ----------
  async function testList() {
    collect();
    const permission = env.requestOrigins([data.settings.nippoListUrl]);
    const out = $("listResult");
    out.classList.remove("ng");
    if (!data.settings.nippoListUrl || !data.settings.nippoRowSelector) { out.textContent = "一覧ページのURLと「未提出の行」を入れてください"; out.classList.add("ng"); return; }
    if (!(await permission.catch(() => false))) { out.textContent = "日報システムへのアクセスが許可されませんでした"; out.classList.add("ng"); return; }
    out.textContent = "読んでいます…";
    try {
      const r = await env.nippo.readUnsubmitted(data.settings);
      out.textContent = r.dates.length
        ? "行 " + r.found + "件のうち、未提出 " + r.dates.length + "日：" + r.dates.map((x) => C.dateLabel(x.date)).join("、")
        : "行は " + r.found + "件見つかりましたが、未提出の日はありませんでした（「未提出と判断する文字」と日付の書き方を確認してください）";
    } catch (e) { out.textContent = e.message; out.classList.add("ng"); }
  }
  async function openNippo() {
    collect();
    const permission = env.requestOrigins([data.settings.nippoListUrl]);
    if (!(await permission.catch(() => false))) { $("listResult").textContent = "日報システムへのアクセスが許可されませんでした"; return; }
    try { await env.nippo.open(data.settings); } catch (e) { $("listResult").textContent = e.message; }
  }

  // ---------- Confluence ----------
  function cfStatus(msg, ng) { $("cfStatus").textContent = msg; $("cfStatus").classList.toggle("ng", !!ng); }
  async function withConfluence(fn) {
    collect();
    const permission = env.requestOrigins([data.settings.confluenceBaseUrl]);
    if (!S.configured(data.settings)) { cfStatus("ConfluenceのURLとページIDを入れてください", true); return; }
    if (!(await permission.catch(() => false))) { cfStatus("Confluenceへのアクセスが許可されませんでした", true); return; }
    try { await fn(); } catch (e) { cfStatus(e.message, true); }
  }
  const cfTest = () => withConfluence(async () => {
    cfStatus("確認しています…");
    const r = await S.test(env, data.settings);
    cfStatus("接続できました。ページ「" + r.title + "」・" + r.user.name + " さん・チームの設定" + (r.hasShared ? "あり" : "なし") + "・自分の分類データ" + (r.hasMine ? "あり" : "なし"));
  });
  const cfLoad = () => withConfluence(async () => {
    cfStatus("読み込んでいます…");
    data.meta.sharedAt = 0;   // 新しくなくても読み込む
    const r = await S.pull(env, data);
    await S.saveLocal(env, data);
    fill();
    dirty = false;
    cfStatus((r.notes.length ? r.notes.join("・") : "チームの設定はまだありません") + (data.meta.sharedBy ? "（最後に保存した人: " + data.meta.sharedBy + " さん）" : ""));
    setStatus("Confluenceの内容を反映して保存しました");
  });
  const cfSave = () => withConfluence(async () => {
    $("cfConfirm").hidden = true;
    cfStatus("保存しています…");
    await S.saveLocal(env, data, ["settings"]);
    const r = await S.pushShared(env, data);
    await S.saveLocal(env, data, ["meta"]);
    dirty = false;
    setStatus("保存しました");
    cfStatus("チームの設定を保存しました（" + r.parts + "個のプロパティに分けて保存）");
  });

  // ---------- 初期化 ----------
  async function init() {
    data = await S.loadLocal(env);
    buildPicks();
    fill();
    const main = root.querySelector("main");
    main.addEventListener("input", (e) => {
      if (e.target.id === "learnedFilter") { renderLearned(); return; }
      markDirty(); update();
    });
    main.addEventListener("change", (e) => {
      if (e.target.id === "learnedFilter") return;
      if (e.target.classList.contains("name") || e.target.id === "defaultProject") fillGapProjects();
      update();
    });
    $("addProj").onclick = () => { collect(); data.settings.projects.push({ name: RULES.projects.newName, code: "", keywords: "" }); renderRules("projects"); fillGapProjects(); markDirty(); update(); };
    $("addCat").onclick = () => { collect(); data.settings.categories.push({ name: RULES.categories.newName, keywords: "" }); renderRules("categories"); markDirty(); update(); };
    $("save").onclick = save;
    $("reset").onclick = reset;
    $("export").onclick = exportSettings;
    $("import").onclick = () => $("importFile").click();
    $("importFile").onchange = (e) => e.target.files[0] && importSettings(e.target.files[0]);
    $("testList").onclick = testList;
    $("openNippo").onclick = openNippo;
    $("clearLearned").onclick = () => { $("clearConfirm").hidden = false; };
    $("clearNo").onclick = () => { $("clearConfirm").hidden = true; };
    $("clearYes").onclick = async () => {
      data.learned = {};
      await S.saveLocal(env, data, ["learned"]);
      $("clearConfirm").hidden = true;
      renderLearned(); update();
      setStatus("覚えている分類をすべて削除しました");
      pushLearnedQuiet();
    };
    $("cfTest").onclick = cfTest;
    $("cfLoad").onclick = cfLoad;
    $("cfSave").onclick = () => { $("cfConfirm").hidden = false; };
    $("cfSaveNo").onclick = () => { $("cfConfirm").hidden = true; };
    $("cfSaveYes").onclick = cfSave;
    if (env.isDemo) { $("export").disabled = true; $("export").title = "プレビューでは使えません"; }

    if (env.store.onChanged) env.store.onChanged((ch) => {
      if (ch.picked) onPicked(ch.picked);
      if (ch.learned) { data.learned = ch.learned; renderLearned(); update(); }
      if (ch.lastRawLabels) { data.lastRawLabels = ch.lastRawLabels; update(); }
    });
    window.addEventListener("beforeunload", (e) => { if (dirty && !env.isDemo) e.preventDefault(); });
  }

  window.NippoOptions = { init, onPicked: (p) => onPicked(p) };
  if (!window.NippoOptionsManualInit) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();
  }
})();
