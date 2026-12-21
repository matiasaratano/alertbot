import { rsiWilder, crossEvents, ema, findPivots, waveTrend } from './indicators.mjs';
import { RSI, DIVERGENCE, EMA_LENGTHS, EMA_SLOPE_BARS, EMA_NEAR_PCT, CRYPTO_SYMBOLS } from './config.mjs';

// Tipos de aviso. `side` indica qué divergencia refuerza la señal.
export const SIGNAL_TYPES = {
  rsi_buy: { side: 'bull', icon: '🟢', title: 'RSI sale de sobreventa', short: 'sale de sobreventa' },
  rsi_sell: { side: 'bear', icon: '🟠', title: 'RSI sale de sobrecompra', short: 'sale de sobrecompra' },
  rsi_extreme_low: { side: 'bull', icon: '🔵', title: 'RSI en sobreventa extrema', short: 'sobreventa extrema' },
  rsi_extreme_high: { side: 'bear', icon: '🔴', title: 'RSI en sobrecompra extrema', short: 'sobrecompra extrema' },
  // Divergencias sueltas (sin cruce de nivel), confirmadas `pivotLen` velas después del extremo.
  div_rsi_bull: { side: 'bull', icon: '⭐', title: 'Divergencia RSI alcista', short: 'divergencia RSI alcista', div: 'rsi' },
  div_rsi_bear: { side: 'bear', icon: '⭐', title: 'Divergencia RSI bajista', short: 'divergencia RSI bajista', div: 'rsi' },
  div_mom_bull: { side: 'bull', icon: '〽️', title: 'Divergencia de momentum alcista', short: 'divergencia de momentum alcista', div: 'mom' },
  div_mom_bear: { side: 'bear', icon: '〽️', title: 'Divergencia de momentum bajista', short: 'divergencia de momentum bajista', div: 'mom' },
};

// Divergencias clásicas entre dos pivots consecutivos, como el Oráculo v12 (modo "Original v9"):
//   RSI:      pivots del precio; alcista = mínimo más bajo con RSI más alto.
//   Momentum: pivots de la ola WaveTrend (wt2); alcista = valle más alto con precio más bajo,
//             solo entre valles negativos (bajista: entre picos positivos).
// Se conocen `pivotLen` velas después del extremo, que es cuando se avisan.
export function divergenceEvents({ high, low }, rsi, mom, d = DIVERGENCE) {
  const out = [];
  const scan = (pivots, signal, isBull, osc, sameSide = false) => {
    for (let k = 1; k < pivots.length; k++) {
      const a = pivots[k - 1].idx, b = pivots[k].idx, gap = b - a;
      if (gap < d.rangeMin || gap > d.rangeMax || osc[a] == null || osc[b] == null) continue;
      if (sameSide && (isBull ? osc[a] >= 0 || osc[b] >= 0 : osc[a] <= 0 || osc[b] <= 0)) continue;
      const price = isBull ? low : high;
      const diverges = isBull ? price[b] < price[a] && osc[b] > osc[a] : price[b] > price[a] && osc[b] < osc[a];
      if (diverges) out.push({ signal, idx: b + d.pivotLen, pivotIdx: b, prevIdx: a });
    }
  };
  const pl = findPivots(low, d.pivotLen, d.pivotLen).lows, ph = findPivots(high, d.pivotLen, d.pivotLen).highs;
  scan(pl, 'div_rsi_bull', true, rsi);
  scan(ph, 'div_rsi_bear', false, rsi);
  const mp = findPivots(mom, d.pivotLen, d.pivotLen);
  scan(mp.lows, 'div_mom_bull', true, mom, true);
  scan(mp.highs, 'div_mom_bear', false, mom, true);
  return out.filter(e => e.idx < low.length);
}

export function buildSignals(candles, p = RSI, d = DIVERGENCE) {
  const { close, high, low } = candles;
  const rsi = rsiWilder(close, p.length);
  // Una EMA solo se informa si hay al menos tantas velas como su período.
  const emas = Object.fromEntries(EMA_LENGTHS.filter(n => close.length >= n).map(n => [n, ema(close, n)]));
  const emaContext = i => Object.fromEntries(Object.entries(emas).filter(([n]) => i >= n - 1).map(([n, series]) => [n, {
    value: series[i], pct: (close[i] / series[i] - 1) * 100,
    rising: i >= EMA_SLOPE_BARS ? series[i] > series[i - EMA_SLOPE_BARS] : undefined,
  }]));
  const crosses = {
    rsi_buy: [crossEvents(rsi, p.oversold).crossover, p.oversold],
    rsi_sell: [crossEvents(rsi, p.overbought).crossunder, p.overbought],
    rsi_extreme_low: [crossEvents(rsi, p.extremeLow).crossunder, p.extremeLow],
    rsi_extreme_high: [crossEvents(rsi, p.extremeHigh).crossover, p.extremeHigh],
  };
  const pivots = { bull: findPivots(low, d.pivotLen, d.pivotLen).lows, bear: findPivots(high, d.pivotLen, d.pivotLen).highs };
  const out = [];
  for (let i = 1; i < close.length; i++) {
    for (const [signal, [hits, level]] of Object.entries(crosses)) {
      if (!hits[i]) continue;
      const div = divergenceAt(i, SIGNAL_TYPES[signal].side, { high, low, rsi, pivots }, d);
      out.push({
        signal, idx: i, level, rsi: rsi[i], previousRsi: rsi[i - 1], price: close[i],
        emas: emaContext(i), confirmedTime: candles.closeTime[i],
        divergence: div && { prevTime: candles.openTime[div.prevIdx], pivotTime: candles.openTime[div.idx] },
      });
    }
  }
  const mom = waveTrend(candles).wt2;
  for (const dv of divergenceEvents(candles, rsi, mom, d)) {
    const i = dv.idx;
    // Si un cruce ya trajo esta divergencia RSI como ⭐ (mismo pivot anterior), no se repite.
    if (SIGNAL_TYPES[dv.signal].div === 'rsi' && out.some(e => e.divergence && !SIGNAL_TYPES[e.signal].div
      && SIGNAL_TYPES[e.signal].side === SIGNAL_TYPES[dv.signal].side
      && e.divergence.prevTime === candles.openTime[dv.prevIdx] && e.idx <= i)) continue;
    out.push({
      signal: dv.signal, idx: i, rsi: rsi[i], previousRsi: rsi[i - 1], price: close[i],
      emas: emaContext(i), confirmedTime: candles.closeTime[i],
      divergence: { prevTime: candles.openTime[dv.prevIdx], pivotTime: candles.openTime[dv.pivotIdx] },
      momentum: mom[i] ?? undefined,
    });
  }
  out.sort((a, b) => a.idx - b.idx);
  // ▲ sin ⭐: última divergencia alcista suelta conocida antes del cruce, si es reciente.
  const bullDivs = out.filter(e => SIGNAL_TYPES[e.signal].div && SIGNAL_TYPES[e.signal].side === 'bull');
  for (const e of out) {
    if (e.signal !== 'rsi_buy' || e.divergence) continue;
    const prior = bullDivs.filter(v => v.idx < e.idx && e.idx - v.idx <= d.recent).at(-1);
    if (prior) e.recentDivergence = { signal: prior.signal, confirmedTime: prior.confirmedTime };
  }
  return { events: out, lastRsi: rsi.at(-1), lastEmas: emaContext(close.length - 1) };
}

// Divergencia RSI al momento del cruce, sin mirar el futuro: compara el extremo de precio
// de las últimas `lookback` velas con el pivot anterior ya confirmado.
// Alcista: mínimo más bajo con RSI más alto. Bajista: máximo más alto con RSI más bajo.
export function divergenceAt(i, side, { high, low, rsi, pivots }, d = DIVERGENCE) {
  const bull = side === 'bull', price = bull ? low : high;
  let idx = i;
  for (let k = Math.max(0, i - d.lookback); k <= i; k++) {
    if (bull ? price[k] < price[idx] : price[k] > price[idx]) idx = k;
  }
  const prev = pivots[side].filter(p => p.idx + d.pivotLen <= i && idx - p.idx >= d.rangeMin && idx - p.idx <= d.rangeMax).at(-1);
  if (!prev || rsi[idx] == null || rsi[prev.idx] == null) return undefined;
  const diverges = bull ? price[idx] < price[prev.idx] && rsi[idx] > rsi[prev.idx]
    : price[idx] > price[prev.idx] && rsi[idx] < rsi[prev.idx];
  return diverges ? { idx, prevIdx: prev.idx } : undefined;
}

// Puntaje 1–10 según el estudio histórico (15 años, 29 activos; números en el README).
//   8  ▲ diario + ⭐: lo único con ventaja clara y repetida
//   6  ▲ diario sin ⭐, con una divergencia alcista suelta en las 15 velas previas (solo acciones:
//      en cripto hubo 8 casos y dieron negativo)
//   5  ▲ semanal + ⭐ (muy pocos casos para darle más)
//   4  ▲ semanal · ▲ diario + EMA200 subiendo
//   3  ▲ diario · ⭐/〽️ divergencia alcista suelta · 🔵 sobreventa extrema semanal
//   2  🔵 sobreventa extrema diaria
//   1  bajistas: solo en el resumen
// Nada alcanza hoy el 9 o el 10: quedan libres hasta que algo lo justifique.
export function score(tf, e) {
  const type = SIGNAL_TYPES[e.signal], star = Boolean(e.divergence);
  if (type.side === 'bear') return 1;
  if (type.div) return 3;
  if (e.signal === 'rsi_extreme_low') return tf === '1w' ? 3 : 2;
  if (tf === '1w') return star ? 5 : 4;
  if (star) return 8;
  if (e.recentDivergence && !e.crypto) return 6;
  return e.emas?.[200]?.rising === true ? 4 : 3;
}
// Cómo se entrega cada aviso.
//   strong  7–10: aviso destacado con 🔥
//   watch   🔵 sobreventa extrema: suele seguir cayendo; queda en observación
//   divergence  divergencia alcista suelta: recordatorio para mirar el gráfico
//   summary bajistas: no anticiparon caídas; solo van al resumen semanal
//   normal  el resto
export function priority(tf, e) {
  if (SIGNAL_TYPES[e.signal].side === 'bear') return 'summary';
  if (e.signal === 'rsi_extreme_low') return 'watch';
  if (SIGNAL_TYPES[e.signal].div) return 'divergence';
  return score(tf, e) >= 7 ? 'strong' : 'normal';
}

const sentKey = (symbol, tf, signal) => `rsi:${symbol}:${tf}:${signal}`;
export const lastSent = (state, symbol, tf, signal) => state[sentKey(symbol, tf, signal)] ?? 0;

export function pendingEvents(state, symbol, tf, events, now, maxDelay) {
  return events.filter(e => e.confirmedTime > lastSent(state, symbol, tf, e.signal)
    && e.confirmedTime <= now && now - e.confirmedTime <= maxDelay)
    .sort((a, b) => a.confirmedTime - b.confirmedTime);
}
export async function deliverEvents(state, symbol, tf, events, send, persist, now = Date.now()) {
  for (const event of events) {
    await send(event);
    recordEvent(state, symbol, tf, event, now);
    persist(state);
  }
}
// Marca un aviso como entregado. Nunca retrocede: un aviso agrupado puede salir después
// de uno 🔥 más nuevo del mismo tipo.
export function recordEvent(state, symbol, tf, event, now) {
  state[`_sentAt:${symbol}:${tf}:${event.signal}`] = now;
  if (event.confirmedTime < lastSent(state, symbol, tf, event.signal)) return;
  state[sentKey(symbol, tf, event.signal)] = event.confirmedTime;
  if (event.score) state[`_score:${symbol}:${tf}:${event.signal}`] = event.score;
}

const fmtDate = (ms, withTime = true) => new Date(ms).toLocaleString('es-AR', {
  timeZone: 'America/Argentina/Buenos_Aires', hourCycle: 'h23', day: '2-digit', month: '2-digit',
  ...(withTime ? { year: 'numeric', hour: '2-digit', minute: '2-digit' } : {}),
});
// Fecha de una vela por su apertura, en UTC (en hora argentina la vela cripto de las 00:00 UTC caería el día anterior).
const fmtBar = ms => new Date(ms).toLocaleDateString('es-AR', { timeZone: 'UTC', day: '2-digit', month: '2-digit' });
export const isCrypto = symbol => CRYPTO_SYMBOLS.includes(symbol);
export function chartLink(symbol, tf) {
  const tv = isCrypto(symbol) ? `KRAKEN:${symbol}` : symbol;
  return `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tv)}&interval=${tf === '1w' ? 'W' : 'D'}`;
}
const tfLabel = tf => tf === '1w' ? 'semanal' : 'diario';

// Aviso breve: qué pasó, qué tan relevante fue históricamente, la tendencia y el cierre.
export function signalMessage(symbol, tf, e, now) {
  const type = SIGNAL_TYPES[e.signal];
  const level = e.priority ?? priority(tf, e);
  const points = e.score ?? score(tf, e);
  const icon = level === 'strong' ? '🔥' : type.icon;
  const label = level === 'watch' ? `en observación · ${type.short}` : type.short;
  const lines = [`${icon} <b>${points}/10</b> · <b>${symbol}</b> · ${tfLabel(tf)} · ${label} (RSI ${e.rsi.toFixed(1)})`];
  if (level === 'strong') {
    lines.push('⭐ Señal fuerte: divergencia alcista (el precio hizo un mínimo más bajo, el RSI no).');
  } else if (level === 'watch') {
    lines.push('👀 Suele seguir cayendo unos días. Lo útil es esperar un ▲ con ⭐ en las próximas semanas.');
  } else if (tf === '1d' && e.recentDivergence) {
    const prior = SIGNAL_TYPES[e.recentDivergence.signal];
    lines.push(`${prior.icon} Llega después de una ${prior.short} (${fmtDate(e.recentDivergence.confirmedTime, false)}).`);
  }
  if (level === 'divergence') {
    const what = type.div === 'rsi' ? 'el RSI' : 'el momentum (WaveTrend)';
    lines.push(`Mínimo del ${fmtBar(e.divergence.pivotTime)} más bajo que el del ${fmtBar(e.divergence.prevTime)}, pero ${what} no. Sola no anticipó subas: vale si después llega un ▲.`);
  } else if (e.divergence && level !== 'strong') {
    lines.push(type.side === 'bull'
      ? '⭐ Divergencia alcista: el precio hizo un mínimo más bajo, pero el RSI no.'
      : '⭐ Divergencia bajista: el precio hizo un máximo más alto, pero el RSI no.');
  }
  const trend = trendSentence(e.emas);
  if (trend) lines.push(trend);
  const hours = Math.floor((now - e.confirmedTime) / 3600000);
  lines.push(`Cierre ${fmtDate(e.confirmedTime, false)} · ${e.price.toFixed(2)} USD${hours >= 24 ? ` · 🕒 hace ${hours} h, revisá el gráfico actual` : ''}`);
  lines.push(chartLink(symbol, tf));
  return lines.join('\n');
}

// Avisos comunes de una corrida en un solo mensaje, de mayor a menor puntaje. Devuelve uno o
// más mensajes con sus items: Telegram acepta hasta 4096 caracteres.
export function groupedMessages(items, now, maxLength = 3800) {
  const sorted = items.slice().sort((a, b) => b.event.score - a.event.score
    || a.symbol.localeCompare(b.symbol) || a.event.confirmedTime - b.event.confirmedTime);
  if (sorted.length === 1) {
    const { symbol, tf, event } = sorted[0];
    return [{ text: signalMessage(symbol, tf, event, now), items: sorted }];
  }
  const groups = [];
  for (const item of sorted) {
    const { symbol, tf, event: e } = item, type = SIGNAL_TYPES[e.signal];
    const after = tf === '1d' && e.recentDivergence ? ` después de ${SIGNAL_TYPES[e.recentDivergence.signal].icon}` : '';
    const hours = Math.floor((now - e.confirmedTime) / 3600000);
    const block = [`<b>${e.score}/10</b> ${type.icon} <a href="${chartLink(symbol, tf).replace(/&/g, '&amp;')}">${symbol}</a> · ${tfLabel(tf)} · ${
      type.short}${after} · RSI ${e.rsi.toFixed(1)} · ${fmtDate(e.confirmedTime, false)}${hours >= 24 ? ` · 🕒 hace ${hours} h` : ''}`,
    trendSentence(e.emas)].filter(Boolean).join('\n');
    const last = groups.at(-1);
    if (last && last.length + block.length + 2 <= maxLength) {
      last.blocks.push(block); last.items.push(item); last.length += block.length + 2;
    } else groups.push({ blocks: [block], items: [item], length: 80 + block.length });
  }
  return groups.map((g, i) => ({ items: g.items, text: [
    `📋 <b>${items.length} avisos para mirar</b>${groups.length > 1 ? ` (${i + 1}/${groups.length})` : ''}`, ...g.blocks].join('\n\n') }));
}

const pct = v => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}%`;
const dist = v => `${Math.round(Math.abs(v))}%`;
// Una frase sobre la tendencia según la EMA200 (distancia y pendiente). Sin EMA200, usa la EMA50.
export function trendSentence(emas = {}) {
  const m = emas[200];
  if (m && m.rising !== undefined) {
    const near = Math.abs(m.pct) <= EMA_NEAR_PCT, above = m.pct >= 0;
    if (above && m.rising) return near ? '📍 Corrige hasta la EMA200 dentro de una tendencia alcista.'
      : `Tendencia alcista: ${dist(m.pct)} sobre la EMA200, que sigue subiendo.`;
    if (above) return near ? '📍 Está recuperando la EMA200, que todavía baja.'
      : `Superó la EMA200 bajista por ${dist(m.pct)}: posible cambio de tendencia.`;
    if (m.rising) return near ? '📍 Perforó apenas la EMA200, que sigue subiendo.'
      : `Corrección profunda: ${dist(m.pct)} debajo de la EMA200, que todavía sube.`;
    return near ? '📍 Tendencia bajista, cerca de testear la EMA200 desde abajo.'
      : `Tendencia bajista: ${dist(m.pct)} debajo de la EMA200, que sigue bajando.`;
  }
  const short = emas[50];
  if (short) return `${dist(short.pct)} ${short.pct >= 0 ? 'sobre' : 'debajo de'} la EMA50 (no hay historial para la EMA200).`;
  return undefined;
}

// Resumen semanal: avisos registrados desde el resumen anterior + activos en zona o cerca.
// Se usa cuándo se registró cada aviso y no una ventana fija de 7 días: GitHub corre a horas
// distintas y lo que caía entre dos resúmenes se perdía (las bajistas solo salen acá).
export function weeklySummary(state, symbols, now) {
  const since = state._summaryAt ?? state._summaryWeek ?? now - 7 * 86400000, staleAfter = 10 * 86400000;
  const crosses = [];
  for (const symbol of symbols) for (const tf of ['1d', '1w']) for (const signal of Object.keys(SIGNAL_TYPES)) {
    const t = lastSent(state, symbol, tf, signal);
    if (t && (state[`_sentAt:${symbol}:${tf}:${signal}`] ?? t) > since) crosses.push({ symbol, tf, signal, t });
  }
  const low = [], high = [];
  for (const symbol of symbols) {
    const values = {};
    for (const tf of ['1d', '1w']) {
      const v = state[`_rsi:${symbol}:${tf}`], at = state[`_rsiAt:${symbol}:${tf}`];
      if (Number.isFinite(v) && now - at <= staleAfter) values[tf] = v;
    }
    const known = Object.values(values);
    if (!known.length) continue;
    const ema200 = state[`_ema200:${symbol}:1d`];
    const row = { symbol, values, ema200: values['1d'] !== undefined && Number.isFinite(ema200) ? ema200 : undefined,
      min: Math.min(...known), max: Math.max(...known) };
    if (row.min <= RSI.nearLow) low.push(row);
    if (row.max >= RSI.nearHigh) high.push(row);
  }
  // En las zonas, 🔵/🔴 = extremo (≤20 / ≥80) y en negrita lo que ya está en sobreventa/sobrecompra.
  // No se usan 🟢/🟠 para no confundir con los avisos de salida de zona.
  const marker = (v, isLow) => isLow ? (v <= RSI.extremeLow ? '🔵' : '⚪') : (v >= RSI.extremeHigh ? '🔴' : '⚪');
  const fmtRsi = v => (v <= RSI.oversold || v >= RSI.overbought) ? `<b>${v.toFixed(1)}</b>` : v.toFixed(1);
  const fmtRow = (r, isLow) => `${marker(isLow ? r.min : r.max, isLow)} ${r.symbol} · ${
    ['1d', '1w'].filter(tf => tf in r.values).map(tf => `${tf} ${fmtRsi(r.values[tf])}`).join(' · ')}${
    r.ema200 === undefined ? '' : ` · EMA200 ${pct(r.ema200)}${Math.abs(r.ema200) <= EMA_NEAR_PCT ? ' 📍' : ''}`}`;
  const lines = [`📊 <b>Resumen semanal RSI</b> · ${fmtDate(now, false)}`, ''];
  // El puntaje del ▲ se guarda al enviarlo; el resto (●, bajistas) no depende del contexto y se recalcula.
  const scoreOf = c => state[`_score:${c.symbol}:${c.tf}:${c.signal}`]
    ?? (c.signal === 'rsi_buy' ? undefined : score(c.tf, { signal: c.signal }));
  const rsiNow = c => { const v = state[`_rsi:${c.symbol}:${c.tf}`]; return Number.isFinite(v) ? ` · RSI ahora ${v.toFixed(1)}` : ''; };
  const fmtCross = c => {
    const pts = scoreOf(c), icon = pts >= 7 ? '🔥' : SIGNAL_TYPES[c.signal].icon;
    return `${pts ? `<b>${pts}/10</b> ` : ''}${icon} ${c.symbol} · ${c.tf} · ${SIGNAL_TYPES[c.signal].short} · ${fmtDate(c.t, false)}${rsiNow(c)}`;
  };
  crosses.sort((a, b) => (scoreOf(b) ?? 0) - (scoreOf(a) ?? 0) || a.t - b.t);
  lines.push('<b>Avisos de la semana</b> (de mayor a menor puntaje)');
  lines.push(...(crosses.length ? crosses.map(fmtCross) : ['Ninguno.']));
  // Las zonas muestran solo activos que no aparecen arriba, para no repetirlos.
  const listed = new Set(crosses.map(c => c.symbol)), others = listed.size ? 'Otros en zona' : 'Zona';
  const lowRest = low.filter(r => !listed.has(r.symbol)), highRest = high.filter(r => !listed.has(r.symbol));
  lines.push('', `<b>${others} baja</b> (RSI ≤ ${RSI.nearLow})`);
  lines.push(...(lowRest.length ? lowRest.sort((a, b) => a.min - b.min).map(r => fmtRow(r, true)) : ['Ninguno.']));
  lines.push('', `<b>${others} alta</b> (RSI ≥ ${RSI.nearHigh})`);
  lines.push(...(highRest.length ? highRest.sort((a, b) => b.max - a.max).map(r => fmtRow(r, false)) : ['Ninguno.']));
  lines.push('', '<b>Cómo leerlo</b>',
    '🔥 7 o más señal fuerte · 🟢 3–6 sale de sobreventa · 🔵 2–3 en observación · 🟠/🔴 1 bajista',
    '⭐ divergencia RSI · 〽️ divergencia de momentum WaveTrend (sueltas: 3 alcista, 1 bajista)',
    '8 = ▲ diario + ⭐ · 6 = ▲ diario de una acción después de una divergencia suelta',
    `Zonas: 🔵 ≤${RSI.extremeLow} · 🔴 ≥${RSI.extremeHigh} · <b>negrita</b> ≤${RSI.oversold} o ≥${RSI.overbought} · 📍 a menos de ${EMA_NEAR_PCT}% de la EMA200`);
  return lines.join('\n');
}
