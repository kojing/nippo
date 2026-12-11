/* プレビューのデモ用ボタン（会議の自動開始と停止を試す） */
document.getElementById("demoReset").onclick = () => window.TimerEnv.reset();
const clk = () => { const d = new Date(window.TimerEnv.now()); document.getElementById("demoClock").textContent = "いま " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
setInterval(clk, 1000); clk();
document.getElementById("demoMeet").onclick = async () => { const t = await window.TimerEnv.demoAddMeeting(); document.getElementById("demoClock").textContent = "テスト会議 " + t + " から"; };
document.getElementById("demoAdv").onclick = () => { window.TimerEnv.demoAdvance(5); clk(); };
