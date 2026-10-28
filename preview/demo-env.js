/* プレビュー用の実行環境：メモリ上の保存、模擬の日報システム、サンプルの予定表、仮想のConfluenceページ */
(function () {
  "use strict";
  const C = window.NippoCore;
  const A = window.NippoAdapter;
  const TODAY = "2026-10-28";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clone = (o) => JSON.parse(JSON.stringify(o));

  // ================= サンプルの予定表 =================
  const BY_WD = {
    1: [["週次定例（UIチーム）", "10:00", "11:00", "会議室A"], ["昼休み", "12:00", "13:00", ""], ["バトルHUD 改修作業", "13:00", "17:00", ""], ["交通費精算", "17:00", "17:15", ""]],
    2: [["UIデザインレビュー（バトル画面）", "10:00", "11:30", "会議室B"], ["ショップ画面 モック作成", "13:00", "15:00", ""], ["1on1 佐藤", "15:00", "15:30", "Teams"], ["イベントバナー 調整", "16:00", "18:00", ""]],
    3: [["UIデザインレビュー（バトル画面）", "10:00", "11:30", "会議室B"], ["昼休み", "12:00", "13:00", ""], ["ショップ画面 モック作成", "13:00", "15:00", ""], ["1on1 佐藤", "15:00", "15:30", "Teams"], ["キャンセル済み: ベンダー打ち合わせ", "16:00", "17:00", ""], ["アイコン素材 書き出し", "17:15", "19:00", ""]],
    4: [["UIデザインレビュー（ショップ画面）", "10:00", "11:00", "会議室B"], ["キャラ詳細画面 調整 続き", "11:00", "12:00", ""], ["昼休み", "12:00", "13:00", ""], ["アイコン素材 書き出し #2", "13:00", "15:30", ""], ["面接（UIデザイナー）", "16:00", "17:00", "会議室C"]],
    5: [["週報まとめ", "9:45", "10:30", ""], ["バトルリザルト画面 ワイヤー作成", "11:00", "15:00", ""], ["勤怠申請", "17:30", "17:45", ""]]
  };
  const VARIANT = {
    "2026-10-27": [["1on1 鈴木", "17:00", "17:30", "Teams"]],
    "2026-10-23": [["ストア申請素材 チェック", "15:30", "16:30", ""]],
    "2026-10-26": [["ガチャ演出すり合わせ（第2回）", "17:15", "18:15", "Teams"]]
  };
  function labelsFor(date) {
    const wd = C.weekday(date);
    const [y, m, d] = date.split("-").map(Number);
    const items = [["朝会", "9:30", "9:45", "Teams"]].concat(BY_WD[wd] || [], VARIANT[date] || []);
    return items.map(([t, s, e, loc]) =>
      `${t}, ${s} から ${e}, ${y}年${m}月${d}日 ${C.WD_JA[wd]}曜日${loc ? ", 場所: " + loc : ""}${t === "朝会" ? ", 主催者 田中 美咲" : ""}`);
  }

  // ================= 保存 =================
  const learnedSeed = {};
  [["UIデザインレビュー（バトル画面）", "レビュー", "バトルUI改修", 3, "2026-10-14"],
   ["1on1 佐藤", "会議", "共通・管理", 4, "2026-10-14"],
   ["バトルHUD 改修作業", "制作", "バトルUI改修", 2, "2026-10-19"],
   ["キャラ詳細画面 調整", "制作", "バトルUI改修", 2, "2026-10-15"],
   ["イベントバナー 制作", "制作", "ショップ刷新", 1, "2026-10-13"],
   ["ガチャ演出 すり合わせ", "会議", "ショップ刷新", 1, "2026-10-09"]].forEach(([t, c, p, n, u]) => {
    learnedSeed[C.normTitle(t)] = { title: t, category: c, project: p, count: n, updated: u, organizer: "" };
  });
  const mem = {
    settings: C.mergeSettings({
      nippoListUrl: "https://nippo.example.co.jp/reports",
      nippoRowSelector: "#mockNippo .m-list tbody tr",
      nippoRowFilter: "未提出",
      nippoFormUrl: "",
      nippoStartSelector: "#f-start",
      nippoEndSelector: "#f-end",
      nippoBreakSelector: "#f-break",
      nippoProjRowSelector: "#mockNippo .m-pj tbody tr",
      nippoProjCodeSelector: 'select[name$="code"]',
      nippoProjHoursSelector: 'input[name$="hours"]',
      nippoAddRowSelector: "#f-addrow",
      nippoContentSelector: "#f-content",
      nippoSaveSelector: "#f-save",
      confluenceBaseUrl: "https://confluence.example.co.jp",
      confluencePageId: "123456789"
    }),
    learned: learnedSeed,
    days: {},
    meta: {}
  };
  const listeners = [];

  // ================= 仮想Confluence =================
  const pageProps = new Map();
  const fakeUser = { userKey: "8a7f80cb6e0f1a2b", username: "kouji", displayName: "こうじ" };
  async function fakeReq(path, opts) {
    await sleep(120);
    opts = opts || {};
    const method = opts.method || "GET";
    if (path === "/rest/api/user/current") return clone(fakeUser);
    let m = path.match(/^\/rest\/api\/content\/(\d+)$/);
    if (m) return { id: m[1], title: "日報アシスタント データ" };
    m = path.match(/^\/rest\/api\/content\/\d+\/property\?limit=(\d+)&start=(\d+)/);
    if (m) return { results: [...pageProps.values()].map(clone).slice(+m[2], +m[2] + +m[1]) };
    m = path.match(/^\/rest\/api\/content\/\d+\/property$/);
    if (m && method === "POST") {
      const b = JSON.parse(opts.body);
      pageProps.set(b.key, { key: b.key, value: b.value, version: { number: 1 } });
      return clone(pageProps.get(b.key));
    }
    m = path.match(/^\/rest\/api\/content\/\d+\/property\/(.+)$/);
    if (m) {
      const key = decodeURIComponent(m[1]);
      if (method === "PUT") {
        const b = JSON.parse(opts.body);
        pageProps.set(key, { key, value: b.value, version: { number: b.version.number } });
        return clone(pageProps.get(key));
      }
      if (method === "DELETE") { pageProps.delete(key); return null; }
      return pageProps.has(key) ? clone(pageProps.get(key)) : null;
    }
    return null;
  }
  function makeConfluence(base, pageId, shard) {
    const c = new window.NippoConfluence.ConfluenceStore(base, pageId, shard);
    c.req = fakeReq;
    return c;
  }

  // ================= 模擬の日報システム =================
  const PJ_OPTIONS = [["", "選択してください"], ["PJ-000", "PJ-000 共通・管理"], ["PJ-101", "PJ-101 バトルUI改修"], ["PJ-102", "PJ-102 ショップ刷新"], ["PJ-103", "PJ-103 アイコン制作"], ["PJ-900", "PJ-900 その他"]];
  const mock = {
    days: {
      "2026-10-19": { status: "提出済" }, "2026-10-20": { status: "提出済" },
      "2026-10-21": { status: "未提出" }, "2026-10-22": { status: "未提出" }, "2026-10-23": { status: "未提出" },
      "2026-10-26": { status: "未提出" }, "2026-10-27": { status: "未提出" }, "2026-10-28": { status: "未提出" }
    },
    view: "list",
    current: "",
    onChange: null
  };
  const el = (id) => document.getElementById(id);
  function mockToast(msg) {
    const t = el("m-toast");
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(mockToast.timer);
    mockToast.timer = setTimeout(() => { t.hidden = true; }, 2600);
  }
  function renderList() {
    const tb = el("m-list-body");
    tb.textContent = "";
    Object.keys(mock.days).sort().reverse().forEach((d) => {
      const day = mock.days[d];
      const tr = document.createElement("tr");
      const [y, m, dd] = d.split("-");
      tr.innerHTML = `<td><a href="#" data-date="${d}">${y}/${m}/${dd}（${C.WD_JA[C.weekday(d)]}）</a></td><td><span class="m-st"></span></td><td class="m-h"></td>`;
      const st = tr.querySelector(".m-st");
      st.textContent = day.status;
      st.dataset.st = day.status;
      tr.querySelector(".m-h").textContent = day.form ? day.form.start + "–" + day.form.end : "";
      tr.querySelector("a").onclick = (e) => { e.preventDefault(); showForm(d); };
      tb.append(tr);
    });
  }
  function pjRow(i, v) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td><select name="pj[${i}].code" aria-label="${i + 1}行目のプロジェクト"></select></td><td><input name="pj[${i}].hours" type="text" inputmode="decimal" aria-label="${i + 1}行目の時間" placeholder="0.0"></td>`;
    const sel = tr.querySelector("select");
    PJ_OPTIONS.forEach(([val, text]) => { const o = document.createElement("option"); o.value = val; o.textContent = text; sel.append(o); });
    if (v) { sel.value = v.code; tr.querySelector("input").value = v.hours; }
    return tr;
  }
  function showList() {
    mock.view = "list"; mock.current = "";
    el("m-url").textContent = "nippo.example.co.jp/reports";
    el("m-list").hidden = false; el("m-form").hidden = true;
    renderList();
  }
  function showForm(d) {
    mock.view = "form"; mock.current = d;
    el("m-url").textContent = "nippo.example.co.jp/reports/edit?date=" + d;
    el("m-list").hidden = true; el("m-form").hidden = false;
    const f = mock.days[d].form || { start: "", end: "", brk: "", rows: [], content: "" };
    el("m-date").textContent = C.dateLong(d) + " の日報（" + mock.days[d].status + "）";
    el("f-start").value = f.start; el("f-end").value = f.end; el("f-break").value = f.brk;
    const tb = el("m-pj-body");
    tb.textContent = "";
    const n = Math.max(2, f.rows.length);
    for (let i = 0; i < n; i++) tb.append(pjRow(i, f.rows[i]));
    el("f-content").value = f.content;
  }
  function bindMock() {
    el("f-addrow").onclick = () => { const tb = el("m-pj-body"); tb.append(pjRow(tb.children.length)); };
    el("f-back").onclick = showList;
    el("f-save").onclick = () => {
      const d = mock.current;
      if (!d) return;
      const rows = [...el("m-pj-body").children].map((tr) => ({ code: tr.querySelector("select").value, hours: tr.querySelector("input").value }))
        .filter((r) => r.code || r.hours);
      mock.days[d].form = { start: el("f-start").value, end: el("f-end").value, brk: el("f-break").value, rows, content: el("f-content").value };
      if (mock.days[d].status === "未提出") mock.days[d].status = "一時保存";
      el("m-date").textContent = C.dateLong(d) + " の日報（" + mock.days[d].status + "）";
      mockToast(C.dateLabel(d) + " を一時保存しました");
      if (mock.onChange) mock.onChange(d);
    };
    showList();
  }

  const outlookState = { loggedIn: false, onShowLogin: null, onFetch: null, onShowNippo: null };

  window.NippoDemo = { outlookState, labelsFor, TODAY, pageProps, mock, bindMock, showList, showForm };
  window.NippoEnv = {
    isDemo: true,
    store: {
      get: async (keys) => { const o = {}; [].concat(keys).forEach((k) => { if (k in mem) o[k] = clone(mem[k]); }); return o; },
      set: async (obj) => { const c = clone(obj); Object.assign(mem, c); listeners.forEach((fn) => { try { fn(clone(c)); } catch (e) { console.error(e); } }); },
      onChanged: (fn) => listeners.push(fn)
    },
    today: () => TODAY,
    nippo: {
      readUnsubmitted: async (s) => {
        showList();
        if (outlookState.onShowNippo) outlookState.onShowNippo("一覧を読んでいます");
        await sleep(500);
        const r = await A.readUnsubmitted(Object.assign(C.nippoConfig(s), { waitMs: 1500 }));
        if (r.error) { const e = new Error(r.error); e.code = "NIPPO_CONFIG"; throw e; }
        if (!r.found) { const e = new Error("日報の一覧が見つかりません。オプションの「未提出の行」を確認してください"); e.code = "NIPPO_LOGIN"; throw e; }
        return Object.assign(r, { title: "日報一覧", tab: null });
      },
      fill: async (s, item, payload, save) => {
        showForm(item.date);
        if (outlookState.onShowNippo) outlookState.onShowNippo(save ? "入力して一時保存しています" : "入力しています");
        await sleep(400);
        const r = await A.fillForm(C.nippoConfig(s), Object.assign({}, payload, { save }));
        r.tab = { demo: true };
        return r;
      },
      pick: async (s, field, label, rowSel) => {
        const isForm = !["nippoRowSelector"].includes(field);
        if (isForm && mock.view !== "form") showForm(Object.keys(mock.days).sort().find((d) => mock.days[d].status !== "提出済"));
        if (!isForm && mock.view !== "list") showList();
        if (outlookState.onShowNippo) outlookState.onShowNippo("要素を選んでください");
        await sleep(450);
        window.__nippoOnPick = (p) => { window.NippoEnv.store.set({ picked: p }); setTimeout(() => { const o = document.getElementById("options"); if (o) o.scrollIntoView({ behavior: "smooth", block: "start" }); }, 300); };
        A.startPicker(field, label, rowSel);
      },
      showTab: async () => { if (outlookState.onShowNippo) outlookState.onShowNippo(""); },
      open: async () => { if (outlookState.onShowNippo) outlookState.onShowNippo(""); }
    },
    outlook: {
      detect: async () => ({ state: outlookState.loggedIn ? "calendar" : "login", tab: null }),
      fetchDates: async (dates, s, onProgress) => {
        if (!outlookState.loggedIn) { const e = new Error("Outlookにログインしていません"); e.code = "OUTLOOK_LOGIN"; e.tab = null; throw e; }
        const remaining = new Set(dates);
        const byDate = {};
        while (remaining.size) {
          const d = [...remaining].sort()[0];
          onProgress({ done: dates.length - remaining.size, total: dates.length, current: d });
          if (outlookState.onFetch) outlookState.onFetch(d, s.fetchUnit);
          await sleep(s.fetchUnit === "day" ? 350 : 700);
          if (s.fetchUnit !== "day") {
            const win = C.safeWeekWindow(d);
            for (const t of [...remaining]) if (t >= win.start && t <= win.end) { byDate[t] = labelsFor(t); remaining.delete(t); }
          } else { byDate[d] = labelsFor(d); remaining.delete(d); }
        }
        onProgress({ done: dates.length, total: dates.length, current: "" });
        return { byDate };
      },
      showTab: async () => outlookState.onShowLogin && outlookState.onShowLogin(),
      openCalendar: async () => outlookState.onShowLogin && outlookState.onShowLogin()
    },
    confluence: makeConfluence,
    requestOrigins: async () => true,
    openOptions: () => { const o = document.getElementById("options"); if (o) o.scrollIntoView({ behavior: "smooth" }); },
    openApp: () => {},
    copy: (text) => navigator.clipboard.writeText(text)
  };
})();
