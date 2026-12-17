/* Outlook日報アシスタント 共通ロジック（DOMに依存しない処理のみ）
 * 日報まとめ / オプション / ポップアップ / プレビューで共有する。
 */
(function (global) {
  "use strict";

  const DEFAULT_SETTINGS = {
    // ---- 日報システム ----
    nippoListUrl: "",            // 未提出の一覧が見えるページ
    nippoRowSelector: "",        // 一覧の1日分の行
    nippoRowFilter: "未提出",     // 行にこの文字があれば対象（| で複数）
    nippoFormUrl: "",            // 入力ページのURL。{yyyy}{mm}{dd}{date}{yyyymmdd}。空なら行のリンク
    nippoStartSelector: "",
    nippoEndSelector: "",
    nippoBreakSelector: "",
    nippoProjRowSelector: "",
    nippoProjCodeSelector: "",   // 行の中
    nippoProjHoursSelector: "",  // 行の中
    nippoAddRowSelector: "",
    nippoContentSelector: "",
    nippoSaveSelector: "",
    nippoTimeFormat: "HH:mm",    // 開始・終了の書き方
    nippoHoursFormat: "decimal", // decimal=1.5 / hmm=1:30 / minutes=90
    nippoBreakFormat: "minutes",
    nippoProjValue: "code",      // コード欄に入れる値: code / name

    // ---- 勤務時間 ----
    workStartDefault: "09:30",
    workEndDefault: "18:30",
    workTimeMode: "wider",       // wider=既定と予定の広い方 / events=予定のみ / default=既定のみ
    breakKeywords: "昼休み\nランチ\n休憩",
    defaultBreakMin: 60,         // 休憩の予定がなく6時間を超える日に引く
    gapMode: "largest",          // 予定のない時間: largest=最も長いプロジェクト / project=指定 / none=入れない
    gapProject: "",
    roundUnit: 15,               // 分

    // ---- Outlookの読み取り ----
    fetchUnit: "week",
    extractMode: "aria",
    customSelector: "",
    readFrom: "aria",
    excludeCanceled: true,
    excludeAllDay: false,
    excludeKeywords: "移動",

    // ---- 振り分け ----
    projects: [
      { name: "バトルUI改修", code: "PJ-101", keywords: "バトル\n戦闘" },
      { name: "ショップ刷新", code: "PJ-102", keywords: "ショップ\nストア\nガチャ" },
      { name: "アイコン制作", code: "PJ-103", keywords: "アイコン" },
      { name: "共通・管理", code: "PJ-000", keywords: "朝会\n1on1\n精算\n勤怠\n週報\n面接" }
    ],
    defaultProject: "未分類",
    categories: [
      { name: "レビュー", keywords: "レビュー\nreview\nFB\nチェック\n確認会" },
      { name: "会議", keywords: "MTG\n会議\n定例\n朝会\n1on1\nミーティング\n打ち合わせ\nすり合わせ\nsync" },
      { name: "制作", keywords: "制作\n作業\n書き出し\n調整\n/モック|ワイヤー|デザイン|改修/" },
      { name: "採用・面談", keywords: "面接\n面談\n採用" },
      { name: "管理・事務", keywords: "精算\n申請\n勤怠\n事務\n週報" }
    ],
    defaultCategory: "その他",
    matchFields: "title",

    // ---- 学習 ----
    learnEnabled: true,
    learnThreshold: 0.6,
    learnMaxEntries: 500,

    // ---- 作業内容欄の文章 ----
    lineTemplate: "・{start}-{end} {title}（{category}）",
    allDayLineTemplate: "・終日 {title}（{category}）",
    projectHeaderTemplate: "【{projectCode:% }{project}】{hours}h",
    contentTemplate: "{eventsByProject}",

    // ---- Confluence ----
    confluenceBaseUrl: "",
    confluencePageId: "",
    confluenceShardBytes: 30000
  };

  // チームで共有する項目（Confluenceの共有設定）
  const SHARED_KEYS = Object.keys(DEFAULT_SETTINGS).filter((k) =>
    !["confluenceBaseUrl", "confluencePageId", "learnEnabled", "learnMaxEntries"].includes(k));

  // ---------- Outlookの予定表から読む（ページ内に注入。自己完結させること） ----------
  function scrapeOutlookPage(opts) {
    opts = opts || {};
    const info = { url: location.href, isCalendar: /\/calendar/.test(location.pathname), labels: [] };
    const timeRe = /(午前|午後)?\s*(\d{1,2}):(\d{2})\s*(AM|PM|am|pm)?/g;
    const seen = new Set();
    let nodes;
    if (opts.extractMode === "selector" && opts.customSelector) {
      try { nodes = document.querySelectorAll(opts.customSelector); }
      catch (e) { info.error = "セレクタが不正です: " + e.message; return info; }
    } else {
      nodes = document.querySelectorAll("[aria-label]");
    }
    nodes.forEach(function (el) {
      const raw = opts.extractMode === "selector" && opts.readFrom === "text" ? el.innerText : el.getAttribute("aria-label");
      const label = (raw || "").replace(/\s+/g, " ").trim();
      if (label.length < 6 || seen.has(label)) return;
      const allDay = /終日|all day/i.test(label);
      const times = label.match(timeRe) || [];
      if (!allDay && times.length < 2) return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      seen.add(label);
      info.labels.push(label);
    });
    return info;
  }

  // ---------- 自分の予定表だけを読む（ページ内に注入。自己完結させること） ----------
  // Outlook on the web がブラウザに持っているサインイン情報から、Outlook / Graph 用のものだけを探して返す。
  // 他人の予定表を重ねて表示していても、me/calendarView は自分の予定表だけを返す。
  function readOwaTokens() {
    const out = [];
    const now = Date.now() / 1000;
    [window.localStorage, window.sessionStorage].forEach(function (st) {
      if (!st) return;
      for (let i = 0; i < st.length; i++) {
        const k = st.key(i);
        if (!/accesstoken/i.test(k)) continue;
        try {
          const v = JSON.parse(st.getItem(k));
          if (!v || !v.secret) continue;
          const target = String(v.target || "").toLowerCase();
          const api = /graph\.microsoft\.com/.test(target) ? "graph" : /outlook\.office(365)?\.com|outlook\.cloud\.microsoft/.test(target) ? "outlook" : "";
          if (!api) continue;
          const exp = +v.expiresOn || +v.extendedExpiresOn || 0;
          if (exp && exp < now + 60) continue;
          out.push({ api, secret: v.secret, calendars: /calendars/.test(target) || /\.default/.test(target) });
        } catch (e) { /* 読めないものは飛ばす */ }
      }
    });
    return out;
  }
  // calendarView の結果（UTC）を、その日のローカル時刻の予定にする
  function itemsFromCalendarView(values, api, date) {
    const [y, m, d] = date.split("-").map(Number);
    const dayStart = new Date(y, m - 1, d).getTime(), dayEnd = dayStart + 24 * 3600000;
    const g = (o, a, b) => (o ? (o[a] !== undefined ? o[a] : o[b]) : undefined);
    const toMs = (t) => { const s = String(g(t, "dateTime", "DateTime") || "").replace(/\.\d+$/, ""); return s ? Date.parse(/Z$|[+-]\d\d:\d\d$/.test(s) ? s : s + "Z") : NaN; };
    const hm = (ms) => { const x = new Date(ms); return pad2(x.getHours()) + ":" + pad2(x.getMinutes()); };
    const out = [];
    (values || []).forEach(function (v) {
      const title = String(g(v, "subject", "Subject") || "").trim() || "（件名なし）";
      const allDay = !!g(v, "isAllDay", "IsAllDay");
      const resp = g(g(v, "responseStatus", "ResponseStatus"), "response", "Response");
      if (/declined/i.test(String(resp || ""))) return;               // 辞退した予定は入れない
      const a = toMs(g(v, "start", "Start")), b = toMs(g(v, "end", "End"));
      if (!allDay && (!(a < dayEnd) || !(b > dayStart))) return;
      // 終日の予定は時刻ではなく日付で見る（終日は時差なしの 0:00〜翌0:00 で返るため、UTCとして読むと次の日にもかかってしまう）
      if (allDay) {
        const ds = (t) => String(g(t, "dateTime", "DateTime") || "").slice(0, 10);
        const sd = ds(g(v, "start", "Start")), ed = ds(g(v, "end", "End"));
        if (sd && ed && !(sd <= date && date < ed)) return;
      }
      const s = Math.max(a, dayStart), e = Math.min(b, dayEnd);
      const org = g(g(g(v, "organizer", "Organizer"), "emailAddress", "EmailAddress"), "name", "Name") || "";
      const loc = g(g(v, "location", "Location"), "displayName", "DisplayName") || "";
      // オンライン会議（Zoom・Teams）の入口：会議の情報・場所・本文の先頭から探す
      const om = g(v, "onlineMeeting", "OnlineMeeting");
      const joinUrl = findJoinUrl([g(om, "joinUrl", "JoinUrl"), g(v, "onlineMeetingUrl", "OnlineMeetingUrl"), loc, g(v, "bodyPreview", "BodyPreview")]);
      // 予定ごとのID（繰り返しの予定は回ごとに違う）。件名や時刻が変わっても同じ予定とわかるように使う
      const oid = String(g(v, "iCalUId", "ICalUId") || g(v, "id", "Id") || "");
      out.push({
        oid, date, title, allDay, start: allDay ? "" : hm(s), end: allDay ? "" : (e >= dayEnd ? "24:00" : hm(e)),
        minutes: allDay ? 0 : Math.round((e - s) / 60000), location: loc, organizer: org, joinUrl,
        canceled: !!g(v, "isCancelled", "IsCancelled"), showAs: String(g(v, "showAs", "ShowAs") || ""), raw: title
      });
    });
    return out;
  }
  // Zoom を優先して、オンライン会議のURLを探す（Teams・Google Meet・Webex も拾う）
  function findJoinUrl(texts) {
    const all = (texts || []).filter(Boolean).join(" \n ");
    const pick = (re) => { const m = all.match(re); return m ? m[0].replace(/[).,、。」』>]+$/, "") : ""; };
    return pick(/https:\/\/[\w.-]*zoom\.us\/[^\s"'<>()]+/i)
      || pick(/https:\/\/teams\.microsoft\.com\/l\/meetup-join\/[^\s"'<>]+/i)
      || pick(/https:\/\/meet\.google\.com\/[^\s"'<>()]+/i)
      || pick(/https:\/\/[\w.-]*webex\.com\/[^\s"'<>()]+/i) || "";
  }
  function calendarViewUrl(api, date) {
    const [y, m, d] = date.split("-").map(Number);
    const from = new Date(y, m - 1, d).toISOString(), to = new Date(y, m - 1, d + 1).toISOString();
    return api === "graph"
      ? "https://graph.microsoft.com/v1.0/me/calendarView?startDateTime=" + from + "&endDateTime=" + to + "&$top=200&$select=subject,start,end,isAllDay,isCancelled,showAs,organizer,location,responseStatus,onlineMeeting,onlineMeetingUrl,bodyPreview,iCalUId"
      : "https://outlook.office.com/api/v2.0/me/calendarview?startDateTime=" + from + "&endDateTime=" + to + "&$top=200&$select=Subject,Start,End,IsAllDay,IsCancelled,ShowAs,Organizer,Location,ResponseStatus,OnlineMeetingUrl,BodyPreview,iCalUId";
  }

  // ---------- 日付 ----------
  const WD_JA = ["日", "月", "火", "水", "木", "金", "土"];
  const pad2 = (n) => String(n).padStart(2, "0");
  function ymd(y, m, d) { return y + "-" + pad2(m) + "-" + pad2(d); }
  function toUTC(s) { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); }
  function fromUTC(dt) { return ymd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()); }
  function addDays(s, n) { const d = toUTC(s); d.setUTCDate(d.getUTCDate() + n); return fromUTC(d); }
  function weekday(s) { return toUTC(s).getUTCDay(); }
  function todayStr(now) { const d = now || new Date(); return ymd(d.getFullYear(), d.getMonth() + 1, d.getDate()); }
  function dateLabel(s) { const [, m, d] = s.split("-").map(Number); return m + "/" + d + "（" + WD_JA[weekday(s)] + "）"; }
  function dateLong(s) { const [y, m, d] = s.split("-").map(Number); return y + "年" + m + "月" + d + "日（" + WD_JA[weekday(s)] + "）"; }

  const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
  function parseDateInLabel(label) {
    let m = label.match(/(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日/);
    if (m) return ymd(+m[1], +m[2], +m[3]);
    m = label.match(/(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(\d{4})/i);
    if (m) return ymd(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
    m = label.match(/(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
    if (m) return ymd(+m[1], +m[2], +m[3]);
    return "";
  }
  function safeWeekWindow(d) {
    const w = weekday(d);
    const endSun = addDays(d, 6 - w);
    const endMon = addDays(d, w === 0 ? 0 : 7 - w);
    return { start: d, end: endSun < endMon ? endSun : endMon };
  }
  function groupLabelsByDate(labels) {
    const out = {}, unknown = [];
    for (const l of labels) {
      const d = parseDateInLabel(l);
      if (!d) { unknown.push(l); continue; }
      (out[d] = out[d] || []).push(l);
    }
    return { byDate: out, unknown };
  }
  function fillUrlTemplate(tpl, date) {
    const [y, m, d] = date.split("-");
    return String(tpl || "")
      .replace(/\{yyyymmdd\}/g, y + m + d).replace(/\{yyyy\}/g, y).replace(/\{mm\}/g, m).replace(/\{dd\}/g, d)
      .replace(/\{m\}/g, String(+m)).replace(/\{d\}/g, String(+d)).replace(/\{date\}/g, date);
  }

  // ---------- 時刻 ----------
  function toMin(hhmm) {
    const m = String(hhmm || "").match(/^(\d{1,2}):(\d{2})/);
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  }
  function fromMin(min) { return pad2(Math.floor(min / 60)) + ":" + pad2(min % 60); }
  function formatClock(min, fmt) {
    const h = Math.floor(min / 60), mm = min % 60;
    return String(fmt || "HH:mm").replace(/HH|H|mm/g, (t) => (t === "HH" ? pad2(h) : t === "H" ? String(h) : pad2(mm)));
  }
  function formatDuration(min, kind) {
    if (kind === "minutes") return String(min);
    if (kind === "hmm") return Math.floor(min / 60) + ":" + pad2(min % 60);
    return String(+(min / 60).toFixed(2));
  }
  function hoursStr(min) { return String(+(min / 60).toFixed(2)); }

  // ---------- 予定の解析 ----------
  const TIME_RE = /(午前|午後)?\s*(\d{1,2}):(\d{2})\s*(AM|PM|am|pm)?/g;
  function to24(m) {
    let h = parseInt(m[2], 10);
    const ap = (m[1] || m[4] || "").toLowerCase();
    if ((ap === "午後" || ap === "pm") && h < 12) h += 12;
    if ((ap === "午前" || ap === "am") && h === 12) h = 0;
    return pad2(h) + ":" + m[3];
  }
  function minutesBetween(start, end) {
    const s = toMin(start), e = toMin(end);
    if (s == null || e == null) return 0;
    let d = e - s;
    if (d < 0) d += 24 * 60;
    return d;
  }
  function parseLabel(label) {
    const parts = label.split(/\s*[,、]\s*/).filter(Boolean);
    const title = (parts[0] || "").replace(/^(キャンセル済み|Canceled|Cancelled)[:：]?\s*/i, "").trim();
    if (!title || /^[\d:\s午前後AMPamp〜~\-から]+$/.test(title)) return null;
    const times = [...label.matchAll(TIME_RE)];
    const allDay = /終日|all day/i.test(label);
    const locPart = parts.find((p) => /^(場所|Location)[:：]?/i.test(p));
    const orgPart = parts.find((p) => /^(主催者|Organi[sz]er)[:：]?/i.test(p));
    const start = !allDay && times[0] ? to24(times[0]) : "";
    const end = !allDay && times[1] ? to24(times[1]) : "";
    return {
      date: parseDateInLabel(label), title, allDay, start, end,
      minutes: allDay ? 0 : minutesBetween(start, end),
      location: locPart ? locPart.replace(/^(場所|Location)[:：]?\s*/i, "") : "",
      joinUrl: findJoinUrl([label]),
      organizer: orgPart ? orgPart.replace(/^(主催者|Organi[sz]er)[:：]?\s*/i, "") : "",
      canceled: /キャンセル|canceled|cancelled/i.test(label),
      raw: label
    };
  }

  // ---------- ルール ----------
  function toMatchers(text) {
    return String(text || "").split(/\n/).map((s) => s.trim()).filter(Boolean).map((k) => {
      const m = k.match(/^\/(.+)\/([a-z]*)$/);
      if (m) {
        try { const re = new RegExp(m[1], m[2] || "i"); return (s) => re.test(s); }
        catch (e) { return () => false; }
      }
      const low = k.toLowerCase();
      return (s) => s.toLowerCase().includes(low);
    });
  }
  function matchRule(list, ev, settings) {
    const target = settings.matchFields === "title+location" ? ev.title + " " + ev.location : ev.title;
    for (const r of list || []) if (r.name && toMatchers(r.keywords).some((fn) => fn(target))) return r.name;
    return "";
  }
  function projectCode(name, settings) {
    const p = (settings.projects || []).find((x) => x.name === name);
    return p ? (p.code || "") : "";
  }

  // ---------- 学習 ----------
  function normTitle(s) {
    let t = String(s || "");
    try { t = t.normalize("NFKC"); } catch (e) {}
    return t.toLowerCase()
      .replace(/^(キャンセル済み|canceled|cancelled)[:：]?\s*/, "")
      .replace(/\d{1,4}[\/\-.月]\d{1,2}日?/g, "")
      .replace(/(第)?#?\d+(回)?/g, "#")
      .replace(/[「」『』【】\[\]()（）<>＜＞:：、。,.・\-_/|]+/g, " ")
      .replace(/\s+/g, " ").trim();
  }
  function bigrams(s) {
    const t = s.replace(/\s/g, "");
    const set = new Set();
    if (t.length < 2) { if (t) set.add(t); return set; }
    for (let i = 0; i < t.length - 1; i++) set.add(t.slice(i, i + 2));
    return set;
  }
  function similarity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const A = bigrams(a), B = bigrams(b);
    let inter = 0;
    A.forEach((x) => { if (B.has(x)) inter++; });
    return (2 * inter) / (A.size + B.size || 1);
  }
  function findLearned(ev, learned, settings) {
    if (!settings.learnEnabled || !learned) return null;
    const key = normTitle(ev.title);
    if (learned[key]) return { entry: learned[key], score: 1, source: "same" };
    let best = null;
    for (const k in learned) {
      const e = learned[k];
      let s = similarity(key, k);
      if (ev.organizer && e.organizer && ev.organizer === e.organizer) s = Math.min(1, s + 0.1);
      if (!best || s > best.score || (s === best.score && (e.count || 0) > (best.entry.count || 0))) best = { entry: e, score: s };
    }
    if (best && best.score >= (+settings.learnThreshold || 0.6)) return Object.assign(best, { source: "similar" });
    return null;
  }
  // 区分・プロジェクトそれぞれ：同じタイトルの学習 > キーワード > 似たタイトルの学習 > 既定
  function predict(ev, settings, learned) {
    const hit = findLearned(ev, learned, settings);
    const validCat = (n) => n && (n === settings.defaultCategory || (settings.categories || []).some((c) => c.name === n));
    const validProj = (n) => n && (n === settings.defaultProject || (settings.projects || []).some((p) => p.name === n));
    function pick(lv, valid, rule, def) {
      if (hit && hit.source === "same" && valid(lv)) return [lv, "same"];
      if (rule) return [rule, "rule"];
      if (hit && valid(lv)) return [lv, "similar"];
      return [def, "none"];
    }
    const [category, catSource] = pick(hit && hit.entry.category, validCat, matchRule(settings.categories, ev, settings), settings.defaultCategory);
    const [project, projSource] = pick(hit && hit.entry.project, validProj, matchRule(settings.projects, ev, settings), settings.defaultProject);
    const usedLearned = ["same", "similar"].includes(catSource) || ["same", "similar"].includes(projSource);
    return { category, project, catSource, projSource, score: usedLearned ? hit.score : 0, ref: usedLearned ? hit.entry.title : "" };
  }
  function learn(learned, events, date, settings) {
    const out = Object.assign({}, learned || {});
    for (const ev of events) {
      if (ev.canceled || ev.isBreak) continue;
      const key = normTitle(ev.title);
      if (!key) continue;
      const prev = out[key];
      const same = prev && prev.category === ev.category && prev.project === ev.project;
      out[key] = {
        title: ev.title, category: ev.category, project: ev.project,
        organizer: ev.organizer || (prev && prev.organizer) || "",
        count: (same ? prev.count : 0) + 1, updated: date
      };
    }
    return pruneLearned(out, settings);
  }
  function pruneLearned(learned, settings) {
    const max = +(settings && settings.learnMaxEntries) || 500;
    const keys = Object.keys(learned);
    if (keys.length <= max) return learned;
    keys.sort((a, b) => (learned[b].updated || "").localeCompare(learned[a].updated || "") || (learned[b].count - learned[a].count));
    const out = {};
    keys.slice(0, max).forEach((k) => { out[k] = learned[k]; });
    return out;
  }
  function mergeLearned(a, b, settings) {
    const out = Object.assign({}, a || {});
    for (const k in b || {}) {
      const x = out[k], y = b[k];
      if (!x || (y.updated || "") > (x.updated || "") || ((y.updated || "") === (x.updated || "") && (y.count || 0) > (x.count || 0))) out[k] = y;
    }
    return pruneLearned(out, settings);
  }

  // ---------- ラベル → 予定 ----------
  const needsReview = (ev) => !ev.isBreak && !ev.allDay && ["similar", "none"].some((s) => s === ev.catSource || s === ev.projSource);

  function buildEvents(labels, settings, learned, onlyDate) {
    return finishEvents(labels.map(parseLabel), settings, learned, onlyDate);
  }
  // 自分の予定表（calendarView）から読んだ予定を同じ形にする
  function buildEventsFromItems(items, settings, learned, onlyDate) {
    return finishEvents(items, settings, learned, onlyDate);
  }
  function finishEvents(parsed, settings, learned, onlyDate) {
    const exclude = toMatchers(settings.excludeKeywords);
    const isBreak = toMatchers(settings.breakKeywords);
    const map = new Map();
    for (const ev of parsed) {
      if (!ev) continue;
      if (onlyDate && ev.date && ev.date !== onlyDate) continue;
      if (onlyDate && !ev.date) ev.date = onlyDate;
      if (settings.excludeCanceled && ev.canceled) continue;
      if (settings.excludeAllDay && ev.allDay) continue;
      if (exclude.some((fn) => fn(ev.title))) continue;
      const key = ev.date + "|" + ev.start + "|" + ev.title;
      if (map.has(key)) continue;
      if (!ev.allDay && isBreak.some((fn) => fn(ev.title))) {
        Object.assign(ev, { isBreak: true, category: "休憩", project: "", catSource: "break", projSource: "break", score: 0, ref: "" });
      } else {
        Object.assign(ev, predict(ev, settings, learned));
      }
      ev.review = needsReview(ev);
      map.set(key, ev);
    }
    return [...map.values()].sort((a, b) => (a.allDay ? "" : a.start).localeCompare(b.allDay ? "" : b.start));
  }
  // 学習や設定が変わったとき、手で変えていない値だけ付け直す
  function repredict(ev, settings, learned) {
    if (ev.isBreak) return ev;
    const p = predict(ev, settings, learned);
    if (ev.catSource !== "manual") { ev.category = p.category; ev.catSource = p.catSource; }
    if (ev.projSource !== "manual") { ev.project = p.project; ev.projSource = p.projSource; }
    ev.score = p.score; ev.ref = p.ref;
    return ev;
  }

  // ---------- 勤務時間とプロジェクト別の作業時間 ----------
  function roundAlloc(entries, target, unit) {
    if (!unit || unit <= 1) return entries.map((e) => Object.assign({}, e));
    const out = entries.map((e) => {
      const f = Math.floor(e.minutes / unit) * unit;
      return Object.assign({}, e, { minutes: f, rem: e.minutes - f });
    });
    let left = Math.round((target - out.reduce((s, e) => s + e.minutes, 0)) / unit);
    const order = out.slice().sort((a, b) => b.rem - a.rem);
    for (let i = 0; left > 0 && order.length; i = (i + 1) % order.length, left--) order[i].minutes += unit;
    const back = out.slice().sort((a, b) => a.rem - b.rem);
    for (let i = 0; left < 0 && back.some((e) => e.minutes >= unit); i = (i + 1) % back.length) {
      if (back[i].minutes >= unit) { back[i].minutes -= unit; left++; }
    }
    out.forEach((e) => delete e.rem);
    return out;
  }

  function computeDay(events, settings, overrides) {
    const ov = overrides || {};
    const s = settings;
    const timed = events.filter((e) => !e.allDay && e.start && e.end && !e.canceled).map((e) => {
      const a = toMin(e.start);
      let b = toMin(e.end);
      if (b <= a) b = 24 * 60;
      return { ev: e, a, b };
    });
    const work = timed.filter((t) => !t.ev.isBreak);
    const defS = toMin(s.workStartDefault) ?? 570, defE = toMin(s.workEndDefault) ?? 1110;
    const first = work.length ? Math.min(...work.map((t) => t.a)) : null;
    const last = work.length ? Math.max(...work.map((t) => t.b)) : null;
    let ws = defS, we = defE;
    if (s.workTimeMode === "events" && first != null) { ws = first; we = last; }
    else if (s.workTimeMode !== "default" && first != null) { ws = Math.min(defS, first); we = Math.max(defE, last); }
    const auto = { workStart: ws, workEnd: we };
    if (toMin(ov.workStart) != null) ws = toMin(ov.workStart);
    if (toMin(ov.workEnd) != null) we = toMin(ov.workEnd);
    if (we < ws) we = ws;

    // 1分ずつ、重なっている予定のうち短い方に割り当てる
    const alloc = new Map();
    let brk = 0, gap = 0;
    for (let m = ws; m < we; m++) {
      let best = null;
      for (const t of timed) if (t.a <= m && m < t.b && (!best || (t.b - t.a) < (best.b - best.a))) best = t;
      if (!best) gap++;
      else if (best.ev.isBreak) brk++;
      else alloc.set(best.ev.project, (alloc.get(best.ev.project) || 0) + 1);
    }
    const span = we - ws;
    let breakMin = brk > 0 ? brk : (span > 360 ? (+s.defaultBreakMin || 0) : 0);
    if (ov.breakMin != null && ov.breakMin !== "" && Number.isFinite(+ov.breakMin)) breakMin = Math.max(0, +ov.breakMin);
    const workedMin = Math.max(0, span - breakMin);
    // 休憩の予定がない日は、引く休憩を空き時間から減らす
    if (brk === 0 || ov.breakMin != null) {
      let take = Math.max(0, breakMin - brk);
      const fromGap = Math.min(gap, take); gap -= fromGap; take -= fromGap;
      if (take > 0) {
        const big = [...alloc.entries()].sort((a, b) => b[1] - a[1])[0];
        if (big) alloc.set(big[0], Math.max(0, big[1] - take));
      }
    }

    const warnings = [];
    let unassigned = 0;
    if (gap > 0) {
      let target = "";
      if (s.gapMode === "project" && s.gapProject) target = s.gapProject;
      else if (s.gapMode === "largest") {
        const big = [...alloc.entries()].sort((a, b) => b[1] - a[1])[0];
        target = big ? big[0] : (s.gapProject || s.defaultProject);
      }
      if (target) alloc.set(target, (alloc.get(target) || 0) + gap);
      else unassigned = gap;
    }

    const order = (s.projects || []).map((p) => p.name).concat(s.defaultProject);
    let rows = [...alloc.entries()].filter(([, v]) => v > 0)
      .map(([project, minutes]) => ({ project, minutes, code: projectCode(project, s) }))
      .sort((a, b) => (order.indexOf(a.project) + 1 || 999) - (order.indexOf(b.project) + 1 || 999));
    const unit = +s.roundUnit || 0;
    const sum = rows.reduce((x, r) => x + r.minutes, 0);
    const target = unassigned ? Math.round(sum / (unit || 1)) * (unit || 1) : Math.round(workedMin / (unit || 1)) * (unit || 1);
    rows = roundAlloc(rows, target, unit).filter((r) => r.minutes > 0);

    let manual = false;
    if (ov.projectMinutes && Object.keys(ov.projectMinutes).length) {
      manual = true;
      rows = Object.entries(ov.projectMinutes).filter(([, v]) => +v > 0)
        .map(([project, minutes]) => ({ project, minutes: +minutes, code: projectCode(project, s) }))
        .sort((a, b) => (order.indexOf(a.project) + 1 || 999) - (order.indexOf(b.project) + 1 || 999));
    }
    const total = rows.reduce((x, r) => x + r.minutes, 0);
    if (!work.length) warnings.push("この日はOutlookに予定がありません。時間はすべて「" + (rows[0] ? rows[0].project : s.defaultProject) + "」に入っています");
    rows.filter((r) => !r.code).forEach((r) => warnings.push("「" + r.project + "」にプロジェクトコードがありません"));
    if (unassigned) warnings.push("予定のない " + hoursStr(unassigned) + "h はどのプロジェクトにも入れていません");
    if (manual && total !== Math.round(workedMin / (unit || 1)) * (unit || 1)) warnings.push("作業時間の合計 " + hoursStr(total) + "h が実働 " + hoursStr(workedMin) + "h と合いません");

    return {
      workStart: ws, workEnd: we, breakMin, workedMin, rows, total, unassigned, manual, warnings,
      autoStart: auto.workStart, autoEnd: auto.workEnd, hadBreakEvent: brk > 0
    };
  }

  // ---------- 作業内容欄の文章 ----------
  function fillTemplate(tpl, vars) {
    return String(tpl || "").replace(/\{(\w+)(?::([^{}]*))?\}/g, (all, key, wrap) => {
      if (!(key in vars)) return all;
      const v = vars[key] == null ? "" : String(vars[key]);
      if (wrap === undefined) return v;
      return v ? wrap.replace("%", v) : "";
    });
  }
  function eventLine(ev, settings) {
    return fillTemplate(ev.allDay ? settings.allDayLineTemplate : settings.lineTemplate, {
      start: ev.start, end: ev.end, title: ev.title, location: ev.location, organizer: ev.organizer,
      category: ev.category, project: ev.project, projectCode: projectCode(ev.project, settings),
      hours: hoursStr(ev.minutes), minutes: ev.minutes, time: ev.allDay ? "終日" : ev.start + "-" + ev.end
    });
  }
  function renderContent(events, comp, date, settings) {
    const shown = events.filter((e) => !e.isBreak && !e.canceled);
    const timedShown = shown.filter((e) => !e.allDay);
    const names = comp.rows.map((r) => r.project);
    timedShown.forEach((e) => { if (!names.includes(e.project)) names.push(e.project); });
    const byProject = names.map((name) => {
      const row = comp.rows.find((r) => r.project === name);
      const head = fillTemplate(settings.projectHeaderTemplate, {
        project: name, projectCode: projectCode(name, settings), hours: hoursStr(row ? row.minutes : 0), minutes: row ? row.minutes : 0
      });
      return [head].concat(timedShown.filter((e) => e.project === name).map((e) => eventLine(e, settings))).join("\n");
    }).join("\n\n");
    const cats = {};
    shown.forEach((e) => { cats[e.category] = (cats[e.category] || 0) + e.minutes; });
    return fillTemplate(settings.contentTemplate, {
      date: date ? dateLong(date) : "",
      eventsByProject: byProject || "（予定なし）",
      events: shown.map((e) => eventLine(e, settings)).join("\n") || "（予定なし）",
      projects: comp.rows.map((r) => "・" + (r.code ? r.code + " " : "") + r.project + ": " + hoursStr(r.minutes) + "h").join("\n"),
      categories: Object.keys(cats).map((k) => "・" + k + ": " + hoursStr(cats[k]) + "h").join("\n"),
      workStart: fromMin(comp.workStart), workEnd: fromMin(comp.workEnd),
      workedHours: hoursStr(comp.workedMin), breakMin: comp.breakMin
    });
  }

  // 日報システムに入れる値
  function buildPayload(date, events, comp, settings) {
    const s = settings;
    return {
      date,
      startText: formatClock(comp.workStart, s.nippoTimeFormat),
      endText: formatClock(comp.workEnd, s.nippoTimeFormat),
      breakText: formatDuration(comp.breakMin, s.nippoBreakFormat),
      workedMin: comp.workedMin,
      projects: comp.rows.map((r) => ({
        project: r.project, code: r.code, minutes: r.minutes,
        valueText: s.nippoProjValue === "name" ? r.project : (r.code || r.project),
        hoursText: formatDuration(r.minutes, s.nippoHoursFormat)
      })),
      content: renderContent(events, comp, date, s)
    };
  }
  // 日報システム連携用の構造化データ
  function toJSON(date, events, comp, settings) {
    return {
      date,
      workStart: fromMin(comp.workStart), workEnd: fromMin(comp.workEnd),
      breakMinutes: comp.breakMin, workedMinutes: comp.workedMin,
      projects: comp.rows.map((r) => ({ code: r.code, name: r.project, minutes: r.minutes, hours: +hoursStr(r.minutes) })),
      events: events.filter((e) => !e.isBreak).map((e) => ({
        start: e.start, end: e.end, allDay: e.allDay, minutes: e.minutes, title: e.title,
        category: e.category, project: e.project, projectCode: projectCode(e.project, settings)
      }))
    };
  }

  // ---------- 日報システムの設定から注入用の設定を作る ----------
  function nippoConfig(s) {
    return {
      rowSelector: s.nippoRowSelector, filter: s.nippoRowFilter,
      startSelector: s.nippoStartSelector, endSelector: s.nippoEndSelector, breakSelector: s.nippoBreakSelector,
      projRowSelector: s.nippoProjRowSelector, projCodeSelector: s.nippoProjCodeSelector, projHoursSelector: s.nippoProjHoursSelector,
      addRowSelector: s.nippoAddRowSelector, contentSelector: s.nippoContentSelector, saveSelector: s.nippoSaveSelector
    };
  }
  function nippoReady(s) {
    const missing = [];
    if (!s.nippoListUrl) missing.push("一覧ページのURL");
    if (!s.nippoRowSelector) missing.push("未提出の行");
    if (!s.nippoStartSelector) missing.push("開始時刻");
    if (!s.nippoEndSelector) missing.push("終了時刻");
    if (!s.nippoProjRowSelector || !s.nippoProjCodeSelector || !s.nippoProjHoursSelector) missing.push("プロジェクトの行・コード・時間");
    if (!s.nippoSaveSelector) missing.push("一時保存ボタン");
    return missing;
  }

  // ---------- Outlook URL ----------
  const OUTLOOK_HOSTS = ["outlook.office.com", "outlook.office365.com", "outlook.cloud.microsoft", "outlook.live.com"];
  const LOGIN_HOSTS = ["login.microsoftonline.com", "login.microsoft.com", "login.live.com"];
  function calendarUrl(dateStr, view, host) {
    const [y, m, d] = String(dateStr).split("-").map(Number);
    return "https://" + (host || "outlook.office.com") + "/calendar/view/" + (view || "day") + "/" + y + "/" + m + "/" + d;
  }
  function classifyTabUrl(url) {
    try {
      const u = new URL(url);
      if (LOGIN_HOSTS.includes(u.hostname)) return "login";
      if (OUTLOOK_HOSTS.includes(u.hostname)) return /\/calendar/.test(u.pathname) ? "calendar" : "outlook";
    } catch (e) {}
    return "other";
  }

  function mergeSettings(saved) {
    const s = Object.assign({}, DEFAULT_SETTINGS, saved || {});
    ["categories", "projects"].forEach((k) => {
      s[k] = JSON.parse(JSON.stringify(Array.isArray(s[k]) ? s[k] : DEFAULT_SETTINGS[k]));
    });
    return s;
  }
  function pickShared(settings) {
    const o = {};
    SHARED_KEYS.forEach((k) => { o[k] = settings[k]; });
    return o;
  }

  const SAMPLE_LABELS = [
    "朝会, 9:30 から 9:45, 2026年10月28日 水曜日, 場所: Teams, 主催者 田中 美咲",
    "UIデザインレビュー（バトル画面）, 10:00 から 11:30, 2026年10月28日 水曜日, 場所: 会議室B",
    "昼休み, 12:00 から 13:00, 2026年10月28日 水曜日",
    "ショップ画面 モック作成, 13:00 から 15:00, 2026年10月28日 水曜日",
    "1on1 佐藤, 15:00 から 15:30, 2026年10月28日 水曜日, 場所: Teams",
    "キャンセル済み: ベンダー打ち合わせ, 16:00 から 17:00, 2026年10月28日 水曜日",
    "交通費精算, 17:00 から 17:15, 2026年10月28日 水曜日",
    "アイコン素材 書き出し, 17:15 から 18:30, 2026年10月28日 水曜日",
    "健康診断週間, 終日, 2026年10月28日 水曜日"
  ];

  global.NippoCore = {
    DEFAULT_SETTINGS, SHARED_KEYS, SAMPLE_LABELS, WD_JA,
    scrapeOutlookPage, parseLabel, parseDateInLabel, buildEvents, buildEventsFromItems, repredict, groupLabelsByDate,
    readOwaTokens, itemsFromCalendarView, calendarViewUrl, findJoinUrl,
    matchRule, predict, learn, mergeLearned, normTitle, similarity, needsReview,
    computeDay, buildPayload, renderContent, toJSON, fillTemplate, projectCode,
    toMin, fromMin, formatClock, formatDuration, hoursStr,
    nippoConfig, nippoReady, fillUrlTemplate,
    safeWeekWindow, addDays, weekday, todayStr, dateLabel, dateLong,
    calendarUrl, classifyTabUrl, mergeSettings, pickShared, OUTLOOK_HOSTS, LOGIN_HOSTS
  };
})(typeof window !== "undefined" ? window : globalThis);
