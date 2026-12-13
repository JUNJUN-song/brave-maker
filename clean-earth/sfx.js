/* CLEAN EARTH 소리: 모을 때 "슈우우욱" 올라가고, 빨려 들 때 "쏵", 터지는 순간 뚝 끊겨 조용해진다. 파일 없이 그 자리에서 만든다. 값은 후보. */
window.SFX = (function () {
  let ctx = null, bp, g, osc, og, master, muted = false, quietUntil = 0;
  function start() {
    if (ctx) { if (ctx.state === "suspended") ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    ctx = new AC();
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let x = 22222;                                    /* 정해진 수열로 만든 바람 소리(무작위를 쓰지 않는다) */
    for (let i = 0; i < len; i++) { x = (x * 16807) % 2147483647; d[i] = x / 1073741823.5 - 1; }
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 250; bp.Q.value = 1.4;
    g = ctx.createGain(); g.gain.value = 0;
    osc = ctx.createOscillator(); osc.type = "sine"; osc.frequency.value = 70;
    og = ctx.createGain(); og.gain.value = 0;
    master = ctx.createGain(); master.gain.value = .8;
    src.connect(bp); bp.connect(g); g.connect(master); osc.connect(og); og.connect(master); master.connect(ctx.destination);
    src.start(); osc.start();
  }
  function set(f, q, gain, of, ogain, tc) {
    const t = ctx.currentTime;
    bp.frequency.setTargetAtTime(f, t, .03); bp.Q.setTargetAtTime(q, t, .03); g.gain.setTargetAtTime(gain, t, tc);
    osc.frequency.setTargetAtTime(of, t, .03); og.gain.setTargetAtTime(ogain, t, tc);
  }
  return {
    start,
    /* mode 0: 쉼, 1: 모으는 중(lv 0→1), 2: 빨려 드는 중(lv 0→1) */
    update(mode, lv) {
      if (!ctx || ctx.state !== "running") return;
      if (muted || mode === 0 || performance.now() < quietUntil) { set(250, 1.4, 0, 70, 0, .05); return; }
      lv = Math.max(0, Math.min(1, lv));
      if (mode === 1) set(250 * Math.pow(10, lv), 1.4 + 1.2 * lv, .04 + .26 * lv, 70 + 260 * lv, .02 + .05 * lv, .06);
      else set(2500 * Math.pow(3.6, lv), 2.6 - 1.8 * lv, .32 + .55 * lv * lv, 330 + 900 * lv * lv, .07, .02);
    },
    /* 터지는 순간: 뚝 끊고 잠깐 아무 소리도 내지 않는다 */
    pop() { if (!ctx) return; const t = ctx.currentTime; g.gain.cancelScheduledValues(t); og.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0, t, .006); og.gain.setTargetAtTime(0, t, .006); quietUntil = performance.now() + 500; },
    mute(v) { muted = v === undefined ? !muted : !!v; return muted; },
    state: () => ({ on: !!ctx, run: ctx ? ctx.state : "none", gain: g ? g.gain.value : 0, freq: bp ? bp.frequency.value : 0, muted })
  };
})();
addEventListener("keydown", e => { SFX.start(); if (e.code === "KeyM") SFX.mute(); }, true);
addEventListener("pointerdown", () => SFX.start(), true);
