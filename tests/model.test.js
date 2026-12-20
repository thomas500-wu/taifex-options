const test = require('node:test'), assert = require('node:assert'), M = require('../site/model.js');
const near = (a, b, e) => assert.ok(Math.abs(a - b) <= e, `${a} 與 ${b} 相差超過 ${e}`);
const A = [true, 38750, 39500, 33 / 365, 0.42, 0.015];
test('常態分布', () => { near(M.N(0), .5, 1e-12); near(M.N(1.96), .9750021048517795, 1e-12); near(M.N(-3), .0013498980316301, 1e-12); });
test('希臘字母與數值微分一致', () => {
  for (const c of [true, false]) {
    const f = (F, T, v) => M.bs(c, F, A[2], T, v, A[5]).price, g = M.bs(c, ...A.slice(1)), [, F, , T, v] = A;
    near(g.delta, (f(F + 1, T, v) - f(F - 1, T, v)) / 2, 1e-6);
    near(g.gamma, f(F + 1, T, v) - 2 * f(F, T, v) + f(F - 1, T, v), 1e-6);
    near(g.vega, (f(F, T, v + 1e-5) - f(F, T, v - 1e-5)) / 2e-5 / 100, 1e-4);
    near(g.theta, (f(F, T - 1e-6, v) - f(F, T + 1e-6, v)) / 2e-6 / 365, 1e-4);
  }
});
test('zone3 與 shawsa 的例子：call theta 應為 -3.466，不是 -3.236', () => {
  // 原例為現貨版 BS；F = S·e^{rT} 換算後，現貨 theta = 期貨版 theta 再補上遠期價隨時間下降的 delta 項
  const r = .02, T = 31 / 365, F = 5000 * Math.exp(r * T), g = M.bs(true, F, 5100, T, .36, r);
  near(g.price, 168.549, 1e-3); near(g.theta - g.delta * F * r / 365, -3.4658, 1e-3);
});
const data = { r: .015, futures: [{ id: '202701', price: 4725 }], expiries: [{ id: 'W', days: 30, F: 4725, atm: .2, rows: [] }] };
for (const K of [4600, 4700, 4725, 4800]) data.expiries[0].rows.push([K, +M.bs(true, 4725, K, 30 / 365, .2, .015).price.toFixed(1), +M.bs(false, 4725, K, 30 / 365, .2, .015).price.toFixed(1), .2, 1]);
const leg = (type, side, strike, qty, cost, exp = 'W') => M.resolve({ type, side, strike, qty, cost, exp }, data);
test('損益、乘數與損平點', () => {
  const L = [leg('C', 'B', 4700, 2, 100)];
  near(M.book(L, 5000 / 4725, 0, 30, .015).pnl, (300 - 100) * 50 * 2, 1e-6);
  near(M.breakevens(L, 30, .015, .8, 1.2)[0] * 4725, 4800, .01);
  near(M.book(L, 1, 0, 0, .015).pnl, (L[0].mark - 100) * 100, 1e-6);
  near(M.book([leg('TX', 'S', 0, 1, 4800, '202701')], 1, 0, 0, .015).pnl, 75 * 200, 1e-6);
});
test('zone3 的賣跨式例子：4550～4900 勝率約 48%', () => {
  const L = [leg('C', 'S', 4725, 1, 87.5), leg('P', 'S', 4725, 1, 87.5)];
  near(M.winProb(L, .2, .015), .4819, .005);
});
test('找不到契約回傳 null；裸賣買權上檔無限虧損', () => {
  assert.equal(leg('C', 'B', 9999, 1, 1), null); assert.ok(M.tails([leg('C', 'S', 4800, 1, 10)]).up < 0);
});
