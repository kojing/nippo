(async function () {
  const C = window.NippoCore;
  const env = window.NippoEnv;
  const $ = (id) => document.getElementById(id);
  $("openApp").onclick = () => { env.openApp(); window.close(); };
  $("openOptions").onclick = () => env.openOptions();
  $("openTimer").onclick = async () => {
    const w = await chrome.windows.getCurrent();
    await chrome.sidePanel.open({ windowId: w.id }).catch(() => {});
    window.close();
  };

  const data = await window.NippoSync.loadLocal(env);
  const list = data.meta.list || [];
  if (data.meta.listAt) {
    const saved = list.filter((x) => data.days[x.date] && data.days[x.date].status === "saved").length;
    $("count").textContent = list.length + "日";
    $("countDetail").textContent = list.length ? C.dateLabel(list[0].date) + " から・一時保存済み " + saved + "日" : "未提出の日はありません";
  } else {
    $("countDetail").textContent = "「日報をひらく」で日報システムから読み込みます";
  }
  const missing = C.nippoReady(data.settings);
  if (missing.length) {
    $("bannerText").textContent = "はじめに、オプションで日報システムの画面を設定してください。";
    $("bannerAction").textContent = "オプションを開く";
    $("bannerAction").onclick = () => env.openOptions();
    $("banner").hidden = false;
  }
})();
