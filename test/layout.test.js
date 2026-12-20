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

test('an empty model lays out to empty bounds', () => {
  assert.deepEqual(layoutDiagram({ elements: [] }), {
    items: [],
    bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
    links: [],
  });
});
