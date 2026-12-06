/* Confluence Content Properties を使った保存（Server / Data Center）
 * ログイン中のブラウザのセッションでREST APIを呼ぶ。1プロパティの容量制限に備え、
 * JSONを複数のプロパティ（prefix.0, prefix.1, …）に分割して保存する。
 */
(function (global) {
  "use strict";

  const encoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
  function bytes(s) { return encoder ? encoder.encode(s).length : unescape(encodeURIComponent(s)).length; }

  // 文字列をUTF-8のバイト数で分割（サロゲートペアは割らない）
  function splitByBytes(str, max) {
    const out = [];
    let cur = "", curBytes = 0;
    for (const ch of str) {
      const b = bytes(ch);
      if (curBytes + b > max && cur) { out.push(cur); cur = ""; curBytes = 0; }
      cur += ch; curBytes += b;
    }
    if (cur || !out.length) out.push(cur);
    return out;
  }

  function err(code, message) { const e = new Error(message || code); e.code = code; return e; }

  class ConfluenceStore {
    constructor(baseUrl, pageId, shardBytes) {
      this.base = String(baseUrl || "").replace(/\/+$/, "");
      this.pageId = String(pageId || "").trim();
      // JSON化したときのエスケープ分を見込んで余裕をとる
      this.chunkBytes = Math.max(2000, Math.floor((+shardBytes || 30000) * 0.8));
    }

    get configured() { return !!(this.base && this.pageId); }

    async req(path, opts) {
      opts = opts || {};
      let res;
      try {
        res = await fetch(this.base + path, Object.assign({}, opts, {
          credentials: "include",
          headers: Object.assign({
            "Accept": "application/json",
            "Content-Type": "application/json",
            "X-Atlassian-Token": "no-check"
          }, opts.headers || {})
        }));
      } catch (e) {
        throw err("NETWORK", "Confluenceに接続できません（URL・社内ネットワーク・拡張の権限を確認してください）");
      }
      if (res.status === 401 || res.status === 403) throw err("AUTH", "Confluenceにログインしていないか、ページの編集権限がありません");
      if (res.status === 404) return null;
      if (res.status === 409) throw err("CONFLICT", "他の端末と同時に保存されました。もう一度保存してください");
      if (!res.ok) throw err("HTTP", "Confluenceがエラーを返しました（" + res.status + "）");
      if (res.status === 204) return null;
      const type = res.headers.get("content-type") || "";
      if (!type.includes("json")) throw err("AUTH", "Confluenceにログインしていません");
      return res.json();
    }

    async currentUser() {
      const u = await this.req("/rest/api/user/current");
      if (!u || u.type === "anonymous" || !(u.userKey || u.username)) throw err("AUTH", "Confluenceにログインしていません");
      return { key: u.userKey || u.username, name: u.displayName || u.username };
    }

    async pageTitle() {
      const p = await this.req("/rest/api/content/" + encodeURIComponent(this.pageId));
      if (!p) throw err("NOPAGE", "ページID " + this.pageId + " が見つかりません");
      return p.title;
    }

    async listProps() {
      const all = [];
      for (let start = 0; start < 2000; start += 100) {
        const r = await this.req(`/rest/api/content/${encodeURIComponent(this.pageId)}/property?limit=100&start=${start}&expand=version`);
        if (!r) throw err("NOPAGE", "ページID " + this.pageId + " が見つかりません");
        all.push(...(r.results || []));
        if (!r.results || r.results.length < 100) break;
      }
      return all;
    }

    // キーを指定して1つだけ読む（ない場合は null）。全件を読まないので、プロパティが増えても速い
    async getProp(key) {
      return this.req(`/rest/api/content/${encodeURIComponent(this.pageId)}/property/${encodeURIComponent(key)}?expand=version`);
    }
    // prefix.0 を読み、分割数 n が分かったら残り（と前回の余り1つ）を並行して読む
    async readParts(prefix) {
      const first = await this.getProp(prefix + ".0");
      if (!first) return [];
      const n = (first.value && first.value.n) || 1;
      const keys = [];
      for (let i = 1; i <= n; i++) keys.push(prefix + "." + i);
      const rest = await Promise.all(keys.map((k) => this.getProp(k).catch(() => null)));
      return [first].concat(rest.filter(Boolean));
    }

    async putProp(key, value, existing) {
      const id = encodeURIComponent(this.pageId);
      if (existing) {
        return this.req(`/rest/api/content/${id}/property/${encodeURIComponent(key)}`, {
          method: "PUT",
          body: JSON.stringify({ key, value, version: { number: existing.version.number + 1, minorEdit: true } })
        });
      }
      return this.req(`/rest/api/content/${id}/property`, { method: "POST", body: JSON.stringify({ key, value }) });
    }

    async deleteProp(key) {
      return this.req(`/rest/api/content/${encodeURIComponent(this.pageId)}/property/${encodeURIComponent(key)}`, { method: "DELETE" });
    }

    // prefix.0..n-1 を読み、1つのJSONに戻す。書き込み途中で揃っていなければ null
    async readBlob(prefix, props) {
      props = props || await this.listProps();
      const re = new RegExp("^" + prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\.(\\d+)$");
      const parts = props.filter((p) => re.test(p.key)).map((p) => ({ i: +p.key.match(re)[1], v: p.value || {} }));
      if (!parts.length) return null;
      parts.sort((a, b) => a.i - b.i);
      const n = parts[0].v.n, at = parts[0].v.at;
      const set = parts.filter((p) => p.v.at === at && p.i < n);
      if (set.length !== n) return { incomplete: true };
      try { return { at, data: JSON.parse(set.map((p) => p.v.d).join("")) }; }
      catch (e) { return { incomplete: true }; }
    }

    async writeBlob(prefix, data, props) {
      props = props || await this.listProps();
      const chunks = splitByBytes(JSON.stringify(data), this.chunkBytes);
      const at = Date.now();
      const byKey = new Map(props.map((p) => [p.key, p]));
      for (let i = 0; i < chunks.length; i++) {
        const key = prefix + "." + i;
        await this.putProp(key, { i, n: chunks.length, at, d: chunks[i] }, byKey.get(key));
      }
      // 以前の分割数の方が多ければ余りを削除
      for (const p of props) {
        const m = p.key.match(new RegExp("^" + prefix.replace(/\./g, "\\.") + "\\.(\\d+)$"));
        if (m && +m[1] >= chunks.length) await this.deleteProp(p.key);
      }
      return { at, parts: chunks.length };
    }
  }

  global.NippoConfluence = { ConfluenceStore, splitByBytes, bytes };
})(typeof window !== "undefined" ? window : globalThis);
