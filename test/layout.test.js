import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutDiagram, estimateTextHeight } from '../src/lib/layout.js';

test('children are positioned relative to their parent, and drawn after it', () => {
  const { items, bounds } = layoutDiagram({
    elements: [
      { id: 'child', kind: 'text', parentId: 'parent', x: 20, y: 40, width: 120, text: 'inside' },
      { id: 'parent', kind: 'box', x: 100, y: 50, width: 300, height: 200, text: 'Parent' },
      { id: 'sibling', kind: 'box', x: 0, y: 0, width: 40, height: 30, text: '' },
    ],
  });
  const child = items.find((i) => i.id === 'child');
  assert.equal(child.x, 120);
  assert.equal(child.y, 90);
  assert.ok(items.findIndex((i) => i.id === 'parent') < items.findIndex((i) => i.id === 'child'));
  assert.equal(items[0].depth, 0);
  assert.equal(child.depth, 1);
  assert.equal(items.find((i) => i.id === 'parent').hasChildren, true);
  assert.equal(items.find((i) => i.id === 'sibling').hasChildren, false);
  assert.deepEqual(bounds, { minX: 0, minY: 0, maxX: 400, maxY: 250, width: 400, height: 250 });
});

test('nested offsets accumulate, out-of-order ids still resolve', () => {
  const { items } = layoutDiagram({
    elements: [
      { id: 'leaf', kind: 'box', parentId: 'mid', x: 5, y: 6, width: 10, height: 10, text: '' },
      { id: 'mid', kind: 'box', parentId: 'root', x: 100, y: 200, width: 50, height: 50, text: '' },
      { id: 'root', kind: 'box', x: 1000, y: 2000, width: 400, height: 400, text: '' },
    ],
  });
  const leaf = items.find((i) => i.id === 'leaf');
  assert.equal(leaf.x, 1105);
  assert.equal(leaf.y, 2206);
  assert.equal(leaf.depth, 2);
});

test('text elements without a height are measured from their text and width', () => {
  const h = estimateTextHeight('a'.repeat(30), 140);
  assert.equal(h, 2 * 21);
  const { bounds } = layoutDiagram({
    elements: [{ id: 't', kind: 'text', x: 10, y: 10, width: 140, text: 'a'.repeat(30) }],
  });
  assert.equal(bounds.height, 42);
  assert.equal(bounds.width, 140);
});

test('text wrapping is word-aware, not a plain character count', () => {
  // 50px wide at 7.1px per glyph fits 7 characters: each 4-letter word takes its
  // own line, so three lines — a flat char count would have said two.
  assert.equal(estimateTextHeight('aaaa bbbb cccc', 50), 3 * 21);
  assert.equal(estimateTextHeight('aaaa bbbb', 50), 2 * 21);
  assert.equal(estimateTextHeight('a'.repeat(15), 50), 3 * 21);
});

test('a wrapped child text pushes the rows below it down and grows its box', () => {
  const { items } = layoutDiagram({
    elements: [
      { id: 'box', kind: 'box', x: 0, y: 0, width: 200, height: 120, text: 'Box' },
      { id: 'a', kind: 'text', parentId: 'box', x: 10, y: 30, width: 140, text: 'short' },
      { id: 'b', kind: 'text', parentId: 'box', x: 10, y: 53, width: 140, text: 'a long line that wraps onto two lines here' },
      { id: 'c', kind: 'text', parentId: 'box', x: 10, y: 76, width: 140, text: 'after' },
    ],
  });
  const get = (id) => items.find((i) => i.id === id);
  const a = get('a');
  const b = get('b');
  const c = get('c');
  const box = get('box');
  assert.equal(a.y, 30);
  assert.equal(b.y, 53);
  assert.equal(b.height, 63); // 3 wrapped lines
  assert.equal(c.y, 53 + 63 + 2); // pushed down, original 2px gap kept
  assert.equal(box.height, c.y + c.height + 4); // grew, original 4px bottom padding kept
});

test('auto layout arranges boxes by their grown height (wrapped children never collide)', () => {
  const { items } = layoutDiagram({
    elements: [
      { id: 'a', kind: 'box', x: 0, y: 0, width: 200, height: 100, text: 'A' },
      { id: 'a1', kind: 'text', parentId: 'a', x: 10, y: 30, width: 180, text: 'one line that is long enough to wrap onto two lines in this box' },
      { id: 'a2', kind: 'text', parentId: 'a', x: 10, y: 53, width: 180, text: 'second row' },
      { id: 'b', kind: 'box', x: 0, y: 0, width: 200, height: 100, text: 'B' },
      { id: 'c', kind: 'box', x: 0, y: 0, width: 200, height: 100, text: 'C' },
    ],
    links: [
      { from: 'a', to: 'c' },
      { from: 'b', to: 'c' },
    ],
  });
  const get = (id) => items.find((i) => i.id === id);
  const a = get('a');
  const b = get('b');
  const a2 = get('a2');
  assert.ok(a.height > 100);
  assert.ok(a2.y + a2.height <= a.height);
  // a and b share the first column; b sits below a's grown height.
  assert.equal(a.x, b.x);
  assert.ok(b.y >= a.y + a.height, `b.y=${b.y} a bottom=${a.y + a.height}`);
});

test('an empty model lays out to empty bounds', () => {
  assert.deepEqual(layoutDiagram({ elements: [] }), {
    items: [],
    bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
    links: [],
  });
});
