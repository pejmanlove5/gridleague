import { conflicts, geometry } from '../shared/sudoku.js';
import { h } from './h.js';
import { t } from './i18n.js';

/**
 * The sudoku board: rendering, selection, digits, pencil notes, undo and locked hint cells.
 * No network code in here; the screen around it decides what to do with changes.
 */
export function createBoard({ kind, puzzle, values, notes, hints = [], onChange }) {
  const geo = geometry(kind);
  const { n, cells, br, bc, row, col, peers } = geo;
  const given = Array.from(puzzle, Number);
  const vals = values && values.length === cells ? values.slice() : given.slice();
  const nts = notes && notes.length === cells ? notes.slice() : new Array(cells).fill(0);
  const hintDigits = new Map();
  let sel = Math.max(0, given.indexOf(0));
  let noteMode = false;
  let locked = false;
  const history = [];

  for (let i = 0; i < cells; i++) if (given[i]) vals[i] = given[i]; // restored progress can never alter givens
  for (const { cell, digit } of hints) {
    hintDigits.set(cell, digit);
    vals[cell] = digit;
    nts[cell] = 0;
  }

  const el = h('div', { class: 'board', role: 'group', 'aria-label': t('play.board') });
  el.style.setProperty('--n', n);
  el.style.setProperty('--nc', bc);
  const nodes = [];
  const signature = new Array(cells).fill('');
  for (let i = 0; i < cells; i++) {
    const edges = [
      (col[i] + 1) % bc === 0 && col[i] < n - 1 ? 'bx' : '',
      (row[i] + 1) % br === 0 && row[i] < n - 1 ? 'by' : '',
      col[i] === n - 1 ? 'ec' : '',
      row[i] === n - 1 ? 'er' : '',
    ].join(' ');
    const b = h('button', { type: 'button', class: 'cell', tabindex: '-1', dataset: { i, edges } });
    nodes.push(b);
    el.append(b);
  }

  const editable = (i) => !given[i] && !hintDigits.has(i) && !locked;
  const isPeer = (i) => i !== sel && (row[i] === row[sel] || col[i] === col[sel] || geo.box[i] === geo.box[sel]);

  function paint() {
    const bad = conflicts(vals, kind);
    const sv = vals[sel];
    for (let i = 0; i < cells; i++) {
      const v = vals[i];
      let cls = `cell ${nodes[i].dataset.edges}`;
      if (given[i]) cls += ' given';
      else if (hintDigits.has(i)) cls += ' hint';
      else if (v) cls += ' user';
      if (isPeer(i)) cls += ' peer';
      if (v && v === sv && i !== sel) cls += ' same';
      if (bad.has(i)) cls += ' conf';
      if (i === sel) cls += ' sel';
      const sig = `${cls}|${v}|${nts[i]}|${i === sel}`;
      if (sig === signature[i]) continue;
      signature[i] = sig;
      const node = nodes[i];
      node.className = cls;
      node.tabIndex = i === sel ? 0 : -1;
      let label = t('play.cell', { r: row[i] + 1, c: col[i] + 1, v: v || t('play.empty') });
      if (given[i]) label += `, ${t('play.given')}`;
      node.setAttribute('aria-label', label);
      if (v) node.replaceChildren(h('span', { class: 'v' }, String(v)));
      else if (nts[i]) {
        const d = h('div', { class: 'notes' });
        for (let k = 1; k <= n; k++) d.append(h('span', { class: nts[i] & (1 << (k - 1)) ? '' : 'off' }, String(k)));
        node.replaceChildren(d);
      } else node.replaceChildren();
    }
  }

  function changed() {
    paint();
    onChange?.();
  }
  function snapshot() {
    history.push({ vals: vals.slice(), nts: nts.slice() });
    if (history.length > 150) history.shift();
  }

  function select(i, focus = false) {
    sel = Math.min(cells - 1, Math.max(0, i));
    paint();
    if (focus) nodes[sel].focus({ preventScroll: true });
  }
  function move(dr, dc) {
    const r = Math.min(n - 1, Math.max(0, row[sel] + dr));
    const c = Math.min(n - 1, Math.max(0, col[sel] + dc));
    select(r * n + c, true);
  }

  function input(d) {
    if (!editable(sel) || d < 1 || d > n) return false;
    if (noteMode) {
      if (vals[sel]) return false;
      snapshot();
      nts[sel] ^= 1 << (d - 1);
    } else {
      snapshot();
      if (vals[sel] === d) vals[sel] = 0;
      else {
        vals[sel] = d;
        nts[sel] = 0;
        for (const p of peers[sel]) nts[p] &= ~(1 << (d - 1));
      }
    }
    changed();
    return true;
  }

  function erase() {
    if (!editable(sel) || (!vals[sel] && !nts[sel])) return;
    snapshot();
    vals[sel] = 0;
    nts[sel] = 0;
    changed();
  }

  function undo() {
    const s = history.pop();
    if (!s) return;
    for (let i = 0; i < cells; i++) {
      vals[i] = s.vals[i];
      nts[i] = s.nts[i];
    }
    for (const [c, d] of hintDigits) vals[c] = d; // hints are permanent
    changed();
  }

  function applyHint(cell, digit) {
    hintDigits.set(cell, digit);
    vals[cell] = digit;
    nts[cell] = 0;
    for (const p of peers[cell]) nts[p] &= ~(1 << (digit - 1));
    sel = cell;
    changed();
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('.cell');
    if (b) select(Number(b.dataset.i));
  });
  el.addEventListener('keydown', (e) => {
    const k = e.key;
    if (k === 'ArrowUp') move(-1, 0);
    else if (k === 'ArrowDown') move(1, 0);
    else if (k === 'ArrowLeft') move(0, -1);
    else if (k === 'ArrowRight') move(0, 1);
    else if (/^[1-9]$/.test(k)) input(Number(k));
    else if (k === 'Backspace' || k === 'Delete' || k === '0') erase();
    else if (k === 'n' || k === 'N') api.toggleNotes();
    else if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'Z')) undo();
    else return;
    e.preventDefault();
  });

  const api = {
    el,
    select,
    input,
    erase,
    undo,
    applyHint,
    selected: () => sel,
    canHint: () => editable(sel),
    isComplete: () => vals.every((v) => v > 0) && conflicts(vals, kind).size === 0,
    grid: () => vals.join(''),
    progress: () => ({ values: vals.slice(), notes: nts.slice() }),
    counts: () => {
      const c = new Array(n).fill(0);
      for (const v of vals) if (v) c[v - 1]++;
      return c;
    },
    setLocked: (v) => {
      locked = v;
    },
    toggleNotes: () => {
      noteMode = !noteMode;
      api.onMode?.(noteMode);
      return noteMode;
    },
    notesOn: () => noteMode,
    onMode: null,
  };
  paint();
  return api;
}
