(async function () {
  const $ = id => document.getElementById(id), KEY = 'txo-legs-v1', M = window.Model;
  const fmt = (x, d = 0) => (Math.abs(x) < 0.5 / 10 ** d ? 0 : x).toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d });
  const sg = (x, d = 0) => (x >= 0.5 / 10 ** d ? '+' : '') + fmt(x, d), pc = (x, d = 1) => fmt(x * 100, d) + '%';
  const cls = x => x > 0 ? 'up' : x < 0 ? 'dn' : '', arrow = x => x > 0 ? '▲' : x < 0 ? '▼' : '';
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const note = t => $('alert').innerHTML = t ? `<div class="note">${t}</div>` : '';
  let D;
  try { const q = await fetch('data.json?t=' + Date.now()); if (!q.ok) throw 0; D = await q.json(); }
  catch (e) { $('stamp').textContent = ''; note('資料載入失敗，請重新整理；如果一直失敗，代表更新程式可能出錯。'); return; }
  const label = e => { const w = /([WF])\d$/.exec(e.id); return `${+e.exp.slice(5, 7)}/${+e.exp.slice(8)} ${w ? (w[1] === 'W' ? '週三選' : '週五選') : '月選'}（${e.days} 天）`; };
  const front = D.futures[0], near = D.expiries.find(e => /^\d{6}$/.test(e.id) && e.days >= 5) || D.expiries[0];
  const EX = id => D.expiries.find(e => e.id === id);
  const close = (e, x) => e.rows.reduce((a, r) => Math.abs(r[0] - x) < Math.abs(a[0] - x) ? r : a);

  // ---- 儲存 ----
  const clean = a => (Array.isArray(a) ? a : []).slice(0, 60).filter(l => l && M.MULT[l.type]).map(l => ({
    type: l.type, side: l.side === 'S' ? 'S' : 'B', exp: String(l.exp || ''), strike: +l.strike || 0,
    qty: Math.max(1, Math.round(+l.qty) || 1), cost: Math.max(0, +l.cost || 0)
  }));
  let legs = []; try { legs = clean(JSON.parse(localStorage.getItem(KEY))); } catch (e) { }
  const commit = () => { try { localStorage.setItem(KEY, JSON.stringify(legs)); } catch (e) { } rows(); calc(); };

  // ---- 圖表共用 ----
  const tip = $('tip');
  const show = (ev, t) => {
    tip.textContent = t; tip.style.display = 'block'; const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(6, Math.min(ev.clientX + 14, innerWidth - w - 8)) + 'px';
    tip.style.top = (ev.clientY + h + 20 > innerHeight ? ev.clientY - h - 12 : ev.clientY + 14) + 'px';
  };
  const hide = () => tip.style.display = 'none';
  addEventListener('scroll', hide, { passive: true });
  const ticks = (a, b, n) => {
    const s = (b - a) / n || 1, p = 10 ** Math.floor(Math.log10(s)), q = [1, 2, 2.5, 5, 10].find(k => k * p >= s * .999) * p, o = [];
    for (let v = Math.ceil(a / q) * q; v <= b + q * 1e-9; v += q) o.push(Math.abs(v) < q * 1e-9 ? 0 : v);
    return o;
  };
  const money = v => Math.abs(v) >= 1e4 ? fmt(v / 1e4, Math.abs(v) < 1e5 && v % 1e4 ? 1 : 0) + ' 萬' : fmt(v);
  // 折線／散點圖：畫 SVG 並掛上十字線
  function plot(box, o) {
    const W = Math.max(260, $(box).clientWidth || 600), H = o.h || 260, L = o.left || 46, R = 14, T = 16, B = 30;
    const X = v => L + (v - o.x[0]) / (o.x[1] - o.x[0]) * (W - L - R), Y = v => T + (o.y[1] - v) / (o.y[1] - o.y[0]) * (H - T - B);
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.aria)}">`;
    for (const v of ticks(o.y[0], o.y[1], 5)) s += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid)"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${o.yf(v)}</text>`;
    for (const [v, t] of o.xt || ticks(o.x[0], o.x[1], W < 500 ? 4 : 8).map(v => [v, fmt(v)])) s += `<text x="${X(v)}" y="${H - 8}" text-anchor="middle">${t}</text>`;
    s += o.draw(X, Y, { W, H, L, R, T, B }) + `<line class="cx" y1="${T}" y2="${H - B}" stroke="#8a9099" visibility="hidden"/><rect class="hit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent"/></svg>`;
    $(box).innerHTML = s;
    const g = $(box).querySelector('svg'), c = g.querySelector('.cx'), hit = g.querySelector('.hit');
    hit.onpointermove = hit.onpointerdown = ev => {
      const r = g.getBoundingClientRect(), v = o.x[0] + ((ev.clientX - r.left) * W / r.width - L) / (W - L - R) * (o.x[1] - o.x[0]), [px, t] = o.tip(v);
      c.setAttribute('x1', X(px)); c.setAttribute('x2', X(px)); c.setAttribute('visibility', 'visible'); show(ev, t);
    };
    hit.onpointerleave = () => { c.setAttribute('visibility', 'hidden'); hide(); };
  }
  const path = (a, X, Y) => a.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join('');

  // ---- 頂部 ----
  const twDay = new Date(Date.now() + 8 * 36e5).toISOString().slice(0, 10), lag = (Date.parse(twDay) - Date.parse(D.date)) / 864e5;
  $('stamp').textContent = `資料日期 ${D.date}（收盤後）｜更新於 ${D.generated}`;
  if (lag > 4) note(`資料是 ${lag} 天前的。若中間沒有連假，可能是更新失敗。`);
  const hv = D.hist.map(h => h[1]), iv = hv[hv.length - 1], lo = Math.min(...hv), hi = Math.max(...hv);
  const rank = hi > lo ? (iv - lo) / (hi - lo) : .5, pctl = hv.filter(v => v < iv).length / Math.max(1, hv.length - 1);
  const lvl = rank > .6 ? '偏高' : rank < .4 ? '偏低' : '中等', dF = front.prev ? front.price - front.prev : null;
  // 價外一檔 call＋put 的權利金總和，往上下推（zone3 的勒式算法）
  const range = e => {
    const c = e.rows.find(r => r[0] >= e.F && r[1] != null), p = [...e.rows].reverse().find(r => r[0] <= e.F && r[2] != null);
    return c && p ? [p[0] - (c[1] + p[2]), c[0] + c[1] + p[2], c[0], p[0], c[1] + p[2]] : null;
  };
  const tot = k => D.expiries.reduce((a, e) => a + e.rows.reduce((b, r) => b + r[k], 0), 0), nr = range(near);
  $('tiles').innerHTML = [
    ['台指期近月結算價', fmt(front.price), dF == null ? '' : `<em class="${cls(dF)}" style="font-style:normal">${arrow(dF)} ${fmt(Math.abs(dF))}（${pc(Math.abs(dF) / front.prev, 2)}）</em>`],
    ['30 天隱含波動率', pc(iv), `近一年${lvl}（位置 ${fmt(rank * 100)} / 100）`],
    ['市場預估範圍', nr ? `${fmt(nr[0])}～${fmt(nr[1])}` : '—', `到 ${label(near)}`],
    ['未平倉 賣權／買權比', fmt(tot(6) / Math.max(1, tot(5)), 2), '大於 1 代表賣權未平倉較多']
  ].map(t => `<div class="tile"><span>${t[0]}</span><b>${t[1]}</b><span>${t[2]}</span></div>`).join('');

  // ---- 部位表 ----
  const NAME = { C: '買權 call', P: '賣權 put', TX: '大台', MTX: '小台', TMF: '微台' };
  const opts = (a, v) => a.map(([k, t]) => `<option value="${esc(k)}"${String(k) === String(v) ? ' selected' : ''}>${esc(t)}</option>`).join('');
  function rows() {
    $('legs').tBodies[0].innerHTML = legs.length ? legs.map((l, i) => {
      const op = M.isOpt(l), ex = op ? D.expiries.map(e => [e.id, label(e)]) : D.futures.map(f => [f.id, f.id.slice(0, 4) + '/' + f.id.slice(4)]);
      if (!ex.some(e => e[0] === l.exp)) ex.unshift([l.exp, l.exp + '（已到期）']);
      const e = op && EX(l.exp), ks = e ? e.rows.map(r => [r[0], fmt(r[0])]) : [];
      if (op && !ks.some(k => k[0] === l.strike)) ks.unshift([l.strike, fmt(l.strike) + '（無）']);
      const s = (k, o, n) => `<select data-i="${i}" data-k="${k}" aria-label="第 ${i + 1} 筆${n}">${o}</select>`;
      return `<tr><td>${s('type', opts(Object.entries(NAME), l.type), '商品')}</td><td>${s('side', opts([['B', '買進'], ['S', '賣出']], l.side), '買賣')}</td><td>${s('exp', opts(ex, l.exp), '到期')}</td><td>${op ? s('strike', opts(ks, l.strike), '履約價') : '—'}</td>`
        + `<td><input class="q" type="number" min="1" step="1" data-i="${i}" data-k="qty" value="${l.qty}" aria-label="第 ${i + 1} 筆口數"></td><td><input type="number" min="0" step="any" data-i="${i}" data-k="cost" value="${l.cost}" aria-label="第 ${i + 1} 筆成本"></td>`
        + `<td class="n" id="m${i}"></td><td class="n" id="p${i}"></td><td><button data-del="${i}" aria-label="刪除第 ${i + 1} 筆">✕</button></td></tr>`;
    }).join('') : '<tr><td colspan="9" class="sub" style="padding:16px 6px">還沒有部位。按「新增部位」輸入，或按「載入範例」看看效果。</td></tr>';
  }
  const mark = l => { const g = M.resolve({ ...l, cost: 0 }, D); return g ? g.mark : 0; };
  const make = (side, strike, qty) => { const l = { type: 'C', side, exp: near.id, strike, qty, cost: 0 }; l.cost = mark(l); return l; };
  $('legs').addEventListener('change', ev => {
    const t = ev.target, l = legs[t.dataset.i]; if (!l) return;
    const k = t.dataset.k, was = M.isOpt(l);
    if (k === 'qty') l.qty = Math.max(1, Math.round(+t.value) || 1);
    else if (k === 'cost') l.cost = Math.max(0, +t.value || 0);
    else if (k === 'strike') l.strike = +t.value;
    else l[k] = t.value;
    if (k === 'type' && was !== M.isOpt(l)) { const o = M.isOpt(l); l.exp = o ? near.id : front.id; l.strike = o ? close(near, near.F)[0] : 0; }
    if (k === 'exp' && M.isOpt(l) && EX(l.exp) && !EX(l.exp).rows.some(r => r[0] === l.strike)) l.strike = close(EX(l.exp), l.strike)[0];
    if (['type', 'exp', 'strike'].includes(k)) l.cost = mark(l);   // 換契約就帶入新的結算價當預設成本
    commit();
  });
  $('legs').addEventListener('click', ev => { const i = ev.target.dataset.del; if (i != null) { legs.splice(+i, 1); commit(); } });
  $('add').onclick = () => { legs.push(make('B', close(near, near.F)[0], 1)); commit(); };
  // 會清掉資料的按鈕要按兩次
  const twice = (b, t, f) => {
    let arm = 0;
    b.onclick = () => {
      if (!legs.length || Date.now() - arm < 4000) { arm = 0; b.textContent = t; f(); return; }
      arm = Date.now(); b.textContent = '會清掉現有部位，再按一次'; setTimeout(() => { b.textContent = t; }, 4000);
    };
  };
  twice($('demo'), '載入範例', () => { legs = [make('B', close(near, near.F)[0], 2), make('S', close(near, near.F * 1.05)[0], 2)]; commit(); });
  twice($('clr'), '全部清除', () => { legs = []; commit(); });
  $('exp').onclick = () => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(legs, null, 1)], { type: 'application/json' }));
    a.download = `選擇權部位_${D.date}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('imp').onclick = () => $('file').click();
  $('file').onchange = async ev => {
    const f = ev.target.files[0]; if (!f) return;
    try { const a = clean(JSON.parse(await f.text())); if (!a.length) throw 0; legs = a; note(''); commit(); }
    catch (e) { note('匯入失敗：檔案不是這個網頁匯出的部位檔。原本的部位沒有變動。'); }
    $('file').value = '';
  };

  // ---- 希臘字母、損益圖 ----
  for (const k of ['s1', 's2', 's3']) $(k).oninput = () => calc();
  function calc() {
    const res = legs.map(l => M.resolve(l, D)), G = res.filter(Boolean), bad = res.length - G.length;
    res.forEach((g, i) => {
      const v = g && (g.mark - g.cost) * g.sign * g.mult * g.qty;
      $('m' + i).textContent = g ? fmt(g.mark, g.mark % 1 ? 1 : 0) : '—'; $('p' + i).innerHTML = g ? `<span class="${cls(v)}">${sg(v)}</span>` : '無行情';
    });
    $('pay').hidden = $('greeks').hidden = !G.length;
    if (!G.length) { $('read').innerHTML = bad ? '<p class="note">部位都已到期或找不到行情，請移除或改選契約。</p>' : ''; return; }
    const b = M.book(G, 1, 0, 0, D.r), hz = M.horizon(G), T = hz == null ? 0 : hz, e = G.find(g => g.days === hz), E = e && EX(e.exp);
    const P = E ? E.F : front.price;   // 橫軸用最早到期契約的標的價，損平點才會等於實際結算價
    const dec = v => Math.abs(v) < 100 ? 1 : 0;
    $('greeks').innerHTML = [
      ['未實現損益', sg(b.pnl), '元｜以結算價計算', cls(b.pnl)],
      ['Delta 方向', sg(b.delta, dec(b.delta)), `元／點｜約 ${sg(b.delta / 50, 1)} 口小台`],
      ['Gamma 加速度', sg(b.gamma * 100, dec(b.gamma * 100)), '指數每漲 100 點，Delta 的變化'],
      ['Theta 時間', sg(b.theta, dec(b.theta)), '元｜每過一天'],
      ['Vega 波動率', sg(b.vega, dec(b.vega)), '元｜隱含波動率每升 1 個百分點']
    ].map(g => `<div class="g"><small>${g[0]}</small><b class="${g[3] || ''}">${g[1]}</b><small>${g[2]}</small></div>`).join('');
    const r = [];
    if (bad) r.push(`有 ${bad} 筆已到期或沒有行情，<b>沒有算進來</b>。`);
    r.push(Math.abs(b.delta) < 5 ? '方向接近中性，指數小漲小跌影響不大。' : `指數<b>${b.delta > 0 ? '上漲' : '下跌'}</b>對你有利。`);
    if (E) {
      r.push(Math.abs(b.gamma * 100) < .5 ? 'Gamma 接近零：目前對行情跳動的快慢不敏感，離開現價後會改變。' : b.gamma > 0 ? 'Gamma 為正：行情走得越遠越有利，代價通常是時間耗損。' : 'Gamma 為負：怕行情大幅跳動，走得越遠虧得越快。');
      r.push(`時間經過對你<b>${b.theta >= 0 ? '有利' : '不利'}</b>；波動率<b>${b.vega >= 0 ? '上升' : '下降'}</b>對你有利。`);
      if (b.vega < 0 && rank < .4) r.push('⚠ 波動率在近一年低檔，你的部位卻怕波動率上升。zone3 提醒過：低波動時賣選擇權要特別小心。');
      if (b.vega > 0 && rank > .6) r.push('⚠ 波動率在近一年高檔，你的部位怕波動率回落，看對方向也可能少賺。');
    }
    if (M.tails(G).up < 0) r.push('⚠ <b>上漲時虧損沒有上限</b>，留意保證金追繳。');
    $('read').innerHTML = '<ul>' + r.map(x => `<li>${x}</li>`).join('') + '</ul>';

    const s3 = $('s3'); s3.max = Math.max(T, 1); s3.disabled = !T; if (+s3.value > T) s3.value = T;
    const dx = +$('s1').value / 100, dv = +$('s2').value / 100, t = +s3.value, multi = G.some(g => g.K && g.days > hz);
    $('o1').textContent = `${sg(dx * 100, 1)}%（${fmt(P * (1 + dx))}）`; $('o2').textContent = `${sg(dv * 100)} 個百分點`; $('o3').textContent = `${t} 天`;
    $('paysub').textContent = !E ? '橫軸是台指期近月價格。' : `橫軸是指數價位（以 ${label(E)} 契約推算的期貨價為準）；到期線算到這個契約結算${multi ? '，較晚到期的部位以當時的模型價估算' : ''}。`;
    $('lg1').textContent = E ? '到期損益' : '損益';
    const sc = M.book(G, 1 + dx, dv, t, D.r), A = [], S = [], xs = [];
    const w = Math.max(.08, Math.min(.35, 2.2 * (E ? E.atm : iv) * Math.sqrt((T || 20) / 365)), Math.abs(dx) + .02);
    for (let i = 0; i <= 240; i++) xs.push(1 - w + 2 * w * i / 240);
    for (const g of G) if (g.K) { const k = g.K / g.F; if (k > 1 - w && k < 1 + w) xs.push(k); }
    xs.sort((a, b) => a - b);
    for (const x of xs) { A.push([x * P, M.book(G, x, 0, T, D.r).pnl]); S.push([x * P, M.book(G, x, dv, t, D.r).pnl]); }
    const be = M.breakevens(G, T, D.r, .4, 1.8), wp = E ? M.winProb(G, E.atm, D.r) : null, up = M.tails(G).up;
    const ends = [.0001, ...G.filter(g => g.K).map(g => g.K / g.F)].map(x => M.book(G, x, 0, T, D.r).pnl), top = Math.max(...ends), bot = Math.min(...ends);
    const most = multi ? ['看圖（跨月部位）', '看圖（跨月部位）'] : [up > 0 ? '沒有上限' : top > 0 ? fmt(top) + ' 元' : '無法獲利', up < 0 ? '沒有上限' : bot < 0 ? fmt(-bot) + ' 元' : '不會虧損'];
    $('facts').innerHTML = `<span>情境損益 <b class="${cls(sc.pnl)}">${sg(sc.pnl)} 元</b></span><span>損平點 <b>${be.length ? be.map(x => fmt(x * P)).join('、') : '無'}</b></span>`
      + (wp == null ? '' : `<span>到期獲利機率（模型） <b>${pc(wp, 0)}</b></span>`) + `<span>最大獲利 <b>${most[0]}</b></span><span>最大虧損 <b>${most[1]}</b></span>`;
    const ys = [0, ...A.map(p => p[1]), ...S.map(p => p[1])], pad = (Math.max(...ys) - Math.min(...ys)) * .08 || 1;
    plot('cpay', {
      h: 320, left: 66, x: [P * (1 - w), P * (1 + w)], y: [Math.min(...ys) - pad, Math.max(...ys) + pad], yf: money, aria: '部位損益圖',
      draw: (X, Y, o) => {
        const z = Y(0), area = `M${X(A[0][0])},${z}` + path(A, X, Y).replace('M', 'L') + `L${X(A[A.length - 1][0])},${z}Z`;
        return `<defs><clipPath id="u"><rect x="0" y="0" width="${o.W}" height="${z}"/></clipPath><clipPath id="d"><rect x="0" y="${z}" width="${o.W}" height="${o.H}"/></clipPath></defs><path d="${area}" fill="var(--gain)" clip-path="url(#u)"/><path d="${area}" fill="var(--loss)" clip-path="url(#d)"/>`
          + `<line x1="${o.L}" x2="${o.W - o.R}" y1="${z}" y2="${z}" stroke="#8a9099"/><line x1="${X(P)}" x2="${X(P)}" y1="${o.T}" y2="${o.H - o.B}" stroke="#8a9099" stroke-dasharray="4 4"/><text x="${X(P) + 5}" y="${o.T + 10}">目前 ${fmt(P)}</text>`
          + `<path d="${path(A, X, Y)}" fill="none" stroke="var(--main)" stroke-width="2"/><path d="${path(S, X, Y)}" fill="none" stroke="var(--scn)" stroke-width="2"/>`
          + be.map(x => x * P).filter(v => v > P * (1 - w) && v < P * (1 + w)).map(v => `<circle cx="${X(v)}" cy="${z}" r="5" fill="var(--main)" stroke="var(--card)" stroke-width="2"/>`).join('')
          + `<circle cx="${X(P * (1 + dx))}" cy="${Y(sc.pnl)}" r="5" fill="var(--scn)" stroke="var(--card)" stroke-width="2"/>`;
      },
      tip: v => { const x = v / P; return [v, `指數 ${fmt(v)}（${sg((x - 1) * 100, 1)}%）\n${E ? '到期損益' : '損益'} ${sg(M.book(G, x, 0, T, D.r).pnl)} 元\n情境損益 ${sg(M.book(G, x, dv, t, D.r).pnl)} 元`]; }
    });
  }

  // ---- 波動率歷史 ----
  function hist() {
    $('ivr').innerHTML = `<div class="facts" style="margin-top:8px"><span>目前 <b>${pc(iv)}</b></span><span>判斷 <b>${lvl}</b></span><span>比近一年 <b>${fmt(pctl * 100)}%</b> 的日子高</span></div><div class="meter"><i style="left:calc(${(rank * 100).toFixed(1)}% - 2px)"></i></div><div class="ends"><span>最低 ${pc(lo)}</span><span>位置 ${fmt(rank * 100)} / 100</span><span>最高 ${pc(hi)}</span></div>`;
    const A = D.hist.map((h, i) => [i, h[1] * 100]), n = A.length, xt = [], step = $('chist').clientWidth < 440 ? 3 : 2; let m = D.hist[0][0].slice(0, 7), c = 0;
    D.hist.forEach((h, i) => { const q = h[0].slice(0, 7); if (q !== m) { m = q; if (c++ % step === 0 && i < n - 4) xt.push([i, +q.slice(5) + ' 月']); } });
    plot('chist', {
      h: 200, x: [0, Math.max(1, n - 1)], y: [Math.max(0, lo * 100 - 4), hi * 100 + 4], yf: v => fmt(v) + '%', xt, aria: '30 天隱含波動率近一年走勢',
      draw: (X, Y) => `<path d="${path(A, X, Y)}" fill="none" stroke="var(--main)" stroke-width="2" stroke-linejoin="round"/><circle cx="${X(n - 1)}" cy="${Y(iv * 100)}" r="5" fill="var(--main)" stroke="var(--card)" stroke-width="2"/>`,
      tip: v => { const i = Math.max(0, Math.min(n - 1, Math.round(v))); return [i, `${D.hist[i][0]}\n隱含波動率 ${pc(D.hist[i][1])}`]; }
    });
  }

  // ---- 選定契約：微笑曲線、未平倉牆、報價表 ----
  $('sel').innerHTML = opts(D.expiries.map(e => [e.id, label(e)]), near.id); $('sel').onchange = contract;
  function contract() {
    const e = EX($('sel').value), sd = e.atm * Math.sqrt(e.days / 365), F = e.F;
    $('selsub').textContent = `推算期貨價 ${fmt(F)}｜價平隱含波動率 ${pc(e.atm)}`;
    const pts = e.rows.filter(r => r[4] && Math.abs(Math.log(r[0] / F)) < Math.max(.06, 2.5 * sd)).map(r => [r[0], r[3] * 100, (r[0] >= F ? r[9] : r[10]) > 0]);
    const ys = pts.map(p => p[1]), q = [Math.min(...ys), Math.max(...ys)], pad = Math.max(1, (q[1] - q[0]) * .1), x0 = pts[0][0], x1 = pts[pts.length - 1][0];
    plot('csmile', {
      h: 290, x: [x0, x1], y: [q[0] - pad, q[1] + pad], yf: v => fmt(v, v % 1 ? 1 : 0) + '%', aria: '各履約價隱含波動率', xt: ticks(x0, x1, $('csmile').clientWidth < 440 ? 3 : 5).map(v => [v, fmt(v)]),
      draw: (X, Y, o) => `<line x1="${X(F)}" x2="${X(F)}" y1="${o.T}" y2="${o.H - o.B}" stroke="#8a9099" stroke-dasharray="4 4"/><text x="${X(F) + 5}" y="${o.T + 10}">價平</text><path d="${path(pts, X, Y)}" fill="none" stroke="var(--main)" stroke-width="1.5" opacity=".45"/>`
        + pts.map(p => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="3.5" fill="${p[2] ? 'var(--main)' : 'var(--card)'}" stroke="var(--main)" stroke-width="1.5"/>`).join(''),
      tip: v => { const p = pts.reduce((a, b) => Math.abs(b[0] - v) < Math.abs(a[0] - v) ? b : a); return [p[0], `履約價 ${fmt(p[0])}\n隱含波動率 ${fmt(p[1], 1)}%${p[2] ? '' : '\n當天沒成交'}`]; }
    });
    // 檔數太多就合併成較大的間距
    const span = Math.max(.05, Math.min(.2, 1.8 * sd)), all = e.rows.filter(r => Math.abs(r[0] / F - 1) <= span), wd = all[all.length - 1][0] - all[0][0];
    const g = [100, 200, 500, 1000].find(x => wd / x <= 34) || 1000, bk = new Map();
    for (const r of all) { const k = Math.round(r[0] / g) * g, b = bk.get(k) || [k, 0, 0, 0, 0]; b[1] += r[5]; b[2] += r[6]; b[3] += r[7] || 0; b[4] += r[8] || 0; bk.set(k, b); }
    const B = [...bk.values()].sort((a, b) => b[0] - a[0]), mx = Math.max(1, ...B.map(b => Math.max(b[1], b[2]))), tc = Math.max(...B.map(b => b[1])), tp = Math.max(...B.map(b => b[2]));
    const W = Math.max(260, $('coi').clientWidth), rh = 21, mid = W / 2, half = mid - 84; let drawn = false;
    let s = `<svg viewBox="0 0 ${W} ${B.length * rh + 8}" role="img" aria-label="各履約價未平倉量">`;
    B.forEach((b, i) => {
      const y = i * rh + 4, wc = b[1] / mx * half, wp = b[2] / mx * half, bar = (x, w, f) => w < .5 ? '' : `<rect x="${x}" y="${y + 2}" width="${w}" height="${rh - 5}" rx="3" fill="${f}"/>`;
      if (!drawn && b[0] < F) { drawn = true; s += `<line x1="0" x2="${W}" y1="${y - .5}" y2="${y - .5}" stroke="#8a9099" stroke-dasharray="4 4"/><text x="${W}" y="${y - 5}" text-anchor="end">目前 ${fmt(F)}</text>`; }
      s += bar(mid - 34 - wp, wp, 'var(--put)') + bar(mid + 34, wc, 'var(--call)') + `<text class="lab" x="${mid}" y="${y + 15}" text-anchor="middle">${fmt(b[0])}</text>`
        + (b[2] && b[2] === tp ? `<text class="lab" x="${mid - 40 - wp}" y="${y + 15}" text-anchor="end">${fmt(b[2])}</text>` : '') + (b[1] && b[1] === tc ? `<text class="lab" x="${mid + 40 + wc}" y="${y + 15}">${fmt(b[1])}</text>` : '')
        + `<rect data-b="${i}" x="0" y="${y}" width="${W}" height="${rh}" fill="transparent"/>`;
    });
    $('coi').innerHTML = s + '</svg>';
    $('coi').onpointermove = $('coi').onpointerdown = ev => { const b = B[ev.target.dataset.b]; b ? show(ev, `履約價 ${fmt(b[0])}${g > 100 ? ` 附近（每 ${g} 點合併）` : ''}\n買權 ${fmt(b[1])} 口（增減 ${sg(b[3])}）\n賣權 ${fmt(b[2])} 口（增減 ${sg(b[4])}）`) : hide(); };
    $('coi').onpointerleave = hide;
    const z = [0, 0, 0, 0, 0, 0, 0], C = all.filter(r => r[0] >= F).reduce((a, r) => r[5] > a[5] ? r : a, z), U = all.filter(r => r[0] <= F).reduce((a, r) => r[6] > a[6] ? r : a, z), rg = range(e);
    $('wall').innerHTML = `<span>圖中最大壓力 <b>${C[5] ? fmt(C[0]) : '—'}</b></span><span>圖中最大支撐 <b>${U[6] ? fmt(U[0]) : '—'}</b></span>`
      + (rg ? `<span>市場預估範圍 <b>${fmt(rg[0])}～${fmt(rg[1])}</b> <span class="sub">（${fmt(rg[2])} call ＋ ${fmt(rg[3])} put ＝ ${fmt(rg[4])} 點）</span></span>` : '') + (g > 100 ? `<span class="sub">圖上每 ${g} 點合併一格</span>` : '');
    const f = v => v == null ? '—' : fmt(v, v % 1 ? 1 : 0), ch = v => v == null ? '—' : sg(v);
    $('chain').innerHTML = '<thead><tr>' + ['履約價', 'call 結算', 'call 未平倉', '增減', 'put 結算', 'put 未平倉', '增減', '隱含波動率'].map(h => `<th class="n">${h}</th>`).join('') + '</tr></thead><tbody>'
      + e.rows.map(r => '<tr>' + [`<b>${fmt(r[0])}</b>`, f(r[1]), fmt(r[5]), ch(r[7]), f(r[2]), fmt(r[6]), ch(r[8]), pc(r[3]) + (r[4] ? '' : '*')].map(v => `<td class="n">${v}</td>`).join('') + '</tr>').join('') + '</tbody>';
  }
  $('foot').textContent = '資料來源：臺灣期貨交易所。' + (D.check ? `計算核對：與期交所公布的 ${fmt(D.check.n)} 檔 Delta 比較，差距中位數 ${D.check.median}、最大 ${D.check.max}。` : '本次沒有取得期交所 Delta 可供核對。') + '報價表中標 * 的波動率是由鄰近履約價內插。';
  const draw = () => { calc(); hist(); contract(); };
  rows(); draw();
  let rt, lw = innerWidth; addEventListener('resize', () => { if (innerWidth === lw) return; lw = innerWidth; clearTimeout(rt); rt = setTimeout(draw, 150); });
})();
