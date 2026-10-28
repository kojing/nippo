/* 日報システムの画面を操作する関数。
 * どれも日報システムのページに注入して実行するので、外の変数や関数を使わず自己完結させること。
 */
(function (global) {
  "use strict";

  // 一覧から未提出の日付を読む
  async function readUnsubmitted(cfg) {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const pad = (n) => String(n).padStart(2, "0");
    const now = new Date();
    function parse(text) {
      let m = text.match(/(\d{4})\s*[\/\-.年]\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})/);
      if (m) return m[1] + "-" + pad(m[2]) + "-" + pad(m[3]);
      m = text.match(/(\d{1,2})\s*[\/月]\s*(\d{1,2})日?/);
      if (m) {
        let y = now.getFullYear();
        const d = new Date(y, +m[1] - 1, +m[2]);
        if (d - now > 7 * 86400000) y -= 1;   // 年をまたいだ一覧（1月に12月の日付など）
        return y + "-" + pad(m[1]) + "-" + pad(m[2]);
      }
      return "";
    }
    let rows = [];
    const t0 = Date.now();
    while (Date.now() - t0 < (cfg.waitMs || 8000)) {
      try { rows = [...document.querySelectorAll(cfg.rowSelector)]; }
      catch (e) { return { error: "未提出の行のセレクタが正しくありません: " + e.message }; }
      if (rows.length) break;
      await sleep(400);
    }
    const filters = String(cfg.filter || "").split(/\n|\|/).map((s) => s.trim()).filter(Boolean);
    const seen = new Set();
    const dates = [];
    for (const el of rows) {
      const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
      if (filters.length && !filters.some((f) => text.includes(f))) continue;
      const date = parse(text);
      if (!date || seen.has(date)) continue;
      seen.add(date);
      const a = el.matches("a[href]") ? el : (el.querySelector("a[href]") || el.closest("a[href]"));
      dates.push({ date, href: a ? a.href : "", text: text.slice(0, 80) });
    }
    dates.sort((a, b) => a.date.localeCompare(b.date));
    return { url: location.href, title: document.title, found: rows.length, dates };
  }

  // 入力欄に値を入れ、必要なら一時保存を押す
  async function fillForm(cfg, p) {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const q = (sel, root) => { if (!sel) return null; try { return (root || document).querySelector(sel); } catch (e) { return null; } };
    const qa = (sel, root) => { if (!sel) return []; try { return [...(root || document).querySelectorAll(sel)]; } catch (e) { return []; } };
    function setVal(el, v) {
      if (!el) return false;
      v = v == null ? "" : String(v);
      if (el.tagName === "SELECT") {
        const opts = [...el.options];
        const o = opts.find((x) => x.value === v) || opts.find((x) => x.text.trim() === v) || (v && opts.find((x) => x.text.includes(v)));
        if (!o) return false;
        el.value = o.value;
      } else if (el.isContentEditable) {
        el.focus(); el.textContent = v;
      } else if ("value" in el) {
        const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const desc = Object.getOwnPropertyDescriptor(proto, "value");
        if (el.focus) el.focus();
        if (desc && desc.set) desc.set.call(el, v); else el.value = v;   // Reactなどの画面でも値が残るように
      } else return false;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.dispatchEvent(new Event("blur", { bubbles: true }));
      return true;
    }
    const t0 = Date.now();
    while (Date.now() - t0 < 10000 && !q(cfg.startSelector) && !q(cfg.projRowSelector)) await sleep(300);
    if (!q(cfg.startSelector) && !q(cfg.projRowSelector)) return { ok: false, error: "日報の入力欄が見つかりません。ログイン状態と、オプションの入力欄の指定を確認してください", url: location.href };

    const res = { ok: false, filled: [], missing: [], saved: false, url: location.href };
    const put = (label, sel, v, root) => {
      if (!sel) return;
      if (setVal(q(sel, root), v)) res.filled.push(label); else res.missing.push(label);
    };
    put("開始時刻", cfg.startSelector, p.startText);
    put("終了時刻", cfg.endSelector, p.endText);
    put("休憩", cfg.breakSelector, p.breakText);

    if (cfg.projRowSelector) {
      let rows = qa(cfg.projRowSelector);
      for (let guard = 0; rows.length < p.projects.length && cfg.addRowSelector && guard < 20; guard++) {
        const b = q(cfg.addRowSelector);
        if (!b) break;
        b.click();
        await sleep(300);
        rows = qa(cfg.projRowSelector);
      }
      p.projects.forEach((pr, i) => {
        const row = rows[i];
        if (!row) { res.missing.push("プロジェクト" + (i + 1) + "行目"); return; }
        put((i + 1) + "行目のコード（" + pr.valueText + "）", cfg.projCodeSelector, pr.valueText, row);
        put((i + 1) + "行目の時間", cfg.projHoursSelector, pr.hoursText, row);
      });
      // 余った行の時間は空にする
      rows.slice(p.projects.length).forEach((row) => {
        const h = q(cfg.projHoursSelector, row);
        if (h && h.value) setVal(h, "");
      });
    }
    put("作業内容", cfg.contentSelector, p.content);

    if (res.missing.length) return res;   // 入れられない欄があるときは保存しない
    res.ok = true;
    if (p.save) {
      const b = q(cfg.saveSelector);
      if (!b) { res.ok = false; res.missing.push("一時保存ボタン"); return res; }
      await sleep(300);
      b.click();
      res.saved = true;
      await sleep(1200);
    }
    return res;
  }

  // 画面の要素をクリックで選び、セレクタを返す
  function startPicker(field, label, rowSelector) {
    if (window.__nippoPicker) window.__nippoPicker.stop();
    const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^a-zA-Z0-9_-]/g, "\\$&"));
    const count = (sel, root) => { try { return (root || document).querySelectorAll(sel).length; } catch (e) { return 0; } };
    const okClass = (c) => !/^(is-|has-|active|hover|focus|selected|ng-|css-|sc-|jsx-)/.test(c) && !/\d{3,}/.test(c);
    function part(el, withNth) {
      let s = el.tagName.toLowerCase();
      const cls = [...el.classList].filter(okClass).slice(0, 2);
      if (cls.length) s += "." + cls.map(esc).join(".");
      const p = el.parentElement;
      if (withNth && p) {
        const same = [...p.children].filter((c) => c.tagName === el.tagName);
        if (same.length > 1) s += ":nth-of-type(" + (same.indexOf(el) + 1) + ")";
      }
      return s;
    }
    function attrSelector(el, root) {
      const tag = el.tagName.toLowerCase();
      if (!root && el.id && !/\d{4,}/.test(el.id) && count("#" + esc(el.id)) === 1) return "#" + esc(el.id);
      const name = el.getAttribute("name");
      if (name) {
        if (!root && count(tag + '[name="' + name + '"]') === 1) return tag + '[name="' + name + '"]';
        // 行ごとに番号が変わる名前（items[0].hours など）は末尾で合わせる
        const tail = name.split(/[\[\].\-_]+/).filter(Boolean).pop();
        if (root && tail && count(tag + '[name$="' + tail + '"]', root) === 1) return tag + '[name$="' + tail + '"]';
      }
      for (const a of ["data-testid", "data-field", "data-name", "aria-label", "placeholder"]) {
        const v = el.getAttribute(a);
        if (v && count(tag + "[" + a + '="' + v + '"]', root) === 1) return tag + "[" + a + '="' + v + '"]';
      }
      return null;
    }
    function pathSelector(el, root) {
      const scope = root || document;
      const a = attrSelector(el, root);
      if (a) return a;
      let cur = el, sel = "";
      while (cur && cur !== root && cur !== document.documentElement) {
        const id = !root && cur.id && !/\d{4,}/.test(cur.id) ? "#" + esc(cur.id) : "";
        sel = (id || part(cur, true)) + (sel ? " > " + sel : "");
        if (count(sel, scope) === 1) return root ? ":scope > " + sel : sel;
        if (id) break;
        cur = cur.parentElement;
      }
      return root ? ":scope > " + sel : sel;
    }
    // 繰り返している行（同じタグ・クラスの兄弟が2つ以上）を探す
    function rowSelectorFor(el) {
      // 表の行やリストの項目を優先し、セル（td/th）は行とみなさない
      const found = [];
      for (let a = el; a && a.parentElement && a !== document.body; a = a.parentElement) {
        if (a.tagName === "TD" || a.tagName === "TH") continue;
        const sib = [...a.parentElement.children].filter((c) => c.tagName === a.tagName && c.className === a.className);
        if (sib.length >= 2) found.push(a);
      }
      const row = found.find((a) => a.tagName === "TR" || a.tagName === "LI" || a.getAttribute("role") === "row") || found[0];
      if (!row) return pathSelector(el, null);
      return pathSelector(row.parentElement, null) + " > " + part(row, false);
    }

    const box = document.createElement("div");
    box.style.cssText = "position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #1d5fc4;background:rgba(29,95,196,.12);border-radius:3px;transition:all .05s";
    const tip = document.createElement("div");
    tip.style.cssText = "position:fixed;z-index:2147483647;left:50%;top:12px;transform:translateX(-50%);background:#19202c;color:#fff;font:13px/1.5 sans-serif;padding:8px 14px;border-radius:8px;pointer-events:none;box-shadow:0 6px 20px rgba(0,0,0,.3);max-width:90vw";
    tip.textContent = "「" + label + "」をクリックしてください（Escでやめる）";
    document.body.append(box, tip);
    let target = null;
    const move = (e) => {
      target = e.target;
      if (target === box || target === tip) return;
      const r = target.getBoundingClientRect();
      Object.assign(box.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
    };
    const block = (e) => { e.preventDefault(); e.stopPropagation(); };
    const deliver = (result) => {
      if (typeof window.__nippoOnPick === "function") window.__nippoOnPick(result);
      else if (typeof chrome !== "undefined" && chrome.storage) chrome.storage.local.set({ picked: result });
    };
    const click = (e) => {
      block(e);
      const el = e.target;
      let selector, root = null, note = "";
      if (field === "nippoProjRowSelector" || field === "nippoRowSelector") {
        selector = rowSelectorFor(el);
      } else if (rowSelector) {
        try { root = el.closest(rowSelector); } catch (err) { root = null; }
        if (!root) note = "プロジェクトの行の外が選ばれました。先に「プロジェクトの行」を選んでください";
        selector = pathSelector(el, root);
      } else {
        selector = pathSelector(el, null);
      }
      const n = count(selector, root || document);
      const sample = (el.value || el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40);
      stop();
      deliver({ field, selector, count: root ? count(rowSelector) : n, sample, note, at: Date.now() });
    };
    const key = (e) => { if (e.key === "Escape") { stop(); deliver({ field, cancelled: true, at: Date.now() }); } };
    function stop() {
      document.removeEventListener("mousemove", move, true);
      document.removeEventListener("click", click, true);
      document.removeEventListener("mousedown", block, true);
      document.removeEventListener("mouseup", block, true);
      document.removeEventListener("keydown", key, true);
      box.remove(); tip.remove();
      window.__nippoPicker = null;
    }
    document.addEventListener("mousemove", move, true);
    document.addEventListener("click", click, true);
    document.addEventListener("mousedown", block, true);
    document.addEventListener("mouseup", block, true);
    document.addEventListener("keydown", key, true);
    window.__nippoPicker = { stop };
    return true;
  }

  global.NippoAdapter = { readUnsubmitted, fillForm, startPicker };
})(typeof window !== "undefined" ? window : globalThis);
