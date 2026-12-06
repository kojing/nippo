/* 振り返りページのプレビュー用：架空の3か月分のまとめを Content Properties の形で返す */
(function () {
  "use strict";
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const pad = (n) => String(n).padStart(2, "0");
  const TASKS = [
    ["UIアイコン差し替え", "w", "専任プロジェクト", 90], ["仕様書レビュー", "w", "専任プロジェクト", 70],
    ["画面レイアウト調整", "w", "専任プロジェクト", 80], ["フォント調整", "w", "基礎研究業務", 45],
    ["ガイドライン作成", "w", "非開発業務", 40], ["採用ポートフォリオ確認", "w", "非開発業務", 25]
  ];
  const MEETS = [["朝会", "m", "", 15, 1], ["UI定例", "m", "専任プロジェクト", 60, 0.4], ["1on1", "m", "", 30, 0.2], ["企画すり合わせ", "m", "専任プロジェクト", 60, 0.3], ["部会", "m", "非開発業務", 60, 0.1]];
  function dayData(i) {
    const items = [];
    let worked = 0;
    MEETS.forEach((m) => { if (rnd() < m[4]) { items.push([m[0], m[1], m[2], m[3]]); worked += m[3]; } });
    const target = 450 + Math.round(rnd() * 90);
    const misc = 15 + Math.round(rnd() * 40);
    items.push(["雑務", "x", "", misc]); worked += misc;
    const pool = TASKS.filter(() => rnd() < 0.6);
    let left = target - worked;
    pool.forEach((t, k) => {
      const m = k === pool.length - 1 ? Math.max(15, left) : Math.min(left, Math.round(t[3] * (0.6 + rnd())));
      if (m > 0) { items.push([t[0], t[1], t[2], m]); left -= m; worked += m; }
    });
    const gap = Math.round(rnd() * (i > 60 ? 50 : 25)), away = Math.round(rnd() * 20);
    const t = { w: 0, m: 0, x: 0, a: away, g: gap };
    items.forEach((it) => { t[it[1]] += it[3]; });
    return { s: "09:30", e: "18:30", t, i: items };
  }
  const months = {};
  const now = new Date();
  for (let i = 100; i >= 1; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    const date = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    (months[date.slice(0, 7)] = months[date.slice(0, 7)] || {})[date] = dayData(i);
  }
  const props = [];
  Object.keys(months).forEach((m) => {
    const s = JSON.stringify({ v: 1, user: "こうじ", days: months[m] });
    const parts = [];
    for (let i = 0; i < s.length; i += 8000) parts.push(s.slice(i, i + 8000));
    parts.forEach((d, i) => props.push({ key: "nippo.timer.kouji." + m + "." + i, value: { i, n: parts.length, at: 1, d } }));
  });
  window.NippoTimerReportSource = { props: () => Promise.resolve(props), user: () => Promise.resolve("kouji") };
})();
