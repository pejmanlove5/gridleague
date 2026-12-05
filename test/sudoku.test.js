import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  KINDS, candidatesMask, conflicts, generatePuzzle, geometry, isSolved, mulberry32, parseGrid, solve,
} from '../shared/sudoku.js';

describe('sudoku engine', () => {
  for (const kind of Object.keys(KINDS)) {
    test(`${kind}: puzzles have exactly one solution and match the clue target`, () => {
      for (const seed of [1, 7, 2026, 987654321]) {
        const { puzzle, solution, clues } = generatePuzzle(kind, seed);
        const cells = KINDS[kind].n ** 2;
        assert.equal(puzzle.length, cells);
        assert.equal(solve(puzzle, kind, { limit: 2 }).count, 1, `seed ${seed} must be unique`);
        assert.equal(solve(puzzle, kind, { limit: 1 }).solution.join(''), solution);
        const given = [...puzzle].filter((c) => c !== '0').length;
        assert.equal(given, clues);
        assert.ok(clues >= KINDS[kind].clues && clues <= KINDS[kind].clues + 4, `clues ${clues} near target`);
        assert.ok(isSolved(parseGrid(solution, kind), kind));
        for (let i = 0; i < cells; i++) if (puzzle[i] !== '0') assert.equal(puzzle[i], solution[i]);
      }
    });

    test(`${kind}: generation is deterministic per seed and differs between seeds`, () => {
      const a = generatePuzzle(kind, 42);
      assert.deepEqual(generatePuzzle(kind, 42), a);
      assert.notEqual(generatePuzzle(kind, 43).puzzle, a.puzzle);
    });
  }

  test('an empty 4x4 grid has many solutions and the solver stops at the limit', () => {
    assert.equal(solve(new Array(16).fill(0), 'quick', { limit: 2 }).count, 2);
    assert.equal(solve(new Array(16).fill(0), 'quick', { limit: 5 }).count, 5);
  });

  test('contradictory grids have no solution', () => {
    const g = new Array(16).fill(0);
    g[0] = 1;
    g[1] = 1;
    assert.equal(solve(g, 'quick').count, 0);
    assert.equal(solve('12', 'quick').count, 0);
  });

  test('conflicts() finds repeated digits in rows, columns and boxes', () => {
    const g = new Array(36).fill(0);
    g[0] = 5; g[5] = 5; // same row
    g[6] = 3; g[30] = 3; // same column
    g[13] = 2; g[20] = 2; // same box (2 rows x 3 cols), different row and column
    const bad = conflicts(g, 'mini');
    for (const i of [0, 5, 6, 30, 13, 20]) assert.ok(bad.has(i), `cell ${i}`);
    assert.equal(bad.size, 6);
    assert.equal(conflicts(new Array(36).fill(0), 'mini').size, 0);
  });

  test('geometry: box layout of a 6x6 board is 2 rows by 3 columns', () => {
    const { box } = geometry('mini');
    assert.deepEqual([...box.slice(0, 6)], [0, 0, 0, 1, 1, 1]);
    assert.deepEqual([...box.slice(6, 12)], [0, 0, 0, 1, 1, 1]);
    assert.deepEqual([...box.slice(12, 18)], [2, 2, 2, 3, 3, 3]);
  });

  test('candidatesMask() excludes digits seen by peers', () => {
    const g = new Array(16).fill(0);
    g[1] = 1; g[4] = 2; g[5] = 3;
    assert.equal(candidatesMask(g, 'quick', 0), 0b1000); // only 4 is left
  });

  test('parseGrid rejects bad input', () => {
    assert.equal(parseGrid('123', 'quick'), null);
    assert.equal(parseGrid('9'.repeat(16), 'quick'), null);
    assert.equal(parseGrid('x'.repeat(16), 'quick'), null);
    assert.equal(parseGrid(null, 'quick'), null);
  });

  test('mulberry32 is reproducible and spread over [0,1)', () => {
    const a = mulberry32(5);
    const b = mulberry32(5);
    for (let i = 0; i < 50; i++) {
      const x = a();
      assert.equal(x, b());
      assert.ok(x >= 0 && x < 1);
    }
  });
});
