/* 業務カウントダウンの振り返り
 * Confluence の振り返りページに、このファイルを添付し、HTML マクロに次の数行を書く（confluence/timer-report-macro.html）。
 *   <div id="nippo-timer-report" data-page-id="保存先のページID"></div>
 *   <script src="/download/attachments/このページのID/timer-report.js"></script>
 * 保存先ページの Content Properties を、目次（nippo.timer.index）を見て「選んだ人・期間の月」だけ読む。
 * 一度読んだ月はブラウザに残し、Confluence 側が更新されていなければ読み直さない。
 * data-page-id が空なら、このページ自身の Content Properties を読む。
 */
(function () {
  "use strict";
  // 置き場所：<div id="nippo-timer-report"> または class="nippo-timer-report" の要素（いくつでも）
  var hosts = [].slice.call(document.querySelectorAll("#nippo-timer-report, .nippo-timer-report"));
  hosts.forEach(function (host) { if (!host.shadowRoot) mount(host); });
  function mount(host) {
  var root = host.attachShadow({ mode: "open" });

  // 比率の分母：記録した時間すべて（未入力・離席を含む）
  var CATS = [
    { k: "w", name: "作業", color: "#2a9d78" },
    { k: "k", name: "検討", color: "#3b7fd9" },
    { k: "m", name: "会議", color: "#8a6ee0" },
    { k: "s", name: "相談", color: "#e0a23a" },
    { k: "g", name: "未入力", color: "#e5534b" },
    { k: "a", name: "離席", color: "#b8b2a6" }
  ];
  var CAT = {}; CATS.forEach(function (c) { CAT[c.k] = c; });
  var WD = ["日", "月", "火", "水", "木", "金", "土"];

  root.innerHTML = '<style>' +
    ':host{all:initial;display:block;font:14px/1.6 "Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic UI","Meiryo",system-ui,sans-serif;color:#1d2433;-webkit-font-smoothing:antialiased}' +
    '*{box-sizing:border-box;min-width:0}button{font:inherit;color:inherit;cursor:pointer}' +
    '.wrap{display:grid;gap:18px;max-width:1120px;position:relative}' +
    '.top{display:flex;flex-wrap:wrap;gap:12px 16px;align-items:flex-end;justify-content:space-between}' +
    '.top h2{font-size:26px;line-height:1.2;margin:0;font-weight:700;letter-spacing:.01em}.who{color:#6b7385;font-size:13px;margin-top:4px;display:flex;gap:8px;align-items:center}' +
    '.who select{font:inherit;font-size:13px;padding:2px 6px;border:1px solid #dde1e8;border-radius:6px;background:#fff}' +
    '.ctrl{display:flex;flex-wrap:wrap;gap:8px;align-items:center}' +
    '.seg{display:inline-flex;background:#f1f3f6;border-radius:999px;padding:3px}.seg button{border:0;background:none;border-radius:999px;padding:4px 12px;font-size:12px;color:#4b5365}.seg button.on{background:#fff;color:#1d2433;box-shadow:0 1px 3px rgba(20,30,50,.12);font-weight:600}' +
    '.range{display:inline-flex;align-items:center;gap:8px;padding:7px 14px;border:1px solid #dde1e8;border-radius:999px;background:#fff;font-weight:600;font-variant-numeric:tabular-nums}.range svg{color:#6b7385}' +
    '.pop{position:absolute;right:0;top:64px;z-index:10;background:#fff;border:1px solid #e6e9ef;border-radius:16px;box-shadow:0 18px 48px rgba(20,30,50,.18);padding:16px;display:grid;gap:10px;width:min(560px,100%)}' +
    '.pop[hidden]{display:none}.cal-head{display:flex;justify-content:space-between;align-items:center}.cal-head button{border:0;background:#f1f3f6;border-radius:8px;width:30px;height:30px;font-size:16px}' +
    '.cals{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:18px}.cal b{display:block;text-align:center;font-weight:600;margin-bottom:6px}' +
    '.grid{display:grid;grid-template-columns:repeat(7,1fr);gap:2px;text-align:center;font-size:12px}.grid .wd{color:#9aa1b0;font-size:11px}' +
    '.d{border:0;background:none;padding:6px 0;border-radius:8px;position:relative;font-variant-numeric:tabular-nums}.d:hover{background:#f1f3f6}' +
    '.d.has::after{content:"";position:absolute;left:50%;bottom:2px;width:4px;height:4px;margin-left:-2px;border-radius:50%;background:#2a9d78}' +
    '.d.in{background:#eaf1fd;border-radius:0}.d.edge{background:#1d2433;color:#fff;border-radius:8px}.d.edge::after{background:#fff}.d.off{color:#c9cdd6}.d.today{box-shadow:inset 0 0 0 1px #1d2433}' +
    '.pop-foot{display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#6b7385}.pop-foot button{border:0;background:#1d2433;color:#fff;border-radius:8px;padding:5px 14px}' +
    '.card{background:#fff;border:1px solid #eceef2;border-radius:18px;padding:20px 22px;box-shadow:0 1px 2px rgba(20,30,50,.04)}' +
    '.card h3{font-size:15px;margin:0;font-weight:700}.card .sub{font-size:12px;color:#8a91a1;margin:2px 0 14px}' +
    '.hero{display:grid;grid-template-columns:240px minmax(0,1fr);gap:28px;align-items:center}' +
    '.donut{position:relative;width:240px;height:240px}.donut svg{display:block}.donut .c{position:absolute;inset:0;display:grid;place-content:center;text-align:center}' +
    '.donut .c span{font-size:12px;color:#8a91a1}.donut .c b{font-size:40px;line-height:1.05;font-weight:700;font-variant-numeric:tabular-nums}.donut .c small{font-size:12px;color:#8a91a1}' +
    '.cats{display:grid;gap:12px}.cr{display:grid;grid-template-columns:12px 56px minmax(0,1fr) 64px;gap:12px;align-items:center}' +
    '.cr .dot{width:12px;height:12px;border-radius:4px}.cr .nm{font-weight:600}.cr .tr{height:8px;border-radius:999px;background:#f1f3f6;overflow:hidden}.cr .tr i{display:block;height:100%;border-radius:999px}' +
    '.cr .pc{text-align:right;font-size:22px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1}.cr .pc small{display:block;font-size:11px;font-weight:400;color:#9aa1b0;margin-top:3px}' +
    '.hatch{background-image:repeating-linear-gradient(135deg,rgba(255,255,255,.55) 0 3px,transparent 3px 6px)}' +
    '.legend{display:flex;flex-wrap:wrap;gap:14px;font-size:12px;color:#6b7385;margin-bottom:12px}.legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}' +
    '.cols{display:flex;align-items:stretch;gap:4px;height:190px}' +
    '.col{flex:1;display:flex;flex-direction:column;gap:2px;border-radius:6px;overflow:hidden}.col i{display:block;width:100%}.col:hover{opacity:.85}.col.empty{background:#f6f7f9}' +
    '.xl{display:flex;gap:4px;font-size:10px;color:#8a91a1;margin-top:6px}.xl span{flex:1;text-align:center;white-space:nowrap;overflow:hidden}' +
    '.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:18px}' +
    '.row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 12px;align-items:center;padding:10px 0;border-top:1px solid #f1f3f6}.row:first-of-type{border-top:0;padding-top:0}' +
    '.row .nm{display:flex;align-items:center;gap:8px;overflow:hidden}.row .nm em{font-style:normal;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.row .pc{text-align:right;font-size:20px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1}.row .pc small{font-size:11px;font-weight:400;color:#9aa1b0;margin-left:6px}' +
    '.mix{grid-column:1/-1;display:flex;gap:2px;height:8px;border-radius:999px;overflow:hidden;background:#f1f3f6}.mix i{display:block;height:100%}' +
    '.tag{font-size:11px;border-radius:6px;padding:1px 7px;flex:none;font-weight:600}' +
    '.muted{color:#8a91a1;font-size:12px}.err{background:#fdecea;color:#b42318;padding:12px 14px;border-radius:12px}' +
    '.loading{height:3px;border-radius:2px;background:linear-gradient(90deg,#eceef2 0,#c9cdd6 50%,#eceef2 100%);background-size:200% 100%;animation:ld 1.2s linear infinite}@keyframes ld{to{background-position:-200% 0}}' +
    '@media(prefers-reduced-motion:reduce){.loading{animation:none}}' +
    '@media(max-width:640px){.hero{grid-template-columns:1fr;justify-items:center}.cats{width:100%}.cols{height:140px}.two{grid-template-columns:1fr}.top h2{font-size:22px}}' +
    '</style><div class="wrap" id="app"><div class="loading"></div></div>';
  var app = root.getElementById("app");

  // ---------- データ（必要な月だけ読む） ----------
  var SRC = window.NippoTimerReportSource || null;     // プレビュー用
  var ctx = (window.AJS && AJS.contextPath && AJS.contextPath()) || "";
  function meta(n) { var m = document.querySelector('meta[name="' + n + '"]'); return m ? m.getAttribute("content") : ""; }
  var attrId = String(host.getAttribute("data-page-id") || "").trim();
  var selfPage = !/^\d+$/.test(attrId);   // 数字でなければ（空・書き換え忘れ）このページ自身を読む
  var pageId = (!selfPage && attrId) || (window.AJS && AJS.params && AJS.params.pageId) || meta("ajs-page-id") || (SRC ? "preview" : "");
  function api(path) {
    return fetch(ctx + path, { credentials: "same-origin", headers: { Accept: "application/json" } }).then(function (r) {
      if (r.status === 404) return null;
      if (!r.ok) throw new Error("Confluenceがエラーを返しました（" + r.status + "）");
      return r.json();
    });
  }
  function getProp(key) {
    if (SRC) return Promise.resolve(SRC.prop(key));
    return api("/rest/api/content/" + encodeURIComponent(pageId) + "/property/" + encodeURIComponent(key) + "?expand=version");
  }
  function currentUser() {
    if (SRC) return SRC.user();
    return api("/rest/api/user/current").then(function (u) { return u ? (u.userKey || u.username || "") : ""; }).catch(function () { return ""; });
  }
  // prefix.0 を読み、分割数が分かったら残りを並行して読む。.0 の at が同じならブラウザに残した分を使う
  var CACHE = "nippoTimerReport:" + pageId + ":";
  function cacheGet(k) { try { return JSON.parse(localStorage.getItem(CACHE + k) || "null"); } catch (e) { return null; } }
  function cacheSet(k, v) { try { localStorage.setItem(CACHE + k, JSON.stringify(v)); } catch (e) { /* 入りきらなければ使わない */ } }
  function readBlob(prefix, useCache) {
    return getProp(prefix + ".0").then(function (first) {
      if (!first || !first.value) return null;
      var v0 = first.value, n = v0.n || 1, at = v0.at;
      if (useCache) { var c = cacheGet(prefix); if (c && c.at === at) return c.data; }
      var keys = []; for (var i = 1; i < n; i++) keys.push(prefix + "." + i);
      return Promise.all(keys.map(getProp)).then(function (rest) {
        var parts = [v0].concat(rest.map(function (p) { return p && p.value; }));
        if (parts.some(function (p) { return !p || p.at !== at; })) return null;     // 書き込み途中
        var data;
        try { data = JSON.parse(parts.map(function (p) { return p.d; }).join("")); } catch (e) { return null; }
        if (useCache) cacheSet(prefix, { at: at, data: data });
        return data;
      });
    });
  }
  // 目次がない古いページ用：全部読んでから組み立てる
  function legacyAll() {
    var all = [];
    function page(start) {
      return api("/rest/api/content/" + encodeURIComponent(pageId) + "/property?limit=100&start=" + start).then(function (r) {
        var res = (r && r.results) || [];
        all = all.concat(res);
        return res.length === 100 && start < 5000 ? page(start + 100) : all;
      });
    }
    return (SRC ? Promise.resolve([]) : page(0)).then(function (props) {
      diag.props = props.length;
      diag.timerProps = props.filter(function (p) { return /^nippo\.timer\./.test(p.key); }).length;
      var re = /^nippo\.timer\.([^.]+)\.(\d{4}-\d{2})\.(\d+)$/, groups = {};
      props.forEach(function (p) {
        var m = re.exec(p.key); if (!m) return;
        var g = groups[m[1] + "|" + m[2]] = groups[m[1] + "|" + m[2]] || { user: m[1], month: m[2], parts: [] };
        g.parts.push({ i: +m[3], v: p.value || {} });
      });
      var users = {};
      Object.keys(groups).forEach(function (k) {
        var g = groups[k]; g.parts.sort(function (a, b) { return a.i - b.i; });
        var n = g.parts[0].v.n, at = g.parts[0].v.at;
        var set = g.parts.filter(function (p) { return p.v.at === at && p.i < n; });
        if (set.length !== n) return;
        var data; try { data = JSON.parse(set.map(function (p) { return p.v.d; }).join("")); } catch (e) { return; }
        var u = users[g.user] = users[g.user] || { key: g.user, name: data.user || g.user, months: {}, days: {}, loaded: {} };
        u.months[g.month] = at; u.loaded[g.month] = true;
        Object.assign(u.days, data.days || {});
      });
      return users;
    });
  }
  var diag = { index: false, props: null };   // データが出ないときに原因を見せる
  function loadIndex() {
    return readBlob("nippo.timer.index", false).then(function (idx) {
      diag.index = !!(idx && idx.users);
      if (!idx || !idx.users) return legacyAll();
      var users = {};
      Object.keys(idx.users).forEach(function (k) { var u = idx.users[k]; users[k] = { key: k, name: u.name || k, months: u.months || {}, days: {}, loaded: {} }; });
      return users;
    });
  }
  // 表示する期間の月のうち、まだ読んでいない月だけ読む
  function ensureMonths(u, months) {
    var need = months.filter(function (m) { return u.months[m] && !u.loaded[m]; });
    if (!need.length) return Promise.resolve(false);
    return Promise.all(need.map(function (m) {
      return readBlob("nippo.timer." + u.key + "." + m, true).then(function (data) {
        u.loaded[m] = true;
        if (data && data.days) Object.assign(u.days, data.days);
      });
    })).then(function () { return true; });
  }

  // ---------- 日付・計算 ----------
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function ds(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function pd(s) { var p = s.split("-").map(Number); return new Date(p[0], p[1] - 1, p[2] || 1); }
  function add(s, n) { var d = pd(s); d.setDate(d.getDate() + n); return ds(d); }
  function rangeDays(a, b) { var out = []; for (var d = a; d <= b; d = add(d, 1)) out.push(d); return out; }
  function monthsOf(a, b) { var out = [], m = a.slice(0, 7); while (m <= b.slice(0, 7)) { out.push(m); var d = pd(m + "-01"); d.setMonth(d.getMonth() + 1); m = ds(d).slice(0, 7); } return out; }
  function md(s) { return (+s.slice(5, 7)) + "/" + (+s.slice(8)); }
  function mondayOf(s) { var d = pd(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return ds(d); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function h(min) { return (Math.round(min / 6) / 10).toFixed(1) + "h"; }
  function hs(min) { var x = min / 60; return (x >= 100 ? Math.round(x) : Math.round(x * 10) / 10) + "h"; }
  function pct(v, all) { return all ? Math.round(100 * v / all) : 0; }
  function norm(day) {   // 古いまとめの「雑務」(x) は作業として数える
    if (!day || day._n) return day;
    var t = day.t = day.t || {};
    if (t.x) { t.w = (t.w || 0) + t.x; delete t.x; }
    (day.i || []).forEach(function (it) { if (it[1] === "x") it[1] = "w"; });
    day._n = 1;
    return day;
  }
  function zero() { return { w: 0, k: 0, m: 0, s: 0, g: 0, a: 0 }; }
  function addT(a, t) { CATS.forEach(function (c) { a[c.k] += t[c.k] || 0; }); return a; }
  function total(t) { return CATS.reduce(function (s, c) { return s + (t[c.k] || 0); }, 0); }
  function tint(hex, a) { var n = parseInt(hex.slice(1), 16); return "rgba(" + (n >> 16) + "," + (n >> 8 & 255) + "," + (n & 255) + "," + a + ")"; }

  // ---------- 期間 ----------
  var today = ds(new Date());
  var PRESETS = [
    { id: "month", name: "今月", get: function () { return [today.slice(0, 8) + "01", today]; } },
    { id: "last", name: "先月", get: function () { var d = pd(today.slice(0, 8) + "01"); d.setDate(0); var e = ds(d); return [e.slice(0, 8) + "01", e]; } },
    { id: "4w", name: "4週", get: function () { return [add(today, -27), today]; } },
    { id: "3m", name: "3か月", get: function () { var d = pd(today); d.setMonth(d.getMonth() - 3); d.setDate(d.getDate() + 1); return [ds(d), today]; } },
    { id: "half", name: "半年", get: function () { var d = pd(today); d.setMonth(d.getMonth() - 6); d.setDate(d.getDate() + 1); return [ds(d), today]; } }
  ];
  var state = { users: {}, user: "", from: "", to: "", preset: "month", pick: null, calMonth: "", open: false, loading: false };
  function setPreset(id) { var p = PRESETS.filter(function (x) { return x.id === id; })[0]; var r = p.get(); state.from = r[0]; state.to = r[1]; state.preset = id; }

  // 期間や人を変えたら、足りない月を読んでから描く
  function refresh() {
    var u = state.users[state.user];
    if (!u) { render(); return; }
    var months = monthsOf(state.from, state.to);
    if (state.open) months = months.concat(monthsOf(add(state.calMonth + "-01", -31), state.calMonth + "-28"));
    var need = months.some(function (m) { return u.months[m] && !u.loaded[m]; });
    state.loading = need;
    render();
    if (need) ensureMonths(u, months).then(function () { state.loading = false; render(); }).catch(function (e) { app.innerHTML = '<p class="err">' + esc(e.message) + "</p>"; });
  }

  // ---------- 画面 ----------
  var CAL_ICON = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3"/></svg>';
  function render() {
    var u = state.users[state.user];
    var days = rangeDays(state.from, state.to);
    var userSel = Object.keys(state.users).length > 1 ? '<select id="user" aria-label="だれのデータ">' + Object.keys(state.users).map(function (k) { return '<option value="' + esc(k) + '"' + (k === state.user ? " selected" : "") + ">" + esc(state.users[k].name) + "</option>"; }).join("") + "</select>" : "<span>" + esc(u ? u.name : "") + "</span>";
    var head = '<div class="top"><div><div class="who">' + userSel + "<span>・" + days.length + "日間</span></div></div>" +
      '<div class="ctrl"><div class="seg">' + PRESETS.map(function (p) { return '<button data-preset="' + p.id + '" class="' + (state.preset === p.id ? "on" : "") + '">' + p.name + "</button>"; }).join("") + "</div>" +
      '<button class="range" id="range" aria-haspopup="dialog">' + CAL_ICON + esc(md(state.from)) + " – " + esc(md(state.to)) + "</button></div></div>" +
      '<div class="pop" id="pop" role="dialog" aria-label="期間をえらぶ"' + (state.open ? "" : " hidden") + ">" + calendar(u) + "</div>" +
      (state.loading ? '<div class="loading" aria-label="読み込んでいます"></div>' : "");
    if (!u) { app.innerHTML = head + '<div class="card"><p style="margin:0 0 8px;font-weight:600">記録が見つかりません</p>' + diagHtml() + "</div>"; bind(); return; }

    var rows = days.map(function (d) { return { d: d, v: norm(u.days[d]) }; });
    var withData = rows.filter(function (r) { return r.v; });
    var tot = zero();
    withData.forEach(function (r) { addT(tot, r.v.t); });
    var all = total(tot);
    var worked = tot.w + tot.k + tot.m + tot.s;
    if (!withData.length) { app.innerHTML = head + '<div class="card"><p class="muted" style="margin:0">' + (state.loading ? "読み込んでいます…" : "この期間の記録はありません。") + "</p></div>"; bind(); return; }

    // 1. 比率：ドーナツと区分ごとの一覧
    var shown = CATS.filter(function (c) { return tot[c.k] > 0 || c.k !== "a"; });
    var R = 98, SW = 26, C = 2 * Math.PI * R, off = 0, gap = 3;
    var arcs = shown.map(function (c) {
      var len = all ? C * tot[c.k] / all : 0;
      if (len <= 0) return "";
      var dash = Math.max(0.1, len - gap);
      var s = '<circle cx="120" cy="120" r="' + R + '" fill="none" stroke="' + c.color + '" stroke-width="' + SW + '" stroke-dasharray="' + dash.toFixed(2) + " " + (C - dash).toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) + '"><title>' + c.name + " " + pct(tot[c.k], all) + "%</title></circle>";
      off += len;
      return s;
    }).join("");
    var donut = '<div class="donut"><svg width="240" height="240" viewBox="0 0 240 240" role="img" aria-label="区分の比率"><circle cx="120" cy="120" r="' + R + '" fill="none" stroke="#f1f3f6" stroke-width="' + SW + '"/><g transform="rotate(-90 120 120)">' + arcs + "</g></svg>" +
      '<div class="c"><span>実働</span><b>' + hs(worked) + "</b><small>" + withData.length + "日分</small></div></div>";
    var catRows = '<div class="cats">' + shown.map(function (c) {
      var p = pct(tot[c.k], all);
      return '<div class="cr"><span class="dot' + (c.k === "g" ? " hatch" : "") + '" style="background-color:' + c.color + '"></span><span class="nm">' + c.name + '</span><span class="tr"><i style="width:' + p + "%;background:" + c.color + '"></i></span><span class="pc" style="color:' + c.color + '">' + p + "%<small>" + h(tot[c.k]) + "</small></span></div>";
    }).join("") + "</div>";
    var hero = '<div class="card"><div class="hero">' + donut + catRows + "</div></div>";

    // 2. 比率の移り変わり
    var unit = days.length <= 35 ? "day" : days.length <= 190 ? "week" : "month";
    var map = {}, order = [];
    rows.forEach(function (r) {
      var k = unit === "day" ? r.d : unit === "week" ? mondayOf(r.d) : r.d.slice(0, 7);
      if (!map[k]) { order.push(k); map[k] = { t: null }; }
      if (r.v) map[k].t = addT(map[k].t || zero(), r.v.t);
    });
    var labelOf = function (k) { return unit === "day" ? String(+k.slice(8)) : unit === "week" ? md(k) : (+k.slice(5)) + "月"; };
    var titleOf = function (k) { return unit === "day" ? md(k) + "（" + WD[pd(k).getDay()] + "）" : unit === "week" ? md(k) + " の週" : (+k.slice(0, 4)) + "年" + (+k.slice(5)) + "月"; };
    var cols = order.map(function (k) {
      var b = map[k];
      if (!b.t || !total(b.t)) return '<div class="col empty" title="' + esc(titleOf(k)) + '：記録なし"></div>';
      var a2 = total(b.t);
      var tip = titleOf(k) + "\n" + CATS.filter(function (c) { return b.t[c.k]; }).map(function (c) { return c.name + " " + pct(b.t[c.k], a2) + "%（" + h(b.t[c.k]) + "）"; }).join("\n");
      return '<div class="col" title="' + esc(tip) + '">' + CATS.map(function (c) { return b.t[c.k] ? '<i class="' + (c.k === "g" ? "hatch" : "") + '" style="flex:' + b.t[c.k] + ";background-color:" + c.color + '"></i>' : ""; }).join("") + "</div>";
    }).join("");
    var every = Math.ceil(order.length / 16);
    var xl = order.map(function (k, i) { return "<span>" + (i % every === 0 ? esc(labelOf(k)) : "") + "</span>"; }).join("");
    var trend = '<div class="card"><h3>比率の移り変わり</h3><p class="sub">' + { day: "日", week: "週", month: "月" }[unit] + 'ごと・それぞれを100%として</p><div class="legend">' +
      shown.map(function (c) { return '<span><i class="' + (c.k === "g" ? "hatch" : "") + '" style="background-color:' + c.color + '"></i>' + c.name + "</span>"; }).join("") + '</div><div class="cols">' + cols + '</div><div class="xl">' + xl + "</div></div>";

    // 3. 業務の種類別・多かったもの
    var byProj = {}, byItem = {};
    withData.forEach(function (r) {
      (r.v.i || []).forEach(function (it) {
        var proj = it[2] || "（種類なし）";
        var p = byProj[proj] = byProj[proj] || { name: proj, min: 0, t: zero() };
        p.min += it[3]; p.t[it[1]] = (p.t[it[1]] || 0) + it[3];
        var key = it[1] + "|" + it[0];
        var o = byItem[key] = byItem[key] || { name: it[0], kind: it[1], min: 0 };
        o.min += it[3];
      });
    });
    var projs = Object.keys(byProj).map(function (k) { return byProj[k]; }).sort(function (a, b) { return b.min - a.min; });
    var items = Object.keys(byItem).map(function (k) { return byItem[k]; }).sort(function (a, b) { return b.min - a.min; }).slice(0, 15);
    var projCard = '<div class="card"><h3>業務の種類別</h3><p class="sub">実働に占める比率・バーはその中の区分の内訳</p>' + projs.map(function (p) {
      return '<div class="row"><div class="nm"><em>' + esc(p.name) + '</em></div><div class="pc">' + pct(p.min, worked) + "%<small>" + h(p.min) + '</small></div><div class="mix">' +
        ["w", "k", "m", "s"].map(function (k) { return p.t[k] ? '<i style="flex:' + p.t[k] + ";background:" + CAT[k].color + '" title="' + CAT[k].name + " " + pct(p.t[k], p.min) + '%"></i>' : ""; }).join("") + "</div></div>";
    }).join("") + "</div>";
    var itemCard = '<div class="card"><h3>多かったもの</h3><p class="sub">実働に占める比率（上位15）</p>' + items.map(function (o) {
      var c = CAT[o.kind] || CAT.w;
      return '<div class="row"><div class="nm"><span class="tag" style="background:' + tint(c.color, .14) + ";color:" + c.color + '">' + c.name + "</span><em>" + esc(o.name) + '</em></div><div class="pc">' + pct(o.min, worked) + "%<small>" + h(o.min) + '</small></div><div class="mix"><i style="width:' + Math.max(1, pct(o.min, items[0].min)) + "%;background:" + c.color + '"></i></div></div>';
    }).join("") + "</div>";

    app.innerHTML = head + hero + trend + '<div class="two">' + projCard + itemCard + "</div>" +
      '<p class="muted" style="margin:0">業務カウントダウン（Chrome拡張）が、終わった日のまとめを月ごとにこのページへ送っています。</p>';
    bind();
  }

  // データが出ないときの手がかり
  function diagHtml() {
    var lines = [];
    lines.push("読んでいるページ：ID " + esc(pageId) + (diag.title ? "「" + esc(diag.title) + "」" : diag.title === null ? "（見つかりません）" : ""));
    if (selfPage) lines.push("HTMLマクロの data-page-id が" + (attrId ? "数字ではない（「" + esc(attrId) + "」）" : "空" ) + "ため、このページ自身を読んでいます。保存先ページを分けている場合は、data-page-id に保存先ページのIDを入れてください。");
    else if (diag.title === null) lines.push("このIDのページが見つからないか、見る権限がありません。");
    lines.push("目次（nippo.timer.index）：" + (diag.index ? "あり" : "なし"));
    if (diag.props != null) lines.push("このページの Content Properties：" + diag.props + "件（うち業務カウントダウンのもの " + (diag.timerProps || 0) + "件）");
    lines.push("ログイン中のユーザー：" + esc(diag.me || "（取得できません）"));
    lines.push("拡張機能の設定「保存先ページのID」がこのIDと同じか、「いま送る」でエラーが出ていないかを確かめてください。");
    return '<ul class="muted" style="margin:0;padding-left:18px;line-height:1.9">' + lines.map(function (l) { return "<li>" + l + "</li>"; }).join("") + "</ul>";
  }

  // 2か月分のカレンダー。1回目のクリックで開始、2回目で終了
  function calendar(u) {
    var m0 = state.calMonth || state.to.slice(0, 7);
    var prev = ds(new Date(pd(m0 + "-01").getFullYear(), pd(m0 + "-01").getMonth() - 1, 1)).slice(0, 7);
    var a = state.pick ? state.pick : state.from, b = state.pick ? state.pick : state.to;
    function month(m) {
      var first = pd(m + "-01"), y = first.getFullYear(), mo = first.getMonth();
      var cells = WD.map(function (w) { return '<span class="wd">' + w + "</span>"; }).join("");
      for (var i = 0; i < first.getDay(); i++) cells += "<span></span>";
      var n = new Date(y, mo + 1, 0).getDate();
      for (var d = 1; d <= n; d++) {
        var s = m + "-" + pad(d);
        var cls = "d" + (u && u.days[s] ? " has" : "") + (s >= a && s <= b ? " in" : "") + (s === a || s === b ? " edge" : "") + (s > today ? " off" : "") + (s === today ? " today" : "");
        cells += '<button class="' + cls + '" data-day="' + s + '">' + d + "</button>";
      }
      return '<div class="cal"><b>' + y + "年" + (mo + 1) + '月</b><div class="grid">' + cells + "</div></div>";
    }
    return '<div class="cal-head"><button data-cal="-1" aria-label="前の月">‹</button><span class="muted">' + (state.pick ? "終わりの日をえらぶ" : "始まりの日をえらぶ（緑の点は記録のある日）") + '</span><button data-cal="1" aria-label="次の月">›</button></div>' +
      '<div class="cals">' + month(prev) + month(m0) + '</div><div class="pop-foot"><span>' + esc(md(a)) + " – " + esc(md(b)) + '</span><button id="close">閉じる</button></div>';
  }

  function bind() {
    var sel = root.getElementById("user");
    if (sel) sel.onchange = function () { state.user = sel.value; refresh(); };
    root.getElementById("range").onclick = function () { state.open = !state.open; state.pick = null; state.calMonth = state.to.slice(0, 7); refresh(); };
    Array.prototype.forEach.call(root.querySelectorAll("[data-preset]"), function (b) { b.onclick = function () { setPreset(b.getAttribute("data-preset")); state.open = false; refresh(); }; });
    Array.prototype.forEach.call(root.querySelectorAll("[data-cal]"), function (b) {
      b.onclick = function () { var m = pd((state.calMonth || state.to.slice(0, 7)) + "-01"); m.setMonth(m.getMonth() + (+b.getAttribute("data-cal"))); state.calMonth = ds(m).slice(0, 7); refresh(); };
    });
    Array.prototype.forEach.call(root.querySelectorAll("[data-day]"), function (b) {
      b.onclick = function () {
        var s = b.getAttribute("data-day");
        if (!state.pick) { state.pick = s; render(); return; }
        var x = state.pick < s ? state.pick : s, y = state.pick < s ? s : state.pick;
        state.from = x; state.to = y; state.pick = null; state.preset = ""; state.open = false; refresh();
      };
    });
    var c = root.getElementById("close");
    if (c) c.onclick = function () { state.open = false; state.pick = null; render(); };
  }

  setPreset("month");
  if (!pageId) { app.innerHTML = '<p class="err">ページIDが分かりません。data-page-id にページIDを入れてください。</p>'; return; }
  var pageTitle = SRC ? Promise.resolve({ title: "プレビュー" }) : api("/rest/api/content/" + encodeURIComponent(pageId)).catch(function () { return null; });
  Promise.all([loadIndex(), currentUser(), pageTitle]).then(function (r) {
    state.users = r[0];
    diag.me = r[1];
    diag.title = r[2] ? r[2].title : null;
    var me = String(r[1] || "").replace(/[^A-Za-z0-9_-]/g, "_");
    state.user = state.users[me] ? me : (Object.keys(state.users)[0] || "");
    refresh();
  }).catch(function (e) { app.innerHTML = '<p class="err">' + esc(e.message) + "</p>"; });
  }
})();
