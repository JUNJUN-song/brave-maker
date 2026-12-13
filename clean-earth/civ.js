/* ------------------------------------------------------------------
   CLEAN EARTH 자율 문명 모듈 0.1  (마스터 문서 4절: 자동 세대 교체 · 자동 주거 · 자동 도시 발전)

   그림을 그리지 않는 계산 모듈이다. 칸(지역)마다 인구, 장부, 건물, 지식, 길을 가진다.
   - 무작위를 쓰지 않는다. 같은 처음 상태에서는 언제나 같은 결과가 나온다.
   - 안에서는 언제나 5일씩 나아간다. 그래서 시간을 어떻게 쪼개어 불러도 결과가 같다.
   - 바깥(공간 왜곡)이 인구를 바꾸면, 다음 걸음에서 그 차이를 "바깥" 장부에 적는다.
   - 읽는 함수(stage, summary 들)는 상태를 바꾸지 않는다.
   숫자는 모두 후보값이다(P 묶음).
------------------------------------------------------------------ */
(function (root) {
  "use strict";
  const P = {
    tick: 5,                         // 한 걸음(일)
    hh: 3.2,                         // 한 집의 사람 수
    tiers: 5,                        // 건물의 다섯 갈래: 작은 집 · 낮은 집과 가게 · 여러 층 건물 · 높은 건물 · 아주 높은 건물
    cap: [1, 4, 24, 120, 600],       // 건물 한 채에 들어가는 집의 수
    life: [60, 70, 90, 110, 130],    // 건물의 수명(년)
    buildRate: .035, buildBase: 20,  // 한 해에 지을 수 있는 집: 있는 집 × 이 비율 + 이 값
    redevelop: .01,                  // 한 해에 낮은 갈래에서 높은 갈래로 다시 짓는 비율(집이 모자란 곳에서만)
    vacantDecay: 3, emptyDecay: 4,   // 빈집이 많은 곳, 사람이 없는 곳에서 건물이 더 빨리 헐리는 배수
    sizeBase: 3000, sizeSlope: 1.17, // 크기 눈금 = 1.17 × log10(인구 / 3000). 0 정착지 … 4 초대형 도시
    mixWidth: .8,                    // 새로 짓는 건물이 갈래에 퍼지는 너비
    know: .012, knowSpread: .006,    // 기술이 그 도시의 천장을 향해 오르는 빠르기(한 해), 더 앞선 옆 칸에서 배우는 빠르기
    techBase: 1, techSlope: .75,     // 기술의 천장 = 1 + 0.75 × log10(인구 / 1000), 1 ~ 5. 사람이 많이 모일수록 높이 오를 수 있다
    roadUp: .05, roadDown: .01,      // 길이 좋아지는 빠르기, 낡는 빠르기(한 해)
    moveShort: .08, moveMax: .004,     // 집이 모자랄 때 옮겨 가는 비율, 한 걸음에 옮겨 가는 사람의 위 한계
    frontier: .0002,                 // 빈 땅으로 옮겨 가는 비율(하루). 지구 화면의 예전 값과 같다
    stagePop: [5e3, 1e5, 1e6, 8e6],  // 단계의 인구 경계
    stageShare: .08                  // 그 단계로 불리려면 그 갈래의 집이 이만큼은 있어야 한다
  };
  const STAGES = ["빈 땅", "정착지", "마을", "소도시", "대도시", "초대형 도시"];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const sizeTier = pop => clamp(P.sizeSlope * Math.log10(Math.max(pop, 1) / P.sizeBase), 0, 4);
  const techOf = K => K;                             // K 칸에는 기술 수준(0 ~ 5)을 그대로 둔다. 줄어들지 않는다(쇠퇴가 지식을 지우지 않는다)
  const techCeil = pop => clamp(P.techBase + P.techSlope * Math.log10(Math.max(pop, 1) / 1000), 1, 5);
  /* 갈래 섞임 표: 목표 눈금 0 ~ 4를 0.05씩 나눠 미리 계산해 둔다(걸음마다 지수 함수를 부르지 않도록) */
  const MIXN = 81, MIX = new Float64Array(MIXN * 5);
  for (let k = 0; k < MIXN; k++) { let s = 0; for (let t = 0; t < 5; t++) { const v = Math.exp(-(t - k * .05) * (t - k * .05) / (2 * P.mixWidth * P.mixWidth)); MIX[k * 5 + t] = v; s += v; } for (let t = 0; t < 5; t++) MIX[k * 5 + t] /= s; }
  function mix(target, out) { const k = Math.round(clamp(target, 0, 4) * 20) * 5; for (let t = 0; t < 5; t++) out[t] = MIX[k + t]; return out; }

  /* opt: { n, cells(땅 칸 번호들), area, pop(함께 쓰는 Float64Array), zone, nbr(칸마다 이웃 4), cultures([{birth, death}]), capacity } */
  function create(opt) {
    const n = opt.n, T = P.tiers;
    const S = { n, cells: Array.from(opt.cells), area: opt.area, pop: opt.pop, zone: opt.zone, nbr: opt.nbr, cultures: opt.cultures, capacity: opt.capacity,
      days: 0, acc: 0, ticks: 0,
      pop0: new Float64Array(n), last: new Float64Array(n),
      born: new Float64Array(n), died: new Float64Array(n), mIn: new Float64Array(n), mOut: new Float64Array(n), ext: new Float64Array(n),
      N: new Float64Array(n * T), age: new Float64Array(n * T), K: new Float64Array(n), road: new Float64Array(n), built: new Float64Array(n), razed: new Float64Array(n) };
    const w = new Float64Array(T);
    for (const c of S.cells) {
      const p = S.pop[c]; S.pop0[c] = p; S.last[c] = p;
      const dens = S.area[c] > 0 ? p / S.area[c] : 0, tech = p > 0 ? clamp(1.2 + .8 * Math.log10(1 + dens / 20), 1, 4.2) : 0;
      S.K[c] = tech;                                  // 처음부터 발전한 문명: 사는 사람이 많은 곳일수록 기술이 높다
      const tgt = Math.min(sizeTier(p), tech); S.road[c] = p > 0 ? tgt : 0;
      mix(tgt, w);
      for (let t = 0; t < T; t++) { S.N[c * T + t] = p / P.hh * w[t] / P.cap[t]; S.age[c * T + t] = P.life[t] * .4; }
    }
    S.on = new Uint8Array(n); S.act = [];             // 사람이 살거나 건물이 있는 칸만 걸음마다 돈다(빈 땅은 건너뛴다)
    for (const c of S.cells) if (S.pop[c] > 0) { S.on[c] = 1; S.act.push(c); }
    return S;
  }

  function dwell(S, c) { let d = 0; for (let t = 0; t < P.tiers; t++) d += S.N[c * P.tiers + t] * P.cap[t]; return d; }

  function tick(S) {
    const T = P.tiers, hy = P.tick / 365, pop = S.pop, w = tick.w || (tick.w = new Float64Array(T));
    /* 0. 바깥에서 바뀐 인구를 장부에 적는다 */
    let tot = 0;
    for (const c of S.cells) if (!S.on[c] && pop[c] > 0) { S.on[c] = 1; S.act.push(c); }      /* 바깥에서 사람이 생긴 칸 */
    const cells = S.act;
    for (const c of cells) { if (pop[c] !== S.last[c]) S.ext[c] += pop[c] - S.last[c]; tot += pop[c]; }
    /* 1. 출생과 자연사. 세계 인구가 수용량을 넘지 않도록 출생을 줄인다 */
    let sb = 0, sd = 0;
    for (const c of cells) { const cu = S.cultures[S.zone[c]]; sb += pop[c] * cu.birth / 1000 * hy; sd += pop[c] * cu.death / 1000 * hy; }
    const room = S.capacity - tot, sc = sb > 0 ? clamp((room + sd) / sb, 0, 1) : 0;
    for (const c of cells) {
      if (pop[c] <= 0) continue;
      const cu = S.cultures[S.zone[c]], b = pop[c] * cu.birth / 1000 * hy * sc, d = Math.min(pop[c] + b, pop[c] * cu.death / 1000 * hy);
      S.born[c] += b; S.died[c] += d; pop[c] += b - d;
    }
    /* 2. 옮겨 감: 집이 모자란 곳에서 덜 붐비는 옆 칸으로, 그리고 빈 땅으로 */
    for (const c of cells) {
      const p = pop[c]; if (p <= 0) continue;
      let best = -1, bd = Infinity, empty = -1;
      for (let q = 0; q < 4; q++) {
        const m = S.nbr[c * 4 + q]; if (m < 0 || S.area[m] <= 0) continue;
        const dm = pop[m] / S.area[m]; if (dm < bd) { bd = dm; best = m; }
        if (empty < 0 && p > 2000 && pop[m] < .05 * p) empty = m;
      }
      const short = p / P.hh - dwell(S, c) * 1.05;
      if (short > 0 && best >= 0 && bd < .5 * p / S.area[c]) { const mv = Math.min(short * P.hh * P.moveShort * hy, p * P.moveMax); pop[c] -= mv; pop[best] += mv; S.mOut[c] += mv; S.mIn[best] += mv; if (!S.on[best]) { S.on[best] = 1; S.act.push(best); } }
      if (empty >= 0) { const mv = Math.min(pop[c] * P.frontier * P.tick, pop[c] * .5); pop[c] -= mv; pop[empty] += mv; S.mOut[c] += mv; S.mIn[empty] += mv; if (!S.on[empty]) { S.on[empty] = 1; S.act.push(empty); } }
    }
    /* 3. 집과 건물: 헐림, 새로 지음, 다시 지음. 4. 지식과 길 */
    for (const c of cells) {
      const p = pop[c], o = c * T; let dw = 0; for (let t = 0; t < T; t++) dw += S.N[o + t] * P.cap[t];
      if (p <= 0 && dw <= 0) { S.last[c] = p; continue; }
      const hhs = p / P.hh, vac = dw > 0 ? Math.max(0, (dw - hhs) / dw) : 0, decay = p < 1 ? P.emptyDecay : 1 + P.vacantDecay * vac;
      for (let t = 0; t < T; t++) {                   // 낡아서 헐림(빈집이 많을수록 빨리)
        const gone = S.N[o + t] * Math.min(1, hy / P.life[t] * decay);
        S.N[o + t] -= gone; S.razed[c] += gone * P.cap[t]; S.age[o + t] += hy;
      }
      const tech = techOf(S.K[c]), tgt = Math.min(sizeTier(p), tech);
      dw = 0; for (let t = 0; t < T; t++) dw += S.N[o + t] * P.cap[t];
      const short = hhs - dw;
      if (short > 0) {                               // 집이 모자라면 짓는다. 어떤 건물을 짓는지는 도시의 크기와 기술이 정한다
        const x = Math.min(short, (dw * P.buildRate + P.buildBase) * hy); mix(tgt, w);
        for (let t = 0; t < T; t++) { const add = x * w[t] / P.cap[t], old = S.N[o + t]; S.N[o + t] = old + add; if (old + add > 0) S.age[o + t] *= old / (old + add); }
        S.built[c] += x;
        const top = Math.floor(tgt);                 // 붐비는 곳에서는 낮은 건물을 헐고 높은 건물로 다시 짓는다
        for (let t = 0; t < top; t++) {
          const x2 = S.N[o + t] * P.redevelop * hy, add = x2 * P.cap[t] / P.cap[t + 1], old = S.N[o + t + 1];
          S.N[o + t] -= x2; S.N[o + t + 1] = old + add; if (old + add > 0) S.age[o + t + 1] *= old / (old + add);
        }
      }
      if (p > 0) {
        const ceil = techCeil(p); if (ceil > S.K[c]) S.K[c] += (ceil - S.K[c]) * P.know * hy;
        let kn = 0; for (let q = 0; q < 4; q++) { const m = S.nbr[c * 4 + q]; if (m >= 0 && S.K[m] > kn) kn = S.K[m]; }
        if (kn - .5 > S.K[c]) S.K[c] += (kn - .5 - S.K[c]) * P.knowSpread * hy;
      }
      const rt = p > 0 ? tgt : 0;
      S.road[c] += (rt - S.road[c]) * (rt > S.road[c] ? P.roadUp : P.roadDown) * hy * 10;
      S.last[c] = pop[c];
    }
    for (const c of cells) S.last[c] = pop[c];
    S.ticks++; S.days += P.tick;
  }

  function step(S, days) { S.acc += days; let k = 0; while (S.acc >= P.tick - 1e-9) { tick(S); S.acc -= P.tick; k++; } return k; }

  /* ---- 읽기(상태를 바꾸지 않는다) ---- */
  function shares(S, c, out) {
    const o = c * P.tiers; let d = 0; out = out || new Float64Array(P.tiers);
    for (let t = 0; t < P.tiers; t++) { out[t] = S.N[o + t] * P.cap[t]; d += out[t]; }
    if (d > 0) for (let t = 0; t < P.tiers; t++) out[t] /= d;
    return out;
  }
  function stage(S, c) {
    const p = S.pop[c]; if (p < 50) return 0;
    let sp = 1; for (const b of P.stagePop) if (p >= b) sp++;
    const sh = shares(S, c); let top = 0; for (let t = 0; t < P.tiers; t++) if (sh[t] >= P.stageShare) top = t;
    return Math.min(sp, top + 1);
  }
  function cellInfo(S, c) {
    const sh = shares(S, c), d = dwell(S, c);
    let bld = 0; for (let t = 0; t < P.tiers; t++) bld += S.N[c * P.tiers + t];
    return { pop: S.pop[c], stage: stage(S, c), stageName: STAGES[stage(S, c)], dwellings: d, buildings: bld, households: S.pop[c] / P.hh, tech: techOf(S.K[c]), road: S.road[c], shares: Array.from(sh),
      born: S.born[c], died: S.died[c], movedIn: S.mIn[c], movedOut: S.mOut[c], outside: S.ext[c] };
  }
  function summary(S) {
    const r = { days: S.days, pop: 0, born: 0, died: 0, movedIn: 0, movedOut: 0, outside: 0, dwellings: 0, buildings: 0, built: 0, razed: 0, stages: [0, 0, 0, 0, 0, 0], ledgerErr: 0, tech: 0, road: 0 };
    let inhabited = 0;
    for (const c of S.cells) {
      r.pop += S.pop[c]; r.born += S.born[c]; r.died += S.died[c]; r.movedIn += S.mIn[c]; r.movedOut += S.mOut[c]; r.outside += S.ext[c]; r.built += S.built[c]; r.razed += S.razed[c];
      r.dwellings += dwell(S, c); for (let t = 0; t < P.tiers; t++) r.buildings += S.N[c * P.tiers + t];
      r.stages[stage(S, c)]++;
      if (S.pop[c] > 0) { inhabited++; r.tech += techOf(S.K[c]); r.road += S.road[c]; }
      const want = S.pop0[c] + S.born[c] - S.died[c] + S.mIn[c] - S.mOut[c] + S.ext[c] + (S.pop[c] - S.last[c]);
      r.ledgerErr = Math.max(r.ledgerErr, Math.abs(S.pop[c] - want) / Math.max(1, S.pop[c], S.pop0[c]));
    }
    if (inhabited) { r.tech /= inhabited; r.road /= inhabited; }
    return r;
  }
  const FIELDS = ["pop0", "last", "born", "died", "mIn", "mOut", "ext", "N", "age", "K", "road", "built", "razed"];
  function save(S) { const o = { days: S.days, acc: S.acc, ticks: S.ticks, pop: Array.from(S.pop) }; for (const f of FIELDS) o[f] = Array.from(S[f]); o.act = S.act.slice(); return JSON.stringify(o); }
  function load(S, text) { const o = JSON.parse(text); S.days = o.days; S.acc = o.acc; S.ticks = o.ticks; S.pop.set(o.pop); for (const f of FIELDS) S[f].set(o[f]); S.act = o.act.slice(); S.on.fill(0); for (const c of S.act) S.on[c] = 1; return S; }
  function hash(S) {                                  // 상태 전체의 지문(비트가 하나라도 다르면 달라진다)
    let h = 2166136261 >>> 0;
    const eat = a => { const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); for (let i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 16777619) >>> 0; } };
    eat(S.pop); for (const f of FIELDS) eat(S[f]); eat(new Float64Array([S.days, S.acc, S.ticks]));
    return h.toString(16).padStart(8, "0");
  }
  root.CIV = { techCeil, P, STAGES, create, step, tick, stage, shares, cellInfo, summary, save, load, hash, sizeTier, techOf, dwell };
})(typeof window !== "undefined" ? window : globalThis);
