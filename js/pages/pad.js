// Calc Pad (#/pad): calculator keys on the bottom, a running notebook on top.
// First version, kept separate from the calculators and the sketch notebook.
import { h, icon, svg, toast, openSheet, promptSheet, confirmSheet } from '../ui.js';
import { settings, prefs, uid } from '../store.js';
import { CROPS } from '../crops.js';
import { parts, press, tidy, solve, setUnit, settle, parseUnit, unitText, convertQty, dependsOn, openBook } from '../padmath.js';

const SYM = { '+': '+', '-': '−', '*': '×', '/': '÷' };
const KEYS = [
  ['clear', 'C', 'fn', 'Clear line'], ['(', '(', 'fn', 'Open bracket'], [')', ')', 'fn', 'Close bracket'], ['back', '⌫', 'fn', 'Backspace'],
  ['²', 'x²', 'fn', 'Squared'], ['√', '√', 'fn', 'Square root'], ['%', '%', 'fn', 'Percent'], ['/', '÷', 'op', 'Divide'],
  ['7', '7'], ['8', '8'], ['9', '9'], ['*', '×', 'op', 'Multiply'],
  ['4', '4'], ['5', '5'], ['6', '6'], ['-', '−', 'op', 'Minus'],
  ['1', '1'], ['2', '2'], ['3', '3'], ['+', '+', 'op', 'Plus'],
  ['0', '0', 'zero'], ['.', '.', '', 'Decimal point'], ['=', '=', 'eq', 'Equals'],
];
const UNIT_GROUPS = [
  ['Common', ['ac', 'bu', 'lb', '$', 'bu/ac', 'lb/ac', '$/ac', '$/bu', 'ft', 'gal', 'L', 'hr']],
  ['Land', ['ac', 'ha', 'ft²', 'm²', 'mi²']],
  ['Grain', ['bu', 'bu/ac', 'lb/bu', 't/ha', 'ac/hr', 'bu/hr']],
  ['Weight', ['lb', 'ton', 'kg', 't', 'oz', 'g']],
  ['Length', ['ft', 'in', 'yd', 'mi', 'm', 'cm', 'mm', 'km']],
  ['Volume', ['gal', 'L', 'mL', 'fl oz', 'qt', 'ft³', 'yd³', 'm³']],
  ['Rates', ['lb/ac', 'kg/ha', 'gal/ac', 'L/ac', 'L/ha', 'mL/ac', 'oz/ac', 'g/ac', 'gal/min', 'L/min']],
  ['Money', ['$', '$/ac', '$/ha', '$/bu', '$/t', '$/lb', '$/hr', '$/gal', '$/L']],
  ['Time & speed', ['hr', 'min', 'day', 'mph', 'km/h', 'ft/min']],
];
const ALL_UNITS = [...new Set(UNIT_GROUPS.flatMap(g => g[1]))];

const newLine = () => ({ id: uid(), cells: [], out: null, label: '' });
const newPage = name => ({ id: uid(), name, lines: [], draft: newLine(), at: 0, edit: null });
const copy = x => JSON.parse(JSON.stringify(x));
const cur = text => text.replace('$', () => settings.currency || '$');       // units are stored with "$"
const uncur = text => (settings.currency && settings.currency !== '$' ? text.replace(settings.currency, () => '$') : text);
const twOf = line => (CROPS[line.crop || settings.crop] || CROPS.wheat).tw;

/** Answers keep more digits than the calculators show: this is where people check their math. */
function num(v) {
  const a = Math.abs(v);
  if (a >= 1e15) return v.toExponential(6).replace('e+', ' × 10^');
  const d = settings.decimals !== 'auto' ? Number(settings.decimals)
    : a >= 100 ? 2 : a >= 1 || a === 0 ? 4 : Math.min(12, 3 - Math.floor(Math.log10(a)));
  const s = v.toLocaleString('en-US', { maximumFractionDigits: d });
  return (s === '-0' ? '0' : s).replace('-', '−');
}
/** "7,200 bu", "$1,250.00/ac" */
function qty(v, u) {
  const unit = unitText(u, v);
  if (!unit.startsWith('$') || /^\$[·²³^]/.test(unit)) return num(v) + (unit ? ' ' + cur(unit) : '');
  const money = Math.abs(v) >= 0.01 || v === 0
    ? Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : num(Math.abs(v));
  return (v < 0 ? '−' : '') + cur('$') + money + unit.slice(1);
}

export function renderPad(view) {
  view.classList.add('full');
  const book = openBook(prefs.get('pad', null), newPage);
  let S = book.pages.find(p => p.id === book.current);      // the page on screen
  let undoStack = [], redoStack = [], closeSheet = null, dragging = false, gone = false;

  const active = () => (S.edit && S.lines.find(l => l.id === S.edit.id)) || S.draft;
  const answer = line => solve(line, S.lines, twOf);
  const save = () => { if (!gone) prefs.set('pad', book); };

  /** Every change goes through here, so every change can be undone. */
  function change(fn) {
    const before = copy(S);
    fn();
    undoStack.push(before); redoStack = [];
    if (undoStack.length > 200) undoStack.shift();
    save(); draw();
  }
  function step(from, to) {
    if (gone || !from.length) return;
    to.push(copy(S));
    const name = S.name;                                    // renaming isn't part of undo
    Object.assign(S, from.pop(), { name });
    save(); draw();
  }

  // ---------- keys ----------
  function key(k) {
    const line = active();
    if (k === '=') return enter();
    if (k === 'clear') { if (line.cells.length) change(() => { line.cells = []; S.at = 0; if (line === S.draft) S.draft = newLine(); }); return; }
    // starting a line with + − × ÷ carries on from the last answer, like a desk calculator
    let cells = line.cells, at = S.at;
    if (!cells.length && line === S.draft && ['+', '-', '*', '/', '²', '%'].includes(k) && S.lines.length) {
      const last = S.lines[S.lines.length - 1];
      if (answer(last).ok) { cells = [{ r: last.id }]; at = 1; }
    }
    const r = press(cells, at, k);
    if (r.cells.length === line.cells.length && r.at === S.at && JSON.stringify(r.cells) === JSON.stringify(line.cells)) return;
    change(() => { line.cells = r.cells; S.at = r.at; });
    showActive();
  }

  function enter() {
    const line = active(), r = answer(line);
    if (r.empty) { toast(S.edit ? 'Type an equation, or tap Cancel' : 'Type an equation first'); return; }
    if (!r.ok) { toast(r.error); return; }
    change(() => {
      line.cells = tidy(line.cells);
      if (S.edit) S.edit = null;
      else { S.lines.push(line); S.draft = newLine(); }
      S.at = S.draft.cells.length;
    });
    if (line === S.lines[S.lines.length - 1]) showActive();
  }

  function moveCaret(d) {
    const cells = active().cells;
    let at = S.at + d;
    if (cells[at]?.u) at += d;
    S.at = Math.max(0, Math.min(cells.length, at));
    save(); draw(); showActive();
  }

  // ---------- drawing ----------
  const list = h('div.pad-lines');
  const page = h('div.pad-page', list);
  const caret = () => h('span.pad-caret', { 'aria-hidden': 'true' });

  /** The written equation. opts.at: caret position; opts.tap(part): make the numbers tappable. */
  function eqEls(line, opts = {}) {
    const els = [];
    for (const p of parts(line.cells)) {
      if (opts.at === p.i) els.push(caret());
      if (p.t === 'num') {
        const dot = p.s.indexOf('.'), whole = dot < 0 ? p.s.length : dot;
        const digits = [];
        [...p.s].forEach((c, k) => {
          if (k && opts.at === p.i + k) digits.push(caret());
          const comma = k < whole - 1 && (whole - 1 - k) % 3 === 0;
          digits.push(h('span', { 'data-i': String(p.i + k) }, c + (comma ? ',' : '')));
        });
        const money = p.unit && p.unit.startsWith('$'), unit = p.unit ? cur(money ? p.unit.slice(1) : ' ' + p.unit) : '';
        const wrap = p.unit && line.cells[p.end + 1] === '²';   // (30 ft)², not 30 ft²
        const el = h((opts.tap ? 'button' : 'span') + '.pad-num' + (opts.sel === p.i ? '.on' : ''),
          opts.tap ? { type: 'button', on: { click: () => opts.tap(p) } } : { 'data-part': String(p.i) },
          wrap ? '(' : null, money ? h('span.pad-unit', cur('$')) : null, digits, unit ? h('span.pad-unit', { 'data-i': String(p.end) }, unit) : null, wrap ? ')' : null);
        els.push(el);
      } else if (p.t === 'ref') {
        const src = S.lines.find(l => l.id === p.id), a = src && answer(src);
        els.push(h('span.pad-ref', { 'data-i': String(p.i) }, a && a.ok ? qty(a.v, a.u) : '?'));
      } else if (p.t === 'sym') {
        const op = SYM[p.s] && !(p.s === '-' && (p.i === 0 || ['+', '-', '*', '/', '(', '√'].includes(line.cells[p.i - 1])));
        els.push(h(op ? 'span.pad-op' : 'span.pad-sym', { 'data-i': String(p.i) }, SYM[p.s] || p.s));
      }
    }
    if (opts.at === line.cells.length) els.push(caret());
    return els;
  }

  function notes(line, r) {
    const out = [];
    if (r.mixed) out.push(h('div.pad-warn', `${cur(r.mixed)} don’t add together`));
    if (r.clash) out.push(h('div.pad-warn', `These units work out to ${cur(r.clash)}`));
    if (r.via === 'weight') out.push(h('div.pad-note', `${CROPS[line.crop || settings.crop]?.label || 'Wheat'}, ${twOf(line)} lb/bu`));
    return out;
  }

  function lineEl(line) {
    const isActive = line === active(), r = answer(line);
    const showErr = !r.ok && !r.empty && (!isActive || r.error !== 'Not finished');
    const el = h('div.pad-line' + (isActive ? '.active' : '') + (line === S.draft ? '.draft' : ''), { 'data-id': line.id },
      line === S.draft ? h('span.pad-grip') : gripEl(line),
      h('div.pad-write', {
        role: 'button', tabindex: '0', 'aria-label': 'Equation. Tap for units and options',
        on: {
          click: e => tapLine(line, e),
          keydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openLine(line); } },
        },
      },
      line.label ? h('div.pad-label', line.label) : null,
      h('div.pad-row',
        h('div.pad-eq', eqEls(line, isActive ? { at: S.at } : {})),
        r.ok ? h('div.pad-ans' + (isActive ? '.live' : ''), h('span', '= '), h('b', { 'data-part': 'ans' }, qty(r.v, r.u))) : null),
      showErr ? h('div.pad-warn', r.error) : null,
      r.ok ? notes(line, r) : null));
    return el;
  }

  function draw() {
    if (dragging) return;
    const lines = S.lines.map(lineEl);
    list.replaceChildren(...lines, ...(S.edit && !S.draft.cells.length ? [] : [lineEl(S.draft)]));
    drawTools();
  }

  function showActive() {
    list.querySelector('.pad-line.active')?.scrollIntoView({ block: 'nearest' });
  }

  // ---------- right side of the title: Units, and Cancel while editing ----------
  const tools = h('div.pad-tools');
  function drawTools() {
    const line = active();
    tools.replaceChildren(...[
      S.edit ? h('button', { type: 'button', 'aria-label': 'Cancel editing', on: { click: cancelEdit } }, 'Cancel') : null,
      line.cells.length ? h('button', { type: 'button', on: { click: () => openLine(line, lastNumber(line)) } }, 'Units') : null,
    ].filter(Boolean));
  }
  /** The number the caret is in or just after. */
  function lastNumber(line) {
    const before = parts(line.cells).filter(p => p.t === 'num' && p.i < Math.max(1, S.at));
    return before.length ? before[before.length - 1].i : 'ans';
  }

  // ---------- editing ----------
  function startEdit(line) {
    change(() => { S.edit = { id: line.id, was: copy(line) }; S.at = line.cells.length; });
    showActive();
  }
  function cancelEdit() {
    change(() => {
      const i = S.lines.findIndex(l => l.id === S.edit.id);
      if (i >= 0) S.lines[i] = S.edit.was;
      S.edit = null; S.at = S.draft.cells.length;
    });
  }

  function tapLine(line, e) {
    // while editing, a tap puts the cursor there; otherwise it opens the options
    if (S.edit && line === active()) {
      const t = e.target.closest('[data-i]');
      let at = line.cells.length;
      if (t) {
        const box = t.getBoundingClientRect();
        at = Number(t.dataset.i) + (e.clientX > box.left + box.width / 2 ? 1 : 0);
      }
      S.at = settle(line.cells, at);
      save(); draw();
      return;
    }
    const part = e.target.closest('[data-part]')?.dataset.part;
    openLine(line, part && part !== 'ans' ? Number(part) : 'ans');
  }

  // ---------- the options sheet: units for any part or the answer, plus edit / copy / delete ----------
  function openLine(line, sel = 'ans') {
    if (!line.cells.length) return;
    const id = line.id;
    const body = h('div');
    const get = () => S.lines.find(l => l.id === id) || (S.draft.id === id ? S.draft : null);

    const setPart = text => {
      const l = get();
      change(() => {
        if (sel === 'ans') { l.out = text; return; }
        const before = l.cells.length;
        l.cells = setUnit(l.cells, sel, text);
        if (l === active() && S.at > sel) S.at = Math.max(0, Math.min(l.cells.length, S.at + l.cells.length - before));
        S.at = settle(active().cells, S.at);
      });
      drawBody();
    };

    const drawBody = () => {
      const l = get();
      if (!l) return;
      const r = answer(l);
      if (!r.ok && sel === 'ans') sel = parts(l.cells).find(p => p.t === 'num')?.i ?? 'ans';
      const part = sel === 'ans' ? null : parts(l.cells).find(p => p.t === 'num' && p.i === sel);
      const now = sel === 'ans' ? l.out : part?.unit;
      const same = (a, b) => !!a && !!b && unitText(parseUnit(a) || {}) === unitText(parseUnit(b) || {});
      const chip = (text, label, on) => h('button.chip' + (on ? '.on' : ''), { type: 'button', 'aria-pressed': String(on), on: { click: () => setPart(text) } }, label);
      const group = (title, units) => [h('div.ts-label', title), h('div.pad-chips', units.map(u => chip(u, cur(u), same(now, u))))];

      const own = h('input.text-input', { type: 'text', maxlength: 24, placeholder: 'Your own, like bins or jugs/ac', autocapitalize: 'none', autocomplete: 'off', 'aria-label': 'Your own unit' });
      if (now && !ALL_UNITS.some(u => same(u, now))) own.value = cur(now);
      const setOwn = () => {
        const text = uncur(own.value.trim());
        if (!text) return;
        if (!parseUnit(text)) { toast('Use words only, like bins or bu/bin'); return; }
        setPart(text);
      };
      own.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); setOwn(); } });

      let choices;
      if (sel === 'ans') {
        const auto = r.ok ? unitText(r.auto || {}) : '';
        const fits = auto ? ALL_UNITS.filter(u => convertQty({ v: 1, u: r.auto }, parseUnit(u), 1) && unitText(parseUnit(u)) !== auto) : [];
        const allSet = parts(l.cells).every(p => p.t !== 'num' || p.unit);
        choices = [
          h('div.pad-chips', chip(null, auto ? `${cur(auto)} (worked out)` : 'No unit', !l.out)),
          fits.length ? group('Convert to', fits) : null,
          r.via === 'weight' ? [h('div.ts-label', 'Test weight'), h('div.pad-chips', Object.entries(CROPS).map(([cid, c]) => {
            const on = (l.crop || settings.crop) === cid;
            return h('button.chip' + (on ? '.on' : ''), { type: 'button', 'aria-pressed': String(on), on: { click: () => { change(() => { get().crop = cid; }); drawBody(); } } }, `${c.label} ${c.tw}`);
          }))] : null,
          auto && allSet ? null : UNIT_GROUPS.map(g => group(auto ? `Label as: ${g[0].toLowerCase()}` : g[0], g[1])),
        ];
      } else {
        choices = [h('div.pad-chips', chip(null, 'No unit', !now)), UNIT_GROUPS.map(g => group(...g))];
      }

      const act = (name, label, fn, cls = '') => h('button' + cls, { type: 'button', on: { click: fn } }, icon(name), label);
      const committed = l !== S.draft;
      body.replaceChildren(...[
        h('div.pad-big',
          h('span', eqEls(l, { sel, tap: p => { sel = p.i; drawBody(); } })),
          r.ok ? h('span.pad-bigans', ' = ', h('button.pad-num.ans' + (sel === 'ans' ? '.on' : ''), { type: 'button', on: { click: () => { sel = 'ans'; drawBody(); } } }, qty(r.v, r.u))) : null),
        ...(r.ok ? notes(l, r) : []),
        h('div.pad-acts',
          committed ? act('edit', 'Edit', () => { close(); startEdit(get()); }) : null,
          act('text', l.label ? 'Rename' : 'Name', async () => {
            close();
            const name = await promptSheet('Name this line', get()?.label || '', 'Save', { placeholder: 'North quarter' });
            if (name && get()) change(() => { get().label = name; });
          }),
          committed && r.ok ? act('plus', 'Use answer', () => { close(); useAnswer(get()); }) : null,
          committed ? act('dup', 'Copy', () => {
            close();
            change(() => { const i = S.lines.indexOf(get()); S.lines.splice(i + 1, 0, { ...copy(get()), id: uid() }); });
          }) : null,
          act('trash', 'Delete', () => { close(); remove(get()); }, '.danger')),
        h('h3', sel === 'ans' ? 'Unit for the answer' : `Unit for ${part ? num(parseFloat(part.s)) : ''}`),
        h('div.pad-own', own, h('button.btn.small', { type: 'button', on: { click: setOwn } }, 'Set')),
        h('div.pad-choices', choices.flat(3).filter(Boolean)),
        h('button.btn.primary.pad-done', { type: 'button', on: { click: () => close() } }, 'Done'),
      ]);
    };

    const close = openSheet(() => [body]);
    closeSheet = close;
    drawBody();
  }

  function useAnswer(src) {
    const line = active();
    if (S.edit && dependsOn(src, line.id, S.lines)) { toast('That line already uses this one'); return; }
    const r = press(line.cells, S.at, { r: src.id });
    change(() => { line.cells = r.cells; S.at = r.at; });
    showActive();
  }

  function remove(line) {
    if (!line) return;
    const a = answer(line);
    change(() => {
      if (line === S.draft) { S.draft = newLine(); if (!S.edit) S.at = 0; return; }
      if (S.edit?.id === line.id) { S.edit = null; S.at = S.draft.cells.length; }
      // lines that used this answer keep its value as a plain number
      const value = a.ok ? Math.abs(a.v).toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 12, maximumFractionDigits: 12 }) : '0';
      const unit = a.ok ? unitText(a.u) : '';
      const plain = [...(a.ok && a.v < 0 ? ['(', '-'] : []), ...value, ...(unit ? [{ u: unit }] : []), ...(a.ok && a.v < 0 ? [')'] : [])];
      const act = active();
      for (const l of [...S.lines, S.draft]) {
        for (let i = l.cells.length - 1; i >= 0; i--) {
          if (l.cells[i].r !== line.id) continue;
          l.cells.splice(i, 1, ...plain);
          if (l === act && S.at > i) S.at += plain.length - 1;
        }
      }
      S.lines = S.lines.filter(l => l !== line);
    });
    toast('Deleted', { label: 'Undo', fn: () => step(undoStack, redoStack) });
  }

  // ---------- moving lines ----------
  function gripEl(line) {
    return h('button.pad-grip', {
      type: 'button', 'aria-label': 'Drag to move. Arrow keys also move it',
      on: {
        pointerdown: e => startDrag(e, line),
        keydown: e => {
          const d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0, i = S.lines.indexOf(line);
          if (!d) return;
          e.preventDefault(); e.stopPropagation();
          if (i + d < 0 || i + d >= S.lines.length) return;
          change(() => { S.lines.splice(i, 1); S.lines.splice(i + d, 0, line); });
          list.querySelector(`[data-id="${line.id}"] .pad-grip`)?.focus();
        },
      },
    }, svg('<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/>'));
  }

  function startDrag(e, line) {
    if (dragging || (e.button && e.button !== 0)) return;
    e.preventDefault();
    const el = list.querySelector(`[data-id="${line.id}"]`);
    const pid = e.pointerId;
    let y = e.clientY, raf = 0;
    const grab = e.clientY - el.getBoundingClientRect().top;
    dragging = true;
    el.classList.add('dragging');

    const place = () => {
      el.style.transform = '';
      const want = y - grab;
      // step past neighbours whose middle the dragged line has crossed (they move, so the finger keeps hold of this one)
      for (;;) {
        const prev = el.previousElementSibling, next = el.nextElementSibling;
        if (prev && want < prev.getBoundingClientRect().top + prev.offsetHeight / 2) { el.after(prev); continue; }
        if (next?.dataset.id && !next.classList.contains('draft')
          && want + el.offsetHeight > next.getBoundingClientRect().top + next.offsetHeight / 2) { el.before(next); continue; }
        break;
      }
      el.style.transform = `translateY(${want - el.getBoundingClientRect().top}px)`;
    };
    const tick = () => {                                      // scroll when held near the top or bottom
      const box = page.getBoundingClientRect();
      const d = y < box.top + 36 ? -7 : y > box.bottom - 36 ? 7 : 0;
      if (d) { page.scrollTop += d; place(); }
      raf = requestAnimationFrame(tick);
    };
    const move = ev => { if (ev.pointerId === pid) { y = ev.clientY; place(); } };
    const end = ev => {
      if (ev.pointerId !== pid) return;
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      dragging = false;
      const order = [...list.querySelectorAll('.pad-line:not(.draft)')].map(x => x.dataset.id);
      if (ev.type === 'pointerup' && order.some((id, i) => S.lines[i].id !== id)) {
        change(() => { S.lines = order.map(id => S.lines.find(l => l.id === id)); });
      } else draw();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    raf = requestAnimationFrame(tick);
  }

  // ---------- a real keyboard, on a PC ----------
  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || document.getElementById('sheet-root').classList.contains('sheet-open')) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.target.closest('input, textarea')) { e.preventDefault(); e.shiftKey ? step(redoStack, undoStack) : step(undoStack, redoStack); }
      return;
    }
    const k = { Enter: '=', '=': '=', Backspace: 'back', Delete: 'clear', x: '*', X: '*', '^': '²', ',': null }[e.key] ?? e.key;
    if (e.key === 'Enter' && e.target.closest('button, a')) return;
    if (k === 'ArrowLeft' || k === 'ArrowRight') { e.preventDefault(); moveCaret(k === 'ArrowLeft' ? -1 : 1); return; }
    if (KEYS.some(x => x[0] === k)) { e.preventDefault(); key(k); }
  }
  window.addEventListener('keydown', onKey);

  // ---------- pages ----------
  const isEmpty = p => !p.lines.length && !p.draft.cells.length;
  function showPage(p) {
    S = p; book.current = p.id;
    undoStack = []; redoStack = [];
    save(); draw(); drawTitle();
    page.scrollTop = page.scrollHeight;
    if (S.edit) showActive();
  }
  async function addPage() {
    let n = book.pages.length + 1;
    while (book.pages.some(p => p.name === `Page ${n}`)) n++;
    const name = await promptSheet('Name the new page', `Page ${n}`, 'Add page', { select: true });
    if (!name || gone) return;
    const p = newPage(name);
    book.pages.push(p);
    showPage(p);
  }
  async function renamePage(p) {
    const name = await promptSheet('Rename page', p.name, 'Save', { select: true });
    if (!name || gone) return;
    p.name = name;
    save(); drawTitle();
  }
  function copyPage(p) {
    const q = { ...copy(p), id: uid(), name: `${p.name} copy` };
    book.pages.splice(book.pages.indexOf(p) + 1, 0, q);
    showPage(q);
    toast(`Now on ${q.name}`);
  }
  async function deletePage(p) {
    if (!isEmpty(p) && !await confirmSheet(`Delete ${p.name}?`, 'This deletes the page and everything on it.')) return;
    if (gone) return;
    const i = book.pages.indexOf(p);
    book.pages.splice(i, 1);
    const spare = book.pages.length ? null : newPage('Page 1');
    if (spare) book.pages.push(spare);
    if (p === S) showPage(book.pages[Math.min(i, book.pages.length - 1)]); else save();
    toast('Page deleted', {
      label: 'Undo', fn: () => {
        if (gone) return;
        if (spare && isEmpty(spare)) book.pages.splice(book.pages.indexOf(spare), 1);
        book.pages.splice(i, 0, p);
        showPage(p);
      },
    });
  }

  function pagesSheet() {
    closeSheet = openSheet(close => [
      h('h3', 'Pages'),
      ...book.pages.map(p => {
        const last = p.lines[p.lines.length - 1], a = last && solve(last, p.lines, twOf);
        const sub = !last ? 'Empty' : `${p.lines.length} ${p.lines.length === 1 ? 'line' : 'lines'}${a.ok ? `, last answer ${qty(a.v, a.u)}` : ''}`;
        return h('div.pad-pagerow',
          h('button.list-item' + (p === S ? '.on' : ''), { type: 'button', 'aria-current': p === S ? 'page' : null, on: { click: () => { close(); if (p !== S) showPage(p); } } },
            h('div.li-main', h('div.li-title', p.name), h('div.li-sub', sub)), p === S ? icon('check') : null),
          h('button.icon-btn', { type: 'button', 'aria-label': `Options for ${p.name}`, on: { click: () => { close(); pageMenu(p); } } }, icon('more')));
      }),
      h('button.btn.primary.pad-done', { type: 'button', on: { click: () => { close(); addPage(); } } }, icon('plus'), 'New page'),
    ]);
  }
  function pageMenu(p) {
    closeSheet = openSheet(close => {
      const item = (name, label, fn) => h('button.list-item', { type: 'button', on: { click: () => { close(); fn(); } } }, icon(name), h('div.li-main', h('div.li-title', label)));
      return [
        h('h3', p.name),
        item('edit', 'Rename', () => renamePage(p)),
        item('dup', 'Make a copy', () => copyPage(p)),
        p === S && !isEmpty(p) ? item('eraser', 'Clear all lines', clearPage) : null,
        item('trash', 'Delete page', () => deletePage(p)),
      ];
    });
  }
  /** The tab bar is hidden here, so this is the way to the rest of the app. */
  function appMenu() {
    closeSheet = openSheet(close => [
      h('h3', 'Go to'),
      ...[['calc', 'Calculators', '#/'], ['book', 'Notebook', '#/notebook'], ['settings', 'Settings', '#/settings']].map(([ic, label, href]) =>
        h('a.list-item', { href, on: { click: close } }, icon(ic), h('div.li-main', h('div.li-title', label)), icon('chevR'))),
      h('button.list-item', { type: 'button', on: { click: () => { close(); cornerBar(); } } }, icon('fit'), h('div.li-main', h('div.li-title', 'Fit keys to screen corners'))),
    ]);
  }

  // ---------- bottom keys that follow the screen's rounded corners ----------
  // Phones don't tell web pages their corner radius, so it starts from a guess and is set by eye.
  // Kept apart for the installed app and the browser, where the page may not reach the screen's edge.
  const installed = navigator.standalone === true || !!window.matchMedia?.('(display-mode: standalone), (display-mode: fullscreen)').matches;
  const CORNER = installed ? 'padCorner.app' : 'padCorner.web';
  function cornerGuess() {
    if (!installed) return 0;
    if (!/iPhone|iPad|iPod/.test(navigator.userAgent)) return /Android/.test(navigator.userAgent) ? 36 : 0;
    const probe = h('div', { style: { position: 'fixed', visibility: 'hidden', height: 'var(--safe-bottom)' } });
    view.append(probe);
    const homeBar = probe.offsetHeight > 0;                 // iPhones with a home button have square corners
    probe.remove();
    return homeBar ? 50 : 0;
  }
  function fitCorners(radius = prefs.get(CORNER, null) ?? cornerGuess()) {
    root.classList.toggle('fit', radius > 0);
    root.style.setProperty('--screen-r', radius + 'px');
    return radius;
  }
  function cornerBar() {
    bottom.querySelector('.pad-corner')?.remove();
    const slider = h('input', {
      type: 'range', min: '0', max: '80', step: '1', 'aria-label': 'Screen corner roundness',
      on: { input: () => { prefs.set(CORNER, Number(slider.value)); fitCorners(); } },
    });
    slider.value = String(fitCorners());
    const bar = h('div.pad-corner', h('span', 'Corners'), slider, h('button', { type: 'button', on: { click: () => bar.remove() } }, 'Done'));
    bottom.prepend(bar);
  }

  const title = h('button.pad-title', { type: 'button', on: { click: pagesSheet } });
  const drawTitle = () => {
    title.replaceChildren(h('span', S.name), icon('chev'));
    title.setAttribute('aria-label', `${S.name}. Show pages`);
  };

  const clearPage = async () => {
    if (await confirmSheet(`Clear ${S.name}?`, 'This removes every line on this page.', 'Clear')) {
      change(() => { Object.assign(S, { lines: [], draft: newLine(), at: 0, edit: null }); });
      toast('Page cleared', { label: 'Undo', fn: () => step(undoStack, redoStack) });
    }
  };

  let bottom;
  const root = h('div.pad',
    h('div.pad-top',
      h('header.pad-head', h('button.pad-menu', { type: 'button', 'aria-label': 'Menu', on: { click: appMenu } }, icon('menu')), title, tools),
      page),
    bottom = h('div.pad-bottom',
      h('div.pad-keys', KEYS.map(([k, label, cls, name]) => h('button.pad-key' + (cls ? '.' + cls : ''), {
        type: 'button', 'aria-label': name || label,
        on: { pointerdown: e => { if (e.pointerType === 'mouse') e.preventDefault(); }, click: () => key(k) },
      }, label)))));
  view.append(root);
  fitCorners();
  draw(); drawTitle();
  page.scrollTop = page.scrollHeight;
  if (S.edit) showActive();

  return () => { window.removeEventListener('keydown', onKey); if (closeSheet) closeSheet(); save(); gone = true; };
}
