/* 振り返りページのプレビュー用：架空の3か月分のまとめを Content Properties の形で返す */
(function () {
  "use strict";
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const pad = (n) => String(n).padStart(2, "0");
  const TASKS = [
    ["UIアイコン差し替え", "w", "プロジェクト業務", 90], ["画面レイアウト調整", "w", "プロジェクト業務", 80],
    ["仕様書レビュー", "k", "プロジェクト業務", 60], ["フォント調整", "k", "基礎研究（DRE）", 45],
    ["UI談義", "k", "非開発業務（NRE）", 30], ["ガイドライン作成", "w", "非開発業務（NRE）", 40]
  ];
  const MEETS = [["朝会", "m", "プロジェクト業務", 15, 1], ["UI定例", "m", "プロジェクト業務", 60, 0.4], ["1on1", "m", "非開発業務（NRE）", 30, 0.2], ["企画すり合わせ", "m", "プロジェクト業務", 60, 0.3], ["部会", "m", "非開発業務（NRE）", 60, 0.1]];
  function dayData(i) {
    const items = [];
    let worked = 0;
    MEETS.forEach((m) => { if (rnd() < m[4]) { items.push([m[0], m[1], m[2], m[3]]); worked += m[3]; } });
    const target = 450 + Math.round(rnd() * 90);
    const talks = [["画面遷移の相談", "プロジェクト業務"], ["アセット書き出しの相談", "プロジェクト業務"], ["新人のレビュー", "非開発業務（NRE）"]];
    talks.forEach((c) => { if (rnd() < 0.45) { const m = 10 + Math.round(rnd() * 35); items.push([c[0], "s", c[1], m]); worked += m; } });
    const pool = TASKS.filter((t, k) => k === 0 || rnd() < 0.6);
    let left = target - worked;
    pool.forEach((t, k) => {
      const m = k === 0 ? 0 : Math.min(left, Math.round(t[3] * (0.6 + rnd())));
      if (m > 0) { items.push([t[0], t[1], t[2], m]); left -= m; worked += m; }
    });
    if (left > 0) { items.push([pool[0][0], pool[0][1], pool[0][2], left]); worked += left; }
    const gap = Math.round(rnd() * (i > 60 ? 50 : 25)), away = Math.round(rnd() * 20);
    const t = { w: 0, k: 0, s: 0, m: 0, a: away, g: gap };
    items.forEach((it) => { t[it[1]] += it[3]; });
    return { s: "09:30", e: "18:30", t, i: items };
  }
  const months = {};
  const now = new Date();
  for (let i = 190; i >= 1; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    const date = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    (months[date.slice(0, 7)] = months[date.slice(0, 7)] || {})[date] = dayData(i);
  }
  // 月ごとのまとめ（分割あり）と目次を、Content Properties と同じ形で持つ
  const props = new Map();
  const put = (prefix, obj, at) => {
    const str = JSON.stringify(obj);
    const parts = [];
    for (let i = 0; i < str.length; i += 8000) parts.push(str.slice(i, i + 8000));
    parts.forEach((d, i) => props.set(prefix + "." + i, { key: prefix + "." + i, value: { i, n: parts.length, at, d } }));
  };
  const idx = { v: 1, users: { kouji: { name: "こうじ", months: {} } } };
  Object.keys(months).forEach((m, k) => {
    put("nippo.timer.kouji." + m, { v: 1, user: "こうじ", days: months[m] }, 1000 + k);
    idx.users.kouji.months[m] = 1000 + k;
  });
  put("nippo.timer.index", idx, 1);
  window.NippoTimerReportSource = { prop: (key) => props.get(key) || null, user: () => Promise.resolve("kouji") };
})();
