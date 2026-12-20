// 計算核心：瀏覽器與 node 測試共用
(function (root) {
  const MULT = { C: 50, P: 50, TX: 200, MTX: 50, TMF: 10 };
  // 標準常態累積分布（Hart/West 演算法，誤差約 1e-15）
  function N(x) {
    const a = Math.abs(x); let c;
    if (a > 37) c = 0;
    else {
      const e = Math.exp(-a * a / 2);
      if (a < 7.07106781186547) {
        let b = 3.52624965998911e-2 * a + 0.700383064443688;
        b = b * a + 6.37396220353165; b = b * a + 33.912866078383; b = b * a + 112.079291497871;
        b = b * a + 221.213596169931; b = b * a + 220.206867912376; c = e * b;
        b = 8.83883476483184e-2 * a + 1.75566716318264; b = b * a + 16.064177579207;
        b = b * a + 86.7807322029461; b = b * a + 296.564248779674; b = b * a + 637.333633378831;
        b = b * a + 793.826512519948; b = b * a + 440.413735824752; c /= b;
      } else {
        let b = a + 0.65; b = a + 4 / b; b = a + 3 / b; b = a + 2 / b; b = a + 1 / b;
        c = e / b / 2.506628274631;
      }
    }
    return x > 0 ? 1 - c : c;
  }
  const pdf = x => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
  // Black-76。T 以年計；theta 為每一日曆天、vega 為波動率 1 個百分點
  function bs(call, F, K, T, v, r) {
    if (T <= 1e-9) {
      const p = Math.max(call ? F - K : K - F, 0);
      return { price: p, delta: p > 0 ? (call ? 1 : -1) : 0, gamma: 0, theta: 0, vega: 0 };
    }
    const q = Math.sqrt(T), s = v * q, d1 = Math.log(F / K) / s + s / 2, d2 = d1 - s, D = Math.exp(-r * T);
    const price = call ? D * (F * N(d1) - K * N(d2)) : D * (K * N(-d2) - F * N(-d1));
    return {
      price, delta: D * (call ? N(d1) : N(d1) - 1), gamma: D * pdf(d1) / (F * s),
      theta: (r * price - D * F * pdf(d1) * v / (2 * q)) / 365, vega: D * F * pdf(d1) * q / 100
    };
  }
  const isOpt = l => l.type === 'C' || l.type === 'P';
  // 把使用者輸入的一筆部位對上行情；對不到回傳 null
  function resolve(l, data) {
    const sign = l.side === 'S' ? -1 : 1;
    if (!isOpt(l)) {
      const f = data.futures.find(x => x.id === l.exp);
      return f ? { ...l, sign, mult: MULT[l.type], mark: f.price, F: f.price } : null;
    }
    const e = data.expiries.find(x => x.id === l.exp); if (!e) return null;
    const row = e.rows.find(x => x[0] === +l.strike); if (!row) return null;
    const mark = row[l.type === 'C' ? 1 : 2]; if (mark == null) return null;
    const T = e.days / 365, base = bs(l.type === 'C', e.F, row[0], T, row[3], data.r).price;
    return { ...l, sign, mult: 50, mark, F: e.F, K: row[0], days: e.days, iv: row[3], off: mark - base };
  }
  // 單口價值：x = 指數相對變動倍數、dv = 波動率變動（小數）、t = 經過天數
  function value(g, x, dv, t, r) {
    if (g.K == null) return { price: g.F * x, delta: 1, gamma: 0, theta: 0, vega: 0 };
    const left = Math.max(g.days - t, 0);
    const o = bs(g.type === 'C', g.F * x, g.K, left / 365, Math.max(g.iv + dv, 0.01), r);
    // 結算價與模型的小差距，隨剩餘時間遞減，到期歸零
    return { ...o, price: Math.max(o.price + g.off * left / g.days, 0) };
  }
  // 整組部位：損益與希臘字母（皆為新台幣；delta = 指數每動 1 點）
  function book(legs, x, dv, t, r) {
    const s = { pnl: 0, delta: 0, gamma: 0, theta: 0, vega: 0 };
    for (const g of legs) {
      const v = value(g, x, dv, t, r), m = g.sign * g.mult * g.qty;
      s.pnl += (v.price - g.cost) * m;
      for (const k of ['delta', 'gamma', 'theta', 'vega']) s[k] += v[k] * m;
    }
    return s;
  }
  const horizon = legs => { const d = legs.filter(g => g.K != null).map(g => g.days); return d.length ? Math.min(...d) : null; };
  // 到第一個到期日的獲利機率：對數常態、以該到期日價平波動率
  function winProb(legs, iv, r) {
    const t = horizon(legs); if (t == null) return null;
    const s = iv * Math.sqrt(t / 365), n = 1200; let p = 0;
    for (let i = 0; i < n; i++) {
      const a = -6 + 12 * i / n, b = a + 12 / n, z = (a + b) / 2;
      if (book(legs, Math.exp(s * z - s * s / 2), 0, t, r).pnl > 0) p += N(b) - N(a);
    }
    return p;
  }
  // 損平點：回傳指數倍數
  function breakevens(legs, t, r, lo, hi) {
    const out = [], n = 2000, f = x => book(legs, x, 0, t, r).pnl;
    let a = lo, fa = f(a);
    for (let i = 1; i <= n; i++) {
      const b = lo + (hi - lo) * i / n, fb = f(b);
      if ((fa < 0) !== (fb < 0)) {
        let u = a, w = b;
        for (let j = 0; j < 40; j++) { const m = (u + w) / 2; if ((f(m) < 0) === (fa < 0)) u = m; else w = m; }
        out.push((u + w) / 2);
      }
      a = b; fa = fb;
    }
    return out;
  }
  // 到期後無限延伸的損益斜率，用來判斷最大獲利／虧損是否有上限
  function tails(legs) {
    let up = 0;
    for (const g of legs) if (g.K == null || g.type === 'C') up += g.sign * g.mult * g.qty;
    return { up };
  }
  const M = { MULT, N, bs, isOpt, resolve, value, book, horizon, winProb, breakevens, tails };
  if (typeof module !== 'undefined') module.exports = M; else root.Model = M;
})(this);
