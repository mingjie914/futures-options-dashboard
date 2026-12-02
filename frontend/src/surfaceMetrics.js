/**
 * Build the un-fitted, quoted volatility surface summary for each expiry.
 *
 * `iv` is represented as a decimal (for example, 0.25 for 25%).  The
 * returned skew is in volatility percentage points.
 */

import { optionSmile } from './holdings.js';

const CONTRACT_SIDES = new Set(['C', 'P']);

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function positiveFinite(value) {
  const number = finiteNumber(value);
  return number !== null && number > 0 ? number : null;
}

function validQuote(row) {
  if (!row || !CONTRACT_SIDES.has(row.cp)) return false;
  const bid = positiveFinite(row.bid);
  const ask = positiveFinite(row.ask);
  const iv = positiveFinite(row.iv);
  const t = positiveFinite(row.t);
  if (row.quality === 'close_iv') return iv !== null && t !== null && positiveFinite(row.close) !== null && positiveFinite(row.volume) !== null;
  if (bid === null || ask === null || iv === null || t === null || ask < bid) return false;
  const mid = (bid + ask) / 2;
  return (ask - bid) / mid <= 0.2;
}

function monthForward(monthRows, month) {
  const fromMonth = positiveFinite(month?.forward);
  if (fromMonth !== null) return fromMonth;
  const row = monthRows.find((candidate) => positiveFinite(candidate?.forward) !== null);
  return row ? positiveFinite(row.forward) : null;
}

function interpolate(points, target, valueKey) {
  let lower, upper;
  for (const point of points) {
    const x = finiteNumber(point?.value);
    if (x === target) return finiteNumber(point[valueKey]);
    if (x === null || finiteNumber(point?.[valueKey]) === null) continue;
    if (x < target && (!lower || x >= lower.value)) lower = point;
    if (x > target && (!upper || x < upper.value)) upper = point;
  }
  if (!lower || !upper) return null;
  return lower[valueKey] + (upper[valueKey] - lower[valueKey]) * ((target - lower.value) / (upper.value - lower.value));
}

function interpolateDelta(rows, cp, target) {
  return interpolate(rows.filter(row => row.cp === cp && validQuote(row)).map(row => ({ value: row.delta, iv: row.iv })), target, 'iv');
}

function buildPoints(rows, forward, settlement) {
  if (forward === null) return [];
  const byStrike = new Map();
  for (const row of rows) {
    const strike = positiveFinite(row?.strike);
    if (strike === null || !CONTRACT_SIDES.has(row?.cp)) continue;
    if (!byStrike.has(strike)) byStrike.set(strike, {strike});
    byStrike.get(strike)[row.cp] ??= row;
  }

  const chain = [...byStrike.values()].sort((left, right) => left.strike - right.strike);
  const settlementPoints = settlement && optionSmile(chain, forward, true);
  return chain.map((legs, index) => {
    const {strike} = legs;
    const cp = strike < forward ? 'P' : 'C';
    const quote = legs[cp];
    return {x: strike / forward, iv: settlement ? settlementPoints[index][1] : validQuote(quote) ? quote.iv : null, cp, strike};
  });
}

function monthMetrics(month, rows) {
  const settlement = positiveFinite(month?.future_settle);
  const forward = settlement ?? monthForward(rows, month);
  const points = buildPoints(rows, forward, settlement !== null);
  const atm = interpolate(
    points.map((point) => ({ value: point.x, iv: point.iv })),
    1,
    'iv',
  );
  const call25 = settlement === null ? interpolateDelta(rows, 'C', 0.25) : null;
  const put25 = settlement === null ? interpolateDelta(rows, 'P', -0.25) : null;
  const validCount = points.reduce((count, point) => count + (point.iv === null ? 0 : 1), 0);
  return {
    id: month?.id ?? null,
    code: month?.code ?? null,
    calendar_days: month?.calendar_days ?? null,
    trading_days: month?.trading_days ?? null,
    forward,
    atm_iv: atm,
    call25_iv: call25,
    put25_iv: put25,
    skew25_pp: call25 === null || put25 === null ? null : (put25 - call25) * 100,
    points,
    valid_count: validCount,
  };
}

export function surfaceMetrics(rows, months) {
  const inputRows = Array.isArray(rows) ? rows : [];
  const inputMonths = Array.isArray(months) ? months : [];
  const grouped = new Map();
  for (const row of inputRows) {
    const key = String(row?.month);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  return inputMonths.map(month => monthMetrics(month, grouped.get(String(month?.id)) || []));
}
