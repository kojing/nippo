// 終業のチャイム（拡張の裏の処理は音を出せないので、この見えないページで鳴らす）
// 学校のチャイムのような「キーンコーンカーンコーン」を2回。音の素材は使わず、鐘の音を合成する
(function () {
  "use strict";
  const N = { G4: 392.0, C5: 523.25, D5: 587.33, E5: 659.25 };
  const PHRASE = ["E5", "C5", "D5", "G4", "G4", "D5", "E5", "C5"];
  function bell(ctx, out, freq, t, len) {
    // 基音に少しずらした倍音を重ね、ゆっくり減衰させて鐘らしくする
    [[1, 0.6], [2.01, 0.22], [3.0, 0.1], [4.2, 0.05]].forEach(([mul, amp]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = freq * mul;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(amp, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len / mul + 0.4);
      o.connect(g).connect(out); o.start(t); o.stop(t + len + 0.5);
    });
  }
  async function chime(volume) {
    const ctx = new AudioContext();
    const out = ctx.createGain(); out.gain.value = Math.max(0.05, Math.min(1, volume == null ? 0.5 : volume)); out.connect(ctx.destination);
    const t0 = ctx.currentTime + 0.05, step = 0.62;
    PHRASE.forEach((n, i) => bell(ctx, out, N[n], t0 + i * step + (i >= 4 ? 0.5 : 0), 2.2));
    const total = PHRASE.length * step + 0.5 + 2.6;
    await new Promise((r) => setTimeout(r, total * 1000));
    await ctx.close();
  }
  window.NippoChime = chime;   // 設定の「試しに鳴らす」でも使う
  // 見えないページのときだけ、裏の処理からの合図で鳴らす（サイドパネルで二重に鳴らないように）
  if (/offscreen\.html$/.test(location.pathname) && window.chrome && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, sender, reply) => {
      if (!msg || msg.type !== "chime") return;
      chime(msg.volume).then(() => reply(true), () => reply(false));
      return true;
    });
  }
})();
