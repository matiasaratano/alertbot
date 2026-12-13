// RSI de Wilder (RMA): misma fórmula que ta.rsi() de Pine.
export function rsiWilder(closes, length) {
  const out = new Array(closes.length).fill(null);
  if (closes.length < length + 1) return out;
  let avgGain = 0, avgLoss = 0;
  for (let i = 1; i <= length; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain += Math.max(diff, 0) / length;
    avgLoss += Math.max(-diff, 0) / length;
  }
  const value = () => avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  out[length] = value();
  for (let i = length + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * (length - 1) + Math.max(diff, 0)) / length;
    avgLoss = (avgLoss * (length - 1) + Math.max(-diff, 0)) / length;
    out[i] = value();
  }
  return out;
}

// ta.crossover / ta.crossunder sobre un nivel fijo.
export function crossEvents(series, level) {
  const crossover = new Array(series.length).fill(false);
  const crossunder = new Array(series.length).fill(false);
  for (let i = 1; i < series.length; i++) {
    if (series[i - 1] == null || series[i] == null) continue;
    if (series[i - 1] <= level && series[i] > level) crossover[i] = true;
    if (series[i - 1] >= level && series[i] < level) crossunder[i] = true;
  }
  return { crossover, crossunder };
}

export function ema(values, length) {
  let previous;
  return values.map(value => {
    previous = previous === undefined ? value : previous + 2 / (length + 1) * (value - previous);
    return previous;
  });
}

// Pivots tipo ta.pivothigh/pivotlow: igualdad permitida a la izquierda, estricta a la derecha.
// Un pivot solo existe cuando ya hay `right` velas cerradas después del extremo.
export function findPivots(values, left, right) {
  const highs = [], lows = [];
  for (let i = left; i < values.length - right; i++) {
    const win = values.slice(i - left, i + right + 1);
    if (win.some(v => v == null)) continue;
    const center = values[i];
    if (win.every((v, j) => j <= left ? center >= v : center > v)) highs.push({ idx: i, value: center });
    if (win.every((v, j) => j <= left ? center <= v : center < v)) lows.push({ idx: i, value: center });
  }
  return { highs, lows };
}

// EMA tolerante a huecos: arranca en el primer valor válido.
function emaNullable(values, length) {
  let prev = null;
  return values.map(v => {
    if (v == null || !Number.isFinite(v)) return prev === null ? null : prev;
    prev = prev === null ? v : prev + 2 / (length + 1) * (v - prev);
    return prev;
  });
}
// WaveTrend del Oráculo / Cipher B: wt1 = EMA(CI, 12), wt2 = SMA(wt1, 3), con
// CI = (hlc3 − EMA(hlc3, 9)) / (0.015 · EMA(|hlc3 − EMA|, 9)).
export function waveTrend({ high, low, close }, chLen = 9, avgLen = 12, maLen = 3) {
  const hlc3 = close.map((c, i) => (high[i] + low[i] + c) / 3);
  const esa = emaNullable(hlc3, chLen);
  const de = emaNullable(hlc3.map((v, i) => Math.abs(v - esa[i])), chLen);
  const ci = hlc3.map((v, i) => de[i] > 0 ? (v - esa[i]) / (0.015 * de[i]) : null);
  const wt1 = emaNullable(ci, avgLen);
  const wt2 = wt1.map((_, i) => {
    if (i < maLen - 1) return null;
    const win = wt1.slice(i - maLen + 1, i + 1);
    return win.some(v => v == null) ? null : win.reduce((a, b) => a + b, 0) / maLen;
  });
  return { wt1, wt2 };
}
