/* プレビュー用の TimerEnv：ブラウザ内だけで動くデモ。Outlookの代わりに架空の会議を返す */
(function () {
  "use strict";
  const T = window.NippoTimer;
  const KEY = "nippo-timer-demo-v2";   // デモの時計を変えたので、前のデモのデータは使わない
  let mem = null;
  let offset = 0;   // デモ用：時刻を進めた分（ミリ秒）
  // デモの時計：夜中や早朝に開くと勤務時間の外になって試せないので、8時前・20時以降は今日の15:00から始める
  const base = (() => { const d = new Date(); const h = d.getHours(); if (h >= 8 && h < 20) return 0; d.setHours(15, 0, 0, 0); return d.getTime() - Date.now(); })();
  const clock = () => Date.now() + base;
  const listeners = [];
  const read = () => { try { const v = localStorage.getItem(KEY); return v ? JSON.parse(v) : mem; } catch (e) { return mem; } };
  const write = (s) => { mem = JSON.parse(JSON.stringify(s)); try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} };
  const nowMin = () => Math.floor(T.minOfDay(clock()));
  const clampDay = (m) => Math.max(5, Math.min(24 * 60 - 5, m));

  function seed() {
    const s = T.defaults();
    const date = T.dateStr(clock());
    const n = nowMin();
    const st = clampDay(Math.round((n - 280) / 5) * 5);
    const d = T.day(s, date);
    Object.assign(d, { start: T.fromMin(st), end: T.fromMin(clampDay(st + 540)), confirmed: true, lunch: { start: T.fromMin(st + 150), end: T.fromMin(st + 210) } });
    const a = T.addTask(s, "UIアイコン差し替え", "プロジェクト業務");
    const b = T.addTask(s, "仕様書レビュー", "プロジェクト業務", "think");
    T.addTask(s, "フォント調整", "基礎研究（DRE）", "think");
    const c = T.addTask(s, "画面遷移の相談", "プロジェクト業務", "talk");
    T.addTask(s, "UI談義", "非開発業務（NRE）", "think");
    const at = (m) => T.atMin(date, m);
    d.log.push(
      { id: T.uid(), kind: "work", taskId: a.id, name: a.name, project: a.project, a: at(st + 5), b: at(st + 30) },
      { id: T.uid(), kind: "work", taskId: b.id, name: b.name, project: b.project, a: at(st + 45), b: at(st + 118) },
      { id: T.uid(), kind: "talk", taskId: c.id, name: c.name, project: c.project, a: at(st + 118), b: at(st + 140) },
      { id: T.uid(), kind: "work", taskId: a.id, name: a.name, project: a.project, a: at(st + 232), b: null }
    );
    a.last = clock();
    // 前日の記録（日付を戻して見られる）
    const y = T.addDays(date, -1), yd = T.day(s, y), aty = (m) => T.atMin(y, m);
    yd.log.push(
      { id: T.uid(), kind: "work", taskId: a.id, name: a.name, project: a.project, a: aty(570), b: aty(690) },
      { id: T.uid(), kind: "think", taskId: null, name: "フォント調整", project: "基礎研究（DRE）", a: aty(780), b: aty(900) },
      { id: T.uid(), kind: "talk", taskId: c.id, name: c.name, project: c.project, a: aty(900), b: aty(940) },
      { id: T.uid(), kind: "work", taskId: null, name: "ガイドライン作成", project: "非開発業務（NRE）", a: aty(960), b: aty(1080) }
    );
    T.mergeMeetings(s, y, [{ title: "朝会", start: "09:30", end: "09:45" }, { title: "部会", start: "11:30", end: "12:00" }]);
    T.mergeMeetings(s, date, events(st).filter((e) => e.category !== "制作"));
    return s;
  }
  // updated=true のときは「Outlook側で予定が変わった」想定（会議が1つ増え、1on1が延びる）
  function events(st, updated) {
    const n = st + 280;
    const list = [
      { title: "朝会", start: T.fromMin(st + 30), end: T.fromMin(st + 45), category: "会議", project: "" },
      { title: "UI定例", start: T.fromMin(clampDay(n + 48)), end: T.fromMin(clampDay(n + 108)), category: "会議", project: "プロジェクト業務", location: "3F 会議室B", joinUrl: "https://zoom.us/j/1234567890" },
      { title: "ガイドライン作成", start: T.fromMin(clampDay(n + 120)), end: T.fromMin(clampDay(n + 150)), category: "制作", project: "非開発業務" },
      { title: "1on1", start: T.fromMin(clampDay(n + 170)), end: T.fromMin(clampDay(n + (updated ? 215 : 200))), category: "会議", project: "" }
    ];
    if (updated) list.push({ title: "急ぎの確認", start: T.fromMin(clampDay(n + 20)), end: T.fromMin(clampDay(n + 35)), category: "会議", project: "" });
    return list;
  }

  async function demoEvents(date) {
    await new Promise((r) => setTimeout(r, 600));
    return window.TimerEnv._unused(date);
  }
  window.TimerEnv = {
    demo: true,
    now: () => clock() + offset,
    load: async () => { let s = read(); if (!s || !s.days || !s.days[T.dateStr(clock())]) { s = seed(); write(s); } return T.normalize(s); },
    save: async (s) => { write(s); },
    onChange: (fn) => listeners.push(fn),
    fetchEvents: async (date) => { const evs = await demoEvents(date); evs.source = "own"; return evs; },
    _unused: async (date) => {
      if (false) await 0;
      const d = (read() || {}).days || {};
      const td = T.dateStr(clock());
      if (date === T.addDays(td, 2)) return [{ title: "午前休", allDay: true, category: "" }, { title: "UI定例 #14", start: "15:00", end: "16:00", category: "会議" }];
      if (date === T.addDays(td, 3)) return [{ title: "有給休暇", allDay: true, category: "" }];
      if (date !== td) return [   // 今日以外は昼間の決まった会議
        { title: "お昼", start: "12:30", end: "13:30", category: "", isBreak: true },
        { title: "朝会", start: "09:45", end: "10:00", category: "会議" },
        { title: "UI定例 #13", start: "13:30", end: "14:30", category: "会議" },
        { title: "1on1", start: "16:00", end: "16:30", category: "会議" }
      ];
      const st = d[date] ? T.toMin(d[date].start) : nowMin() - 280;
      return events(st, true);
    },
    copy: async (text) => {
      try { await navigator.clipboard.writeText(text); } catch (e) {}
      const box = document.getElementById("demoCopy");
      if (box) { box.textContent = text; box.hidden = false; }
    },
    openApp: () => {},
    target: async (s) => (s.settings.cfBase && s.settings.reportPageId ? { base: s.settings.cfBase, pageId: s.settings.reportPageId } : null),
    pushNow: async () => { throw new Error("プレビューでは送れません"); },
    openUrl: () => {},
    testConfluence: async () => { throw new Error("プレビューでは接続を確認できません"); },
    // デモ用：2分後に始まる30分の会議を入れる（会議の自動開始と停止を試す）
    demoAddMeeting: async () => {
      const s = T.normalize(read());
      const now = clock() + offset, date = T.dateStr(now), m = Math.floor(T.minOfDay(now));
      const st = Math.min(24 * 60 - 35, Math.ceil((m + 2) / 5) * 5);
      const d = T.day(s, date);
      d.meetings.push({ id: T.uid(), title: "テスト会議", location: "オンライン", joinUrl: "https://zoom.us/j/9876543210", start: T.fromMin(st), end: T.fromMin(st + 30), origStart: T.fromMin(st), origEnd: T.fromMin(st + 30), isBreak: false, project: T.defaultType(s), category: "会議", skip: false });
      if (T.toMin(d.end) < st + 40) d.end = T.fromMin(Math.min(24 * 60 - 5, st + 40));
      write(s);
      listeners.forEach((fn) => fn(T.normalize(read())));
      return T.fromMin(st);
    },
    // デモ用：時刻を進める
    demoAdvance: (min) => { offset += min * 60000; listeners.forEach((fn) => fn(T.normalize(read()))); },
    reset: () => { try { localStorage.removeItem(KEY); } catch (e) {} mem = null; location.reload(); }
  };
})();
