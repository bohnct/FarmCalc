// Math and units for the Calc Pad (js/pages/pad.js). No DOM in here, so tests.js can check it.
//
// An equation is a flat list of cells, one per key press:
//   '0'-'9' '.'  digits        '+' '-' '*' '/' '(' ')' '²' '√' '%'  operators
//   { u: 'bu/ac' }             the unit of the number just before it
//   { r: lineId }              the answer of another line (stays linked to it)
//
// Units are plain text ("bu/ac", "ft²", "jugs") and carry through the math:
// 160 ac × 45 bu/ac = 7,200 bu. A word the table doesn't know becomes a unit of its own.
import { CONST } from './units.js';

const { LB_PER_KG, LB_PER_T, FT_PER_M, FT3_PER_BU } = CONST;
const FT3_PER_GAL = 231 / 1728;
const FT3_PER_L = (FT_PER_M / 10) ** 3;

// name: [size in base units, dimensions]. Bases: ft, lb, hr, $, bu.
const ATOMS = {
  in: [1 / 12, { L: 1 }], ft: [1, { L: 1 }], yd: [3, { L: 1 }], mi: [5280, { L: 1 }],
  mm: [FT_PER_M / 1000, { L: 1 }], cm: [FT_PER_M / 100, { L: 1 }], m: [FT_PER_M, { L: 1 }], km: [FT_PER_M * 1000, { L: 1 }],
  ac: [43560, { L: 2 }], ha: [10000 * FT_PER_M ** 2, { L: 2 }],
  gal: [FT3_PER_GAL, { L: 3 }], qt: [FT3_PER_GAL / 4, { L: 3 }], pt: [FT3_PER_GAL / 8, { L: 3 }], 'fl oz': [FT3_PER_GAL / 128, { L: 3 }],
  L: [FT3_PER_L, { L: 3 }], mL: [FT3_PER_L / 1000, { L: 3 }],
  oz: [1 / 16, { M: 1 }], lb: [1, { M: 1 }], cwt: [100, { M: 1 }], ton: [2000, { M: 1 }],
  g: [LB_PER_KG / 1000, { M: 1 }], kg: [LB_PER_KG, { M: 1 }], t: [LB_PER_T, { M: 1 }],
  sec: [1 / 3600, { T: 1 }], min: [1 / 60, { T: 1 }], hr: [1, { T: 1 }], day: [24, { T: 1 }],
  $: [1, { $: 1 }], bu: [1, { G: 1 }],
};
const ALIAS = {
  inch: 'in', inches: 'in', foot: 'ft', feet: 'ft', yard: 'yd', yards: 'yd', mile: 'mi', miles: 'mi', metre: 'm', metres: 'm', meter: 'm', meters: 'm',
  acre: 'ac', acres: 'ac', hectare: 'ha', hectares: 'ha', gallon: 'gal', gallons: 'gal', gals: 'gal', litre: 'L', litres: 'L', liter: 'L', liters: 'L', l: 'L', ml: 'mL',
  floz: 'fl oz', ounce: 'oz', ounces: 'oz', pound: 'lb', pounds: 'lb', lbs: 'lb', tons: 'ton', tonne: 't', tonnes: 't', gram: 'g', grams: 'g', kgs: 'kg',
  s: 'sec', second: 'sec', seconds: 'sec', minute: 'min', minutes: 'min', mins: 'min', h: 'hr', hour: 'hr', hours: 'hr', hrs: 'hr', days: 'day',
  dollar: '$', dollars: '$', bushel: 'bu', bushels: 'bu', bus: 'bu',
};
const plurals = new Map();   // the user's own units: 'bin' → 'bins'

function atomId(raw) {
  const s = raw.trim().replace(/\s+/g, ' ');
  if (Object.hasOwn(ATOMS, s)) return s;
  const low = s.toLowerCase();
  if (Object.hasOwn(ALIAS, low)) return ALIAS[low];
  if (Object.hasOwn(ATOMS, low)) return low;
  if (low.length > 3 && low.endsWith('s') && !low.endsWith('ss')) {   // "bins" and "bin" are the same unit
    const one = low.slice(0, -1);
    plurals.set(one, low);
    return one;
  }
  return low;
}
const atom = id => (Object.hasOwn(ATOMS, id) ? ATOMS[id] : [1, { ['x:' + id]: 1 }]);

/** "bu/ac" → { bu: 1, ac: -1 }. Returns null when the text isn't a unit. */
export function parseUnit(text) {
  let s = String(text || '').trim().replace(/²/g, '2').replace(/³/g, '3').replace(/\s+per\s+/gi, '/');
  if (!s || s.length > 30) return null;
  s = s.replace(/\bmph\b/gi, 'mi/hr').replace(/\bkph\b/gi, 'km/hr');
  const u = {};
  for (const [i, side] of s.split('/').entries()) {
    if (!side.trim()) { if (i === 0) continue; return null; }   // "/ac" is fine, "bu/" isn't
    for (const part of side.split(/[·*]/)) {
      const m = /^\s*([^\d()+=]+?)\s*\^?([1-9])?\s*$/.exec(part);
      if (!m) return null;
      const id = atomId(m[1]);
      u[id] = (u[id] || 0) + (i === 0 ? 1 : -1) * Number(m[2] || 1);
      if (!u[id]) delete u[id];
    }
  }
  return Object.keys(u).length ? u : null;
}

const POW = { 1: '', 2: '²', 3: '³' };
export function unitText(u, value = 2) {
  const ids = Object.keys(u);
  if (!ids.length) return '';
  if (ids.length === 2 && u.hr === -1 && u.mi === 1) return 'mph';
  if (ids.length === 2 && u.hr === -1 && u.km === 1) return 'km/h';
  const one = (id, e, many) => (many && plurals.get(id) && Math.abs(value) !== 1 ? plurals.get(id) : id) + (POW[e] ?? '^' + e);
  const top = ids.filter(id => u[id] > 0).sort((a, b) => (b === '$') - (a === '$')).map(id => one(id, u[id], true)).join('·');
  const bottom = ids.filter(id => u[id] < 0).map(id => '/' + one(id, -u[id])).join('');
  return (top || (bottom ? '' : '')) + bottom;
}

// ---------- quantities: { v, u } ----------
/** Size and dimensions of a unit. `grain` lets bushels act as a weight or a volume: { M: test weight } or { L: ft³ }. */
function measure(u, grain) {
  let f = 1;
  const d = {};
  for (const [id, e] of Object.entries(u)) {
    const [size, dims] = id === 'bu' && grain ? grain : atom(id);
    f *= size ** e;
    for (const [k, n] of Object.entries(dims)) { d[k] = (d[k] || 0) + n * e; if (Math.abs(d[k]) < 1e-9) delete d[k]; }
  }
  return { f, d };
}
const sameDims = (a, b) => { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every(x => a[x] === b[x]); };

/** Convert a quantity. Returns { v, u, via } or null. via: 'weight' (used the test weight) or 'volume'. */
export function convertQty(q, to, tw = 60) {
  for (const [via, grain] of [[null, null], ['weight', [tw, { M: 1 }]], ['volume', [FT3_PER_BU, { L: 3 }]]]) {
    const a = measure(q.u, grain), b = measure(to, grain);
    if (sameDims(a.d, b.d)) return { v: q.v * a.f / b.f, u: to, via };
  }
  return null;
}

function mul(a, b, sign) {
  let v = sign > 0 ? a.v * b.v : a.v / b.v;
  const u = { ...a.u };
  for (const [id, e0] of Object.entries(b.u)) {
    const e = e0 * sign, [size, dims] = atom(id);
    // ft × in: change the inches to feet so they combine or cancel
    const twin = id in u ? id : Object.keys(u).find(k => sameDims(atom(k)[1], dims)) || id;
    v *= (size / atom(twin)[0]) ** e;
    u[twin] = (u[twin] || 0) + e;
    if (!u[twin]) delete u[twin];
  }
  const m = measure(u);
  if (Object.keys(u).length && !Object.keys(m.d).length) return { v: v * m.f, u: {} };   // ac ÷ ft² is a plain number
  return { v, u };
}

const fail = msg => { const e = new Error(msg); e.pad = true; throw e; };

function add(a, b, sign, st) {
  const ua = Object.keys(a.u).length, ub = Object.keys(b.u).length;
  if (!ua || !ub) return { v: a.v + sign * b.v, u: ua ? a.u : b.u };   // a bare number takes the other one's unit
  const c = convertQty(b, a.u, NaN);
  if (!c || c.via) { st.mixed = st.mixed || `${unitText(a.u)} and ${unitText(b.u)}`; return { v: a.v + sign * b.v, u: {} }; }
  return { v: a.v + sign * c.v, u: a.u };
}

function sqrt(q) {
  if (q.v < 0) fail('Can’t square root a negative');
  const es = Object.entries(q.u);
  if (es.every(([, e]) => e % 2 === 0)) return { v: Math.sqrt(q.v), u: Object.fromEntries(es.map(([id, e]) => [id, e / 2])) };
  const c = convertQty(q, { ft: 2 }, NaN);              // √(1 ac) is a length
  if (c && !c.via) return { v: Math.sqrt(c.v), u: { ft: 1 } };
  fail('That unit has no square root');
}

export const isDigit = c => typeof c === 'string' && /[\d.]/.test(c);

/** The parts of an equation: numbers (with their unit), linked answers and symbols. */
export function parts(cells) {
  const out = [];
  for (let i = 0; i < cells.length;) {
    const c = cells[i];
    if (isDigit(c)) {
      let j = i;
      while (j < cells.length && isDigit(cells[j])) j++;
      const p = { t: 'num', i, end: j, s: cells.slice(i, j).join(''), unit: null };
      if (cells[j]?.u) { p.unit = cells[j].u; j++; }
      out.push(p); i = j;
    } else { out.push(c.r ? { t: 'ref', i, id: c.r } : c.u ? { t: 'stray', i } : { t: 'sym', i, s: c }); i++; }
  }
  return out;
}

/** Drop a dangling operator from the end and close open brackets, so a half-typed equation still works. */
export function tidy(cells) {
  const out = cells.slice();
  while (out.length && ['+', '-', '*', '/', '(', '√'].includes(out[out.length - 1])) out.pop();
  let open = 0;
  for (const c of out) { if (c === '(') open++; else if (c === ')') open--; }
  while (open-- > 0) out.push(')');
  return out;
}

/** Work out an equation. ref(id) gives a linked line's { v, u }, or null. */
export function evaluate(cells, ref = () => null) {
  const toks = parts(tidy(cells)).filter(p => p.t !== 'stray');
  if (!toks.length) return { ok: false, empty: true };
  const st = { mixed: null };
  let i = 0;
  const sym = s => toks[i]?.t === 'sym' && toks[i].s === s;
  const startsValue = () => toks[i] && (toks[i].t !== 'sym' || toks[i].s === '(' || toks[i].s === '√');

  function expr() {
    let a = term();
    while (sym('+') || sym('-')) {
      const sign = toks[i++].s === '+' ? 1 : -1, b = term();
      a = b.pct ? { v: a.v * (1 + sign * b.v), u: a.u } : add(a, b, sign, st);   // 200 + 5% = 210
    }
    return a;
  }
  function term() {
    let a = unary();
    while (sym('*') || sym('/') || startsValue()) {
      const div = sym('/');
      if (div || sym('*')) i++;
      const b = unary();
      if (div && b.v === 0) fail('Can’t divide by 0');
      a = mul(a, b, div ? -1 : 1);
    }
    return a;
  }
  function unary() {
    if (sym('-')) { i++; const q = unary(); return { ...q, v: -q.v }; }
    let q = primary();
    while (sym('²') || sym('%')) q = toks[i++].s === '²' ? mul(q, q, 1) : { v: q.v / 100, u: q.u, pct: true };
    return q;
  }
  function primary() {
    const t = toks[i++];
    if (t?.t === 'num') {
      const v = parseFloat(t.s);
      if (!Number.isFinite(v)) fail('Check the numbers');
      return { v, u: (t.unit && parseUnit(t.unit)) || {} };
    }
    if (t?.t === 'ref') return ref(t.id) || fail('A linked answer is missing');
    if (t?.s === '√') return sqrt(primary());
    if (t?.s === '(') { const q = expr(); if (!sym(')')) fail('Check the brackets'); i++; return { v: q.v, u: q.u }; }
    fail('Not finished');
  }

  try {
    const q = expr();
    if (i < toks.length) fail('Check the brackets');
    if (!Number.isFinite(q.v)) fail('Number too big');
    return { ok: true, v: q.v, u: st.mixed ? {} : q.u, mixed: st.mixed };
  } catch (e) {
    if (!e.pad) throw e;
    return { ok: false, error: e.message };
  }
}

/**
 * A line's answer, in the unit picked for it. line = { id, cells, out }.
 * twOf(line) gives the test weight for bushels ↔ weight.
 */
export function solve(line, lines, twOf = () => 60, seen = []) {
  if (seen.includes(line.id)) return { ok: false, error: 'These lines use each other' };
  const r = evaluate(line.cells, id => {
    const src = lines.find(l => l.id === id);
    const a = src && solve(src, lines, twOf, [...seen, line.id]);
    return a && a.ok ? { v: a.v, u: a.u } : null;
  });
  if (!r.ok) return r;
  r.auto = r.u;                       // what the units work out to on their own
  const want = line.out && parseUnit(line.out);
  if (!want) return r;
  if (Object.keys(r.u).length) {
    const c = convertQty(r, want, twOf(line));
    if (c) return { ...r, v: c.v, u: c.u, via: c.via };
    // Can't be converted, so it's only a label. Worth a warning when every number had a unit.
    const nums = parts(line.cells).filter(p => p.t === 'num');
    if (nums.every(p => p.unit)) r.clash = unitText(r.u);
  }
  return { ...r, u: want };
}

/** Does this line use line `id`, directly or through other lines? */
export function dependsOn(line, id, lines, seen = new Set()) {
  if (line.id === id) return true;
  if (seen.has(line.id)) return false;
  seen.add(line.id);
  return line.cells.some(c => { const src = c.r && lines.find(l => l.id === c.r); return !!src && dependsOn(src, id, lines, seen); });
}

/**
 * Saved Calc Pad data → { pages: [{ id, name, lines, draft, at, edit }], current }. Takes the first
 * version's single unnamed page too, and always gives at least one page.
 */
export function openBook(saved, makePage) {
  const old = saved && Array.isArray(saved.lines) ? { pages: [saved] } : saved;
  const pages = (Array.isArray(old?.pages) ? old.pages : []).filter(p => p && Array.isArray(p.lines) && p.draft)
    .map((p, i) => ({ ...makePage(p.name || `Page ${i + 1}`), ...p }));
  if (!pages.length) pages.push(makePage('Page 1'));
  return { pages, current: pages.some(p => p.id === old?.current) ? old.current : pages[0].id };
}

// ---------- typing ----------
const isValueEnd = c => c !== undefined && (isDigit(c) || c === ')' || c === '²' || c === '%' || !!c.r || !!c.u);

/** Press a key with the caret at `at`. Returns { cells, at }; the same cells when the key does nothing there. */
export function press(cells, at, key) {
  const out = cells.slice();
  const put = (...add) => { out.splice(at, 0, ...add); at += add.length; };
  const prev = out[at - 1];

  if (key === 'back') {
    if (at > 0) { out.splice(at - 1, 1); at--; }
    // deleting a number's last digit takes its unit along
    if (out[at]?.u && !isDigit(out[at - 1])) out.splice(at, 1);
  } else if (isDigit(key)) {
    if (prev?.u) at--;                                        // keep typing the number, in front of its unit
    let a = at, b = at;
    while (isDigit(out[a - 1])) a--;
    while (isDigit(out[b])) b++;
    const num = out.slice(a, b);
    if (num.length >= 15 || (key === '.' && num.includes('.'))) return { cells, at: settle(cells, at) };
    if (a === b && isValueEnd(out[at - 1])) put('*');
    if (key === '.' && at === a && a === b) put('0');
    if (key !== '.' && num.length === 1 && num[0] === '0' && at === b) { out.splice(a, 1); at--; }   // 05 → 5
    put(key);
  } else if (key === '(' || key === '√') {
    if (isValueEnd(prev)) put('*');
    put(key);
  } else if (key === ')') {
    const open = out.slice(0, at).reduce((n, c) => n + (c === '(') - (c === ')'), 0);
    if (open > 0 && isValueEnd(prev)) put(')');
  } else if (key === '²' || key === '%') {
    if (isValueEnd(prev)) put(key);
  } else if (key.r) {
    if (isValueEnd(prev)) put('*');
    put(key);
  } else if (isValueEnd(prev)) put(key);                      // + − × ÷
  else if (key === '-' && prev !== '-' && prev !== '+') put('-');   // negative number
  else if (['+', '-', '*', '/'].includes(prev)) {             // changed their mind: swap the operator
    let a = at;
    while (a > 0 && ['+', '-', '*', '/'].includes(out[a - 1])) a--;
    if (a > 0) { out.splice(a, at - a, key); at = a + 1; }
  }
  return { cells: out, at: settle(out, at) };
}

/** The caret never sits between a number and its unit. */
export const settle = (cells, at) => (cells[at]?.u ? at + 1 : at);

/** Give the number starting at `start` a unit (or none). */
export function setUnit(cells, start, text) {
  const p = parts(cells).find(x => x.t === 'num' && x.i === start);
  if (!p) return cells;
  const out = cells.slice();
  out.splice(p.end, p.unit ? 1 : 0, ...(text ? [{ u: text }] : []));
  return out;
}
