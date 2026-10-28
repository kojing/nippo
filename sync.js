/* ローカル保存とConfluence同期 */
(function (global) {
  "use strict";
  const C = global.NippoCore;
  const SHARED_PREFIX = "nippo.shared";
  const userPrefix = (key) => "nippo.user." + String(key).replace(/[^A-Za-z0-9_-]/g, "_");

  async function loadLocal(env) {
    const got = await env.store.get(["settings", "learned", "days", "meta", "lastRawLabels"]);
    return {
      settings: C.mergeSettings(got.settings),
      learned: got.learned || {},
      days: got.days || {},
      meta: got.meta || {},
      lastRawLabels: got.lastRawLabels || []
    };
  }
  async function saveLocal(env, data, keys) {
    const o = {};
    (keys || ["settings", "learned", "days", "meta"]).forEach((k) => { o[k] = data[k]; });
    await env.store.set(JSON.parse(JSON.stringify(o)));
  }
  function client(env, s) {
    if (!env.confluence || !s.confluenceBaseUrl || !s.confluencePageId) return null;
    return env.confluence(s.confluenceBaseUrl, s.confluencePageId, s.confluenceShardBytes);
  }
  const configured = (s) => !!(s.confluenceBaseUrl && s.confluencePageId);

  // 共有設定と自分の振り分けデータを読み込んで統合する
  async function pull(env, data) {
    const c = client(env, data.settings);
    if (!c) return { skipped: true, notes: [] };
    const user = await c.currentUser();
    const props = await c.listProps();
    const notes = [];
    const sh = await c.readBlob(SHARED_PREFIX, props);
    if (sh && sh.data && sh.at > (data.meta.sharedAt || 0)) {
      const keep = { confluenceBaseUrl: data.settings.confluenceBaseUrl, confluencePageId: data.settings.confluencePageId };
      data.settings = C.mergeSettings(Object.assign({}, data.settings, sh.data.settings || {}, keep));
      data.meta.sharedAt = sh.at;
      data.meta.sharedBy = sh.data.by || "";
      notes.push("チームの設定を読み込みました");
    } else if (sh && sh.incomplete) notes.push("チームの設定が保存途中だったため、前回の設定で続けます");
    const pr = await c.readBlob(userPrefix(user.key), props);
    if (pr && pr.data) {
      const before = Object.keys(data.learned).length;
      data.learned = C.mergeLearned(data.learned, pr.data.learned || {}, data.settings);
      const added = Object.keys(data.learned).length - before;
      if (added > 0) notes.push("振り分けデータを" + added + "件読み込みました");
    }
    data.meta.lastSync = Date.now();
    data.meta.user = user.name;
    return { user, notes };
  }
  async function pushPersonal(env, data) {
    const c = client(env, data.settings);
    if (!c) return { skipped: true };
    const user = await c.currentUser();
    const r = await c.writeBlob(userPrefix(user.key), { learned: data.learned });
    data.meta.lastSync = Date.now();
    return Object.assign({ user }, r);
  }
  async function pushShared(env, data) {
    const c = client(env, data.settings);
    if (!c) throw new Error("ConfluenceのURLとページIDを入れてください");
    const user = await c.currentUser();
    const r = await c.writeBlob(SHARED_PREFIX, { settings: C.pickShared(data.settings), by: user.name });
    data.meta.sharedAt = r.at;
    data.meta.sharedBy = user.name;
    return Object.assign({ user }, r);
  }
  async function test(env, s) {
    const c = client(env, s);
    if (!c) throw new Error("ConfluenceのURLとページIDを入れてください");
    const user = await c.currentUser();
    const title = await c.pageTitle();
    const props = await c.listProps();
    const shared = await c.readBlob(SHARED_PREFIX, props);
    const mine = await c.readBlob(userPrefix(user.key), props);
    return { user, title, hasShared: !!(shared && shared.data), hasMine: !!(mine && mine.data), propCount: props.length };
  }

  global.NippoSync = { loadLocal, saveLocal, pull, pushPersonal, pushShared, test, configured };
})(typeof window !== "undefined" ? window : globalThis);
