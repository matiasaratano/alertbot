import test from 'node:test';
import assert from 'node:assert/strict';
import { rsiWilder, crossEvents, findPivots, waveTrend } from './indicators.mjs';
import { divergenceEvents, buildSignals, pendingEvents, deliverEvents, signalMessage, groupedMessages, weeklySummary, trendSentence, priority, score } from './signals.mjs';
import { scanMarkets, pruneState } from './scan.mjs';
import { aggregateCryptoWeeks, fetchTwelveDataSeries, normalizeCandles } from './data-sources.mjs';
import { latestCryptoClose, latestStockClose, stockBarTimes, stockWeekTimes } from './market-calendar.mjs';
import { sendTelegram, createTelegramSender } from './telegram.mjs';
import { TF_MS, isQuietHour } from './config.mjs';

const DAY = TF_MS['1d'];
const NOW = Date.parse('2026-11-21T00:30:00Z');
const LAST_CLOSE = Date.parse('2026-11-21T00:00:00Z');
function candles(close, tf = '1d', lastClose = LAST_CLOSE) {
  const n = close.length, ms = TF_MS[tf];
  return {
    close, high: close.map(x => x + 1), low: close.map(x => x - 1),
    closeTime: close.map((_, i) => lastClose - (n - 1 - i) * ms),
    openTime: close.map((_, i) => lastClose - (n - i) * ms),
  };
}
// Lateral, caída sostenida y rebote final: RSI baja de 30 y de 20, y en la última vela vuelve sobre 30.
const decline = () => { const c = []; for (let i = 0; i < 20; i++) c.push(100 + (i % 2)); for (let i = 0; i < 25; i++) c.push(c.at(-1) - 1); return c; };
const rebound = () => { const c = decline(); c.push(c.at(-1) + 12); return c; };

test('Wilder RSI matches reference seed and first smoothing step', () => {
  const r = rsiWilder([1, 2, 1, 2, 3], 2);
  assert.equal(r[2], 50);
  assert.ok(Math.abs(r[3] - 75) < 1e-9);
  assert.ok(Math.abs(r[4] - 87.5) < 1e-9);
});
test('crosses follow Pine boundaries', () => {
  const { crossover, crossunder } = crossEvents([29, 30, 31, 30, 29], 30);
  assert.deepEqual(crossover, [false, false, true, false, false]);
  assert.deepEqual(crossunder, [false, false, false, false, true]);
});
test('pivot only exists after right-hand confirmation bars', () => {
  assert.deepEqual(findPivots([5, 4, 1, 4], 2, 2).lows, []);
  assert.deepEqual(findPivots([5, 4, 1, 4, 5], 2, 2).lows, [{ idx: 2, value: 1 }]);
});

test('signals: extreme entry on the way down and oversold exit on rebound', () => {
  const { events } = buildSignals(candles(rebound()));
  const kinds = events.map(e => e.signal);
  assert.ok(kinds.includes('rsi_extreme_low'));
  const last = events.at(-1);
  assert.equal(last.signal, 'rsi_buy');
  assert.equal(last.idx, 45);
  assert.ok(last.previousRsi <= 30 && last.rsi > 30);
  assert.deepEqual(Object.keys(last.emas), [], 'sin 50/200 velas no hay medias');
  // Mirror: subida sostenida da sobrecompra extrema y luego salida bajo 70.
  const up = rebound().map(x => 200 - x);
  const bear = buildSignals(candles(up)).events;
  assert.ok(bear.some(e => e.signal === 'rsi_extreme_high'));
  assert.equal(bear.at(-1).signal, 'rsi_sell');
});
test('signals are causal: adding a future bar does not change past events', () => {
  const base = candles(rebound());
  const more = candles([...rebound(), rebound().at(-1) + 1], '1d', LAST_CLOSE + DAY);
  const strip = e => ({ ...e, confirmedTime: 0, divergence: undefined });
  assert.deepEqual(buildSignals(more).events.filter(e => e.idx <= 45).map(strip), buildSignals(base).events.map(strip));
});
test('bullish RSI divergence is attached to the oversold exit', () => {
  // Caída fuerte a un mínimo, rebote, caída suave a un mínimo más bajo (RSI más alto), rebote.
  const c = [];
  for (let i = 0; i < 20; i++) c.push(100 + (i % 2));
  for (let i = 0; i < 10; i++) c.push(c.at(-1) - 3);
  for (let i = 0; i < 8; i++) c.push(c.at(-1) + 2);
  for (let i = 0; i < 10; i++) c.push(c.at(-1) - 1.8);
  for (let i = 0; i < 10; i++) c.push(c.at(-1) + 2);
  const { events } = buildSignals(candles(c));
  assert.deepEqual(events.map(e => [e.signal, e.idx, Boolean(e.divergence)]),
    [['rsi_extreme_low', 25, false], ['rsi_buy', 33, false], ['rsi_buy', 48, true]]);
  const div = events.at(-1).divergence, t = candles(c).openTime;
  assert.deepEqual([div.prevTime, div.pivotTime], [t[29], t[47]]);
  const strong = signalMessage('NVDA', '1d', events.at(-1), NOW);
  assert.match(strong, /^🔥 <b>8\/10<\/b> · <b>NVDA<\/b> · diario · sale de sobreventa/);
  assert.match(strong, /⭐ Señal fuerte: divergencia alcista/);
});

test('dedup, expiry and retry of unsent events', async () => {
  const max = 3 * DAY, state = {};
  const events = [{ signal: 'rsi_buy', confirmedTime: NOW - DAY }, { signal: 'rsi_buy', confirmedTime: NOW - 1000 },
    { signal: 'rsi_sell', confirmedTime: NOW - max - 1 }, { signal: 'rsi_sell', confirmedTime: NOW + 1 }];
  assert.deepEqual(pendingEvents(state, 'BTCUSD', '1d', events, NOW, max), events.slice(0, 2));
  await assert.rejects(deliverEvents(state, 'BTCUSD', '1d', events.slice(0, 2), async e => { if (e === events[1]) throw Error('offline'); }, () => {}));
  assert.deepEqual(pendingEvents(state, 'BTCUSD', '1d', events, NOW, max), [events[1]]);
});

test('message: Spanish labels, chart link and recovered notice', () => {
  const e = { signal: 'rsi_extreme_low', level: 20, previousRsi: 21.2, rsi: 18.4, price: 12.5, emas: { 50: { pct: -8.4, rising: false }, 200: { pct: -16.7, rising: false } }, confirmedTime: NOW - 30 * 3600000 };
  const text = signalMessage('NU', '1d', e, NOW);
  assert.equal(text.split('\n').length, 5);
  assert.match(text, /^🔵 <b>2\/10<\/b> · <b>NU<\/b> · diario · en observación · sobreventa extrema \(RSI 18\.4\)$/m);
  assert.match(text, /^👀 Suele seguir cayendo/m);
  assert.match(text, /^Tendencia bajista: 17% debajo de la EMA200, que sigue bajando\.$/m);
  assert.match(text, /^Cierre \d\d\/\d\d · 12\.50 USD · 🕒 hace 30 h/m);
  assert.match(text, /symbol=NU&interval=D/);
  assert.match(signalMessage('BTCUSD', '1w', { ...e, confirmedTime: NOW }, NOW), /KRAKEN%3ABTCUSD&interval=W/);
  assert.doesNotMatch(signalMessage('BTCUSD', '1w', { ...e, confirmedTime: NOW }, NOW), /🕒/);
});

test('priority and score follow the historical study', () => {
  const up = { 200: { pct: 5, rising: true } }, down = { 200: { pct: -5, rising: false } };
  const star = { divergence: {} }, recentDivergence = { signal: 'div_mom_bull', confirmedTime: NOW - 3 * DAY };
  const s = (tf, signal, emas, extra = {}) => score(tf, { signal, emas, ...extra });
  assert.deepEqual([
    s('1d', 'rsi_buy', up, star), s('1d', 'rsi_buy', down, star), s('1d', 'rsi_buy', down, { recentDivergence }),
    s('1w', 'rsi_buy', up, star), s('1w', 'rsi_buy', up), s('1w', 'rsi_buy', down), s('1w', 'rsi_buy', {}),
    s('1d', 'rsi_buy', up), s('1d', 'rsi_buy', down), s('1w', 'rsi_extreme_low', up),
    s('1d', 'rsi_extreme_low', up), s('1d', 'rsi_sell', up),
  ], [8, 8, 6, 5, 4, 4, 4, 4, 3, 3, 2, 1]);
  assert.equal(s('1d', 'rsi_buy', down, { recentDivergence, crypto: true }), 3);
  const p = (tf, signal, extra = {}) => priority(tf, { signal, emas: up, ...extra });
  assert.equal(p('1d', 'rsi_buy', star), 'strong');
  assert.equal(p('1w', 'rsi_buy'), 'normal');
  assert.equal(p('1d', 'rsi_extreme_low', star), 'watch');
  assert.equal(p('1w', 'rsi_sell'), 'summary');
  assert.equal(p('1d', 'rsi_extreme_high'), 'summary');
  const base = { signal: 'rsi_buy', rsi: 31, price: 20, emas: down, confirmedTime: NOW };
  assert.doesNotMatch(signalMessage('INTC', '1w', base, NOW), /siguieron cayendo|⚠️/);
  assert.match(signalMessage('INTC', '1d', { ...base, recentDivergence }, NOW),
    /^🟢 <b>6\/10<\/b>[^]*〽️ Llega después de una divergencia de momentum alcista \(\d\d\/\d\d\)\./);
});
test('oversold exit remembers a recent standalone divergence, without looking ahead', () => {
  let seed = 11, x = 100; const c = [];
  for (let i = 0; i < 3000; i++) { seed = seed * 16807 % 2147483647; x *= 1 + (seed / 2147483647 - 0.5) * 0.06; c.push(x); }
  const series = candles(c), { events } = buildSignals(series);
  const buys = events.filter(e => e.signal === 'rsi_buy');
  const linked = buys.filter(e => e.recentDivergence);
  assert.ok(linked.length > 0 && linked.length < buys.length);
  for (const e of linked) {
    const age = e.confirmedTime - e.recentDivergence.confirmedTime;
    assert.ok(!e.divergence && age > 0 && age <= 15 * DAY);
  }
  const e = linked[0], cut = Object.fromEntries(Object.entries(series).map(([k, v]) => [k, v.slice(0, e.idx + 1)]));
  assert.deepEqual(buildSignals(cut).events.find(v => v.signal === 'rsi_buy' && v.idx === e.idx).recentDivergence, e.recentDivergence);
});

test('EMA context distinguishes a pullback in an uptrend from a reclaim in a downtrend', () => {
  assert.equal(trendSentence({ 50: { pct: -4 }, 200: { pct: 1.2, rising: true } }), '📍 Corrige hasta la EMA200 dentro de una tendencia alcista.');
  assert.equal(trendSentence({ 200: { pct: 1, rising: false } }), '📍 Está recuperando la EMA200, que todavía baja.');
  assert.equal(trendSentence({ 200: { pct: -12, rising: true } }), 'Corrección profunda: 12% debajo de la EMA200, que todavía sube.');
  assert.equal(trendSentence({ 200: { pct: 9, rising: false } }), 'Superó la EMA200 bajista por 9%: posible cambio de tendencia.');
  assert.equal(trendSentence({ 50: { pct: -6.3 } }), '6% debajo de la EMA50 (no hay historial para la EMA200).');
  assert.equal(trendSentence({}), undefined);
  // Con 250 velas en subida se calculan ambas medias y la pendiente.
  const up = buildSignals(candles(Array.from({ length: 250 }, (_, i) => 100 + i + (i % 3)))).lastEmas;
  assert.ok(up[50].pct > 0 && up[200].pct > 0 && up[200].rising === true);
});

test('weekly summary lists recent alerts and zones, skipping stale values', () => {
  const state = {
    'rsi:NVDA:1d:rsi_buy': NOW - 2 * DAY, 'rsi:AAPL:1d:rsi_sell': NOW - 9 * DAY,
    'rsi:META:1w:rsi_buy': NOW - DAY, '_score:META:1w:rsi_buy': 9, '_score:NVDA:1d:rsi_buy': 3, 'rsi:COST:1d:rsi_sell': NOW - DAY,
    '_rsi:NVDA:1d': 31.5, '_rsiAt:NVDA:1d': NOW, '_ema200:NVDA:1d': -2.4, '_rsi:NVDA:1w': 18, '_rsiAt:NVDA:1w': NOW,
    '_rsi:MSTR:1d': 82, '_rsiAt:MSTR:1d': NOW, '_rsi:KO:1d': 50, '_rsiAt:KO:1d': NOW,
    '_rsi:TSLA:1d': 10, '_rsiAt:TSLA:1d': NOW - 20 * DAY,
    'rsi:BTCUSD:1d:rsi_extreme_low': NOW - DAY, '_rsi:BTCUSD:1d': 25.7, '_rsiAt:BTCUSD:1d': NOW,
    '_rsi:AMD:1d': 31.5, '_rsiAt:AMD:1d': NOW, '_ema200:AMD:1d': -2.4, '_rsi:AMD:1w': 18, '_rsiAt:AMD:1w': NOW,
  };
  const text = weeklySummary(state, ['NVDA', 'AAPL', 'MSTR', 'KO', 'TSLA', 'META', 'COST', 'BTCUSD', 'AMD'], NOW);
  assert.match(text, /\(de mayor a menor puntaje\)\n<b>9\/10<\/b> 🔥 META · 1w · sale de sobreventa · \d\d\/\d\d\n<b>3\/10<\/b> 🟢 NVDA · 1d · sale de sobreventa · \d\d\/\d\d · RSI ahora 31\.5\n<b>2\/10<\/b> 🔵 BTCUSD · 1d · sobreventa extrema · \d\d\/\d\d · RSI ahora 25\.7\n<b>1\/10<\/b> 🟠 COST · 1d · sale de sobrecompra/);
  // Los que ya tienen aviso no se repiten en las zonas.
  assert.match(text, /<b>Otros en zona baja<\/b>[^]*🔵 AMD · 1d 31\.5 · 1w <b>18\.0<\/b> · EMA200 −2\.4% 📍/);
  assert.doesNotMatch(text, /(NVDA|BTCUSD) · 1d \d/);
  assert.match(text, /<b>Cómo leerlo<\/b>/);
  assert.doesNotMatch(text, /AAPL/);
  assert.match(text, /🔴 MSTR · 1d <b>82\.0<\/b>$/m);
  assert.doesNotMatch(text, /KO ·|TSLA/);
});

test('weekly summary covers everything since the previous one, even if it runs late', () => {
  const prev = Date.parse('2026-12-14T04:33:00Z'), now = Date.parse('2026-12-21T21:45:00Z');
  const close = Date.parse('2026-12-14T21:00:00Z'), key = 'AAPL:1d:rsi_sell';
  const listed = s => /AAPL · 1d · sale de sobrecompra/.test(weeklySummary(s, ['AAPL'], now));
  assert.equal(listed({ [`rsi:${key}`]: close, [`_sentAt:${key}`]: close + 3600000, _summaryAt: prev }), true);
  // Cierre anterior al resumen previo, pero registrado después (proveedor atrasado).
  assert.equal(listed({ [`rsi:${key}`]: prev - DAY, [`_sentAt:${key}`]: prev + DAY, _summaryAt: prev }), true);
  assert.equal(listed({ [`rsi:${key}`]: prev - DAY, [`_sentAt:${key}`]: prev - 3600000, _summaryAt: prev }), false);
  // Estado viejo, sin _sentAt ni _summaryAt: desde el cierre semanal del resumen previo.
  assert.equal(listed({ [`rsi:${key}`]: close, _summaryWeek: Date.parse('2026-12-14T00:00:00Z') }), true);
});

test('scanner: sends once per close, caches RSI and sends the weekly summary once', async () => {
  const state = {}, messages = [], calls = [];
  const opts = {
    state, clock: () => NOW, persist: () => {}, send: async m => messages.push(m),
    cryptoSymbols: ['BTCUSD'], stockSymbols: [], timeframes: ['1d'],
    cryptoFetch: async (s, tf) => { calls.push(tf); return candles(rebound()); },
  };
  const result = await scanMarkets(opts);
  assert.equal(result.healthy, true);
  assert.equal(result.alertsSent, 1);
  assert.match(messages[0], /diario · sale de sobreventa/);
  assert.equal(result.summarySent, true);
  assert.match(messages[1], /Resumen semanal/);
  assert.ok(Number.isFinite(state['_rsi:BTCUSD:1d']));
  assert.equal(state._summaryAt, NOW);
  assert.equal(state['_sentAt:BTCUSD:1d:rsi_buy'], NOW);
  assert.deepEqual(pruneState(state), state);
  const again = await scanMarkets({ ...opts, cryptoFetch: async () => assert.fail('ya revisado') });
  assert.equal(again.alertsSent + Number(again.summarySent), 0);
  assert.equal(messages.length, 2);
});
test('scanner groups common alerts, sends 🔥 alone and retries a failed group', async () => {
  // Doble piso con divergencia (⭐) para NVDA; rebote común para el resto.
  const star = [...Array.from({ length: 20 }, (_, i) => 100 + (i % 2))];
  for (let i = 0; i < 10; i++) star.push(star.at(-1) - 3);
  for (let i = 0; i < 9; i++) star.push(star.at(-1) + 1);
  for (let i = 0; i < 9; i++) star.push(star.at(-1) - 1.3);
  star.push(star.at(-1) + 6);
  const state = { _summaryWeek: Infinity }, messages = []; let offline = true;
  const opts = {
    state, clock: () => NOW, persist: () => {}, cryptoSymbols: ['BTCUSD', 'ETHUSD', 'SOLUSD'], stockSymbols: [], timeframes: ['1d'],
    cryptoFetch: async s => candles(s === 'SOLUSD' ? star : rebound()),
    send: async m => { if (offline && m.startsWith('📋')) throw Error('offline'); messages.push(m); },
  };
  const first = await scanMarkets(opts);
  assert.equal(first.healthy, false);
  assert.deepEqual(messages.map(m => m.slice(0, 2)), ['🔥']);
  assert.match(messages[0], /SOLUSD/);
  assert.equal(state['_checked:BTCUSD:1d'], undefined);
  assert.equal(state['rsi:BTCUSD:1d:rsi_buy'], undefined);
  assert.equal(state['_checked:SOLUSD:1d'], LAST_CLOSE);
  offline = false;
  const second = await scanMarkets(opts);
  assert.equal(second.healthy, true);
  assert.equal(messages.length, 2);
  assert.match(messages[1], /^📋 <b>\d+ avisos para mirar<\/b>\n\n/);
  assert.match(messages[1], /BTCUSD<\/a>[^]*ETHUSD<\/a>/);
  assert.doesNotMatch(messages[1], /SOLUSD/);
  assert.equal(state['_checked:BTCUSD:1d'], LAST_CLOSE);
  assert.equal((await scanMarkets({ ...opts, cryptoFetch: async () => assert.fail('ya revisado') })).alertsSent, 0);
});
test('grouped message: sorted, short, and split below the Telegram limit', () => {
  const item = (symbol, score, extra = {}) => ({ symbol, tf: '1d', event: { signal: 'rsi_buy', score, rsi: 31, price: 10,
    emas: { 200: { pct: -12, rising: false } }, confirmedTime: NOW - DAY / 2, ...extra } });
  const [one] = groupedMessages([item('KO', 3), item('MSFT', 6, { recentDivergence: { signal: 'div_mom_bull', confirmedTime: NOW } })], NOW);
  assert.match(one.text, /<b>6\/10<\/b> 🟢 <a href="https:[^"]*symbol=MSFT&amp;interval=D">MSFT<\/a> · diario · sale de sobreventa después de 〽️ · RSI 31\.0 · \d\d\/\d\d\nTendencia bajista[^]*3\/10/);
  const many = Array.from({ length: 60 }, (_, i) => item(`S${i}`, 3)), parts = groupedMessages(many, NOW);
  assert.ok(parts.length > 1 && parts.every(p => p.text.length <= 4096));
  assert.equal(new Set(parts.flatMap(p => p.items)).size, 60);
  assert.deepEqual(groupedMessages([], NOW), []);
  assert.match(groupedMessages([item('KO', 3)], NOW)[0].text, /^🟢 <b>3\/10<\/b> · <b>KO/);
});
test('scanner records bearish events for the summary without sending them', async () => {
  const state = { _summaryWeek: Infinity }, messages = [];
  const up = rebound().map(x => 200 - x);
  const result = await scanMarkets({
    state, clock: () => NOW, persist: () => {}, send: async m => messages.push(m),
    cryptoSymbols: ['BTCUSD'], stockSymbols: [], timeframes: ['1d'], cryptoFetch: async () => candles(up),
  });
  assert.equal(result.alertsSent, 0);
  assert.deepEqual(messages, []);
  assert.equal(state['rsi:BTCUSD:1d:rsi_sell'], LAST_CLOSE);
});
test('scanner retries a late provider and isolates errors per symbol', async () => {
  const state = {}, messages = [];
  const result = await scanMarkets({
    state: { _summaryWeek: Infinity }, clock: () => NOW, persist: () => {}, send: async m => messages.push(m),
    cryptoSymbols: ['BTCUSD', 'ETHUSD'], stockSymbols: [], timeframes: ['1d'],
    cryptoFetch: async s => { if (s === 'BTCUSD') throw Error('caído'); return candles(decline(), '1d', LAST_CLOSE - DAY); },
  });
  assert.equal(result.healthy, false);
  assert.equal(result.errors.length, 2);
  assert.match(result.errors[1], /Proveedor atrasado/);
  assert.equal(state['_checked:ETHUSD:1d'], undefined);
});

test('state pruning keeps only current keys and migrates v9 1d/1w dedup', () => {
  const s = pruneState({ 'v9:BTCUSD:1d:rsi_buy': 5, 'v9:BTCUSD:4h:rsi_buy': 6, '_checkedCloseV9:NU:1w': 7, '_checked:NU:1w': 4,
    'v2:BTCUSD:1d:rsi_buy': 8, 'BTCUSDT:1h:div_bear': 9, '_lastImportant:x': 1, '_summaryWeek': 3 });
  assert.deepEqual(s, { 'rsi:BTCUSD:1d:rsi_buy': 5, '_checked:NU:1w': 4, '_summaryWeek': 3 });
});

test('crypto weekly aggregation is Monday UTC and excludes partial weeks', () => {
  const open = Date.parse('2026-08-27T00:00:00Z'), n = 25;
  const c = { openTime: Array.from({ length: n }, (_, i) => open + i * DAY), closeTime: Array.from({ length: n }, (_, i) => open + (i + 1) * DAY),
    high: Array.from({ length: n }, (_, i) => 100 + i), low: Array.from({ length: n }, (_, i) => 50 + i), close: Array.from({ length: n }, (_, i) => 70 + i) };
  const w = aggregateCryptoWeeks(c, Date.parse('2026-09-19T12:00:00Z'));
  assert.equal(w.close.length, 2);
  assert.equal(new Date(w.openTime[0]).toISOString(), '2026-08-31T00:00:00.000Z');
  assert.equal(w.close[0], 80);
  const missing = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.filter((_, i) => i !== 13)]));
  assert.throws(() => aggregateCryptoWeeks(missing, Date.parse('2026-09-19T12:00:00Z')), /incompleta/);
});
test('crypto and stock close schedule: Monday UTC week, holidays, DST and early closes', () => {
  const monday = Date.parse('2026-09-21T00:00:00Z');
  assert.equal(latestCryptoClose('1w', monday + 30000), monday - 7 * DAY);
  assert.equal(latestCryptoClose('1w', monday + 60000), monday);
  assert.equal(latestCryptoClose('1d', NOW), LAST_CLOSE);
  assert.deepEqual(stockWeekTimes('2026-09-07'), { open: Date.parse('2026-09-08T13:30:00Z'), close: Date.parse('2026-09-11T20:00:00Z') });
  assert.equal(stockBarTimes('2026-11-23', '1w').close, Date.parse('2026-11-27T18:00:00Z'));
  assert.equal(stockBarTimes('2026-11-20', '1d').close, Date.parse('2026-11-20T21:00:00Z'));
  // Sábado: último cierre diario y semanal = viernes.
  const saturday = Date.parse('2026-11-21T00:23:00Z');
  assert.equal(latestStockClose('1d', saturday), Date.parse('2026-11-20T21:00:00Z'));
  assert.equal(latestStockClose('1w', saturday), Date.parse('2026-11-20T21:00:00Z'));
  assert.throws(() => stockBarTimes('2026-11-26', '1d'), /fuera de sesión/);
});
test('OHLC validation drops unclosed bars and rejects duplicates', () => {
  const rows = [{ open: 0, end: DAY, high: 2, low: 1, close: 1.5 }, { open: DAY, end: 2 * DAY, high: 2, low: 1, close: 1.5 }];
  assert.equal(normalizeCandles(rows, 2 * DAY).close.length, 1);
  assert.throws(() => normalizeCandles([rows[0], rows[0]], 3 * DAY), /duplicada/);
});
test('Twelve Data weekly request and parsing', async () => {
  const oldFetch = globalThis.fetch, oldNow = Date.now;
  try {
    Date.now = () => Date.parse('2026-09-17T12:00:00Z');
    globalThis.fetch = async url => {
      assert.equal(url.searchParams.get('interval'), '1week');
      assert.equal(url.searchParams.get('country'), 'United States');
      return { ok: true, json: async () => ({ values: [{ datetime: '2026-09-07', high: '110', low: '90', close: '100' }, { datetime: '2026-09-14', high: '120', low: '90', close: '110' }] }) };
    };
    const c = await fetchTwelveDataSeries('KO', '1w', 'fake-test-key');
    assert.equal(c.close.length, 1);
    assert.equal(c.closeTime[0], Date.parse('2026-09-11T20:00:00Z'));
  } finally { globalThis.fetch = oldFetch; Date.now = oldNow; }
});
test('Telegram requires ok=true even with HTTP 200', async () => {
  const oldFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: false, error_code: 400 }) });
    await assert.rejects(sendTelegram('t', '1', 'hola'), /Telegram error/);
  } finally { globalThis.fetch = oldFetch; }
});

test('Telegram sends silently when asked', async () => {
  const bodies = [];
  const send = createTelegramSender({ fetchImpl: async (_, o) => { bodies.push(JSON.parse(o.body)); return { ok: true, json: async () => ({ ok: true, result: 1 }) }; }, sleep: async () => {} });
  await send('t', '1', 'a'); await send('t', '1', 'b', { silent: true });
  assert.deepEqual(bodies.map(b => b.disable_notification), [false, true]);
});
test('quiet hours: 21–09 ART', () => {
  const at = iso => isQuietHour(Date.parse(iso));
  assert.equal(at('2026-12-08T03:03:00Z'), true);  // 00:03 ART
  assert.equal(at('2026-12-08T00:30:00Z'), true);  // 21:30 ART
  assert.equal(at('2026-12-08T11:59:00Z'), true);  // 08:59 ART
  assert.equal(at('2026-12-08T12:00:00Z'), false); // 09:00 ART
  assert.equal(at('2026-12-08T23:59:00Z'), false); // 20:59 ART
});

test('WaveTrend: flat start has no value, then oscillates around zero', () => {
  const close = Array.from({ length: 80 }, (_, i) => 100 + 10 * Math.sin(i / 5));
  const { wt1, wt2 } = waveTrend({ close, high: close.map(x => x + 1), low: close.map(x => x - 1) });
  assert.equal(wt1[0], null);
  assert.ok(wt2.slice(40).every(Number.isFinite));
  assert.ok(Math.max(...wt2.slice(40)) > 30 && Math.min(...wt2.slice(40)) < -30);
});
test('standalone divergences: RSI and momentum, confirmed pivotLen bars after the low', () => {
  // Dos mínimos de precio (idx 6 y 16), el segundo más bajo. Oscilador más alto en el segundo.
  const low = [9, 8, 7, 6, 5, 4, 3, 4, 5, 6, 7, 6, 5, 4, 3, 2, 1, 2, 3, 4, 5, 6, 7];
  const high = low.map(x => x + 1);
  const osc = low.map((_, i) => i === 6 ? -80 : i === 16 ? -60 : 0);
  const ev = divergenceEvents({ high, low }, osc, osc, { pivotLen: 5, rangeMin: 5, rangeMax: 60 });
  const bull = ev.filter(e => e.signal.endsWith('_bull')).map(e => [e.signal, e.prevIdx, e.pivotIdx, e.idx]);
  // Con el mismo oscilador (valles negativos) aparecen las dos.
  assert.deepEqual(bull, [['div_rsi_bull', 6, 16, 21], ['div_mom_bull', 6, 16, 21]]);
  // Momentum: valles positivos no cuentan (regla del Oráculo); RSI sí.
  const pos = osc.map(v => v + 100);
  assert.deepEqual(divergenceEvents({ high, low }, pos, pos, { pivotLen: 5, rangeMin: 5, rangeMax: 60 })
    .filter(e => e.signal.endsWith('_bull')).map(e => e.signal), ['div_rsi_bull']);
  // Sin la vela 21 todavía no se conoce.
  assert.equal(divergenceEvents({ high: high.slice(0, 21), low: low.slice(0, 21) }, osc, osc, { pivotLen: 5, rangeMin: 5, rangeMax: 60 })
    .filter(e => e.signal === 'div_rsi_bull').length, 0);
});
test('standalone divergence message, score and priority', () => {
  const e = { signal: 'div_mom_bull', rsi: 38, price: 100, emas: {}, confirmedTime: NOW,
    divergence: { prevTime: Date.parse('2026-11-01T00:00:00Z'), pivotTime: Date.parse('2026-11-14T00:00:00Z') } };
  assert.equal(score('1d', e), 3);
  assert.equal(priority('1d', e), 'divergence');
  assert.equal(priority('1d', { ...e, signal: 'div_rsi_bear' }), 'summary');
  const text = signalMessage('BTCUSD', '1d', e, NOW);
  assert.match(text, /^〽️ <b>3\/10<\/b> · <b>BTCUSD<\/b> · diario · divergencia de momentum alcista/);
  assert.match(text, /Mínimo del 14\/11 más bajo que el del 1\/11, pero el momentum \(WaveTrend\) no/);
});
