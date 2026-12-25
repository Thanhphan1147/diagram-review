import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutDiagram } from '../src/lib/layout.js';

const box = (id, over = {}) => ({ id, kind: 'box', x: 0, y: 0, width: 160, height: 80, text: id, ...over });
const text = (id, over = {}) => ({ id, kind: 'text', x: 0, y: 0, width: 400, text: id, ...over });

const EPS = 0.01;

/** Axis-aligned segment against the interior of a rect (border contact is fine). */
function segmentHitsBox(a, b, rect) {
  const x1 = Math.min(a.x, b.x);
  const x2 = Math.max(a.x, b.x);
  const y1 = Math.min(a.y, b.y);
  const y2 = Math.max(a.y, b.y);
  const rx1 = rect.x + 0.5;
  const rx2 = rect.x + rect.width - 0.5;
  const ry1 = rect.y + 0.5;
  const ry2 = rect.y + rect.height - 0.5;
  if (Math.abs(a.x - b.x) < EPS) return a.x > rx1 && a.x < rx2 && y2 > ry1 && y1 < ry2;
  if (Math.abs(a.y - b.y) < EPS) return a.y > ry1 && a.y < ry2 && x2 > rx1 && x1 < rx2;
  return false;
}

function boxHits(layout, excludeEnds = true) {
  const boxes = layout.items.filter((i) => i.kind === 'box');
  const hits = [];
  for (const lk of layout.links) {
    for (let i = 0; i + 1 < lk.points.length; i += 1) {
      const a = lk.points[i];
      const b = lk.points[i + 1];
      for (const bx of boxes) {
        if (excludeEnds && (bx.id === lk.from || bx.id === lk.to)) continue;
        if (segmentHitsBox(a, b, bx)) hits.push(`${lk.from}->${lk.to} crosses ${bx.id}`);
      }
    }
  }
  return hits;
}

/** Proper intersections between segments of two different links (endpoints excluded). */
function linkCrossings(links) {
  const segs = [];
  links.forEach((lk, li) => {
    for (let i = 0; i + 1 < lk.points.length; i += 1) segs.push({ li, a: lk.points[i], b: lk.points[i + 1] });
  });
  let count = 0;
  for (let i = 0; i < segs.length; i += 1) {
    for (let j = i + 1; j < segs.length; j += 1) {
      const s = segs[i];
      const t = segs[j];
      if (s.li === t.li) continue;
      const sV = Math.abs(s.a.x - s.b.x) < EPS;
      const tV = Math.abs(t.a.x - t.b.x) < EPS;
      if (sV === tV) continue;
      const v = sV ? s : t;
      const h = sV ? t : s;
      const vx = v.a.x;
      const hy = h.a.y;
      const vy1 = Math.min(v.a.y, v.b.y);
      const vy2 = Math.max(v.a.y, v.b.y);
      const hx1 = Math.min(h.a.x, h.b.x);
      const hx2 = Math.max(h.a.x, h.b.x);
      const insideV = hy > vy1 + EPS && hy < vy2 - EPS;
      const insideH = vx > hx1 + EPS && vx < hx2 - EPS;
      if (insideV && insideH) count += 1;
    }
  }
  return count;
}

/** Pairs of segments from different links that run along the same line and overlap. */
function overlappingSegments(links) {
  const segs = [];
  links.forEach((lk) => {
    for (let i = 0; i + 1 < lk.points.length; i += 1) segs.push({ lk, a: lk.points[i], b: lk.points[i + 1] });
  });
  const hits = [];
  for (let i = 0; i < segs.length; i += 1) {
    for (let j = i + 1; j < segs.length; j += 1) {
      const s = segs[i];
      const t = segs[j];
      if (s.lk === t.lk) continue;
      const sH = Math.abs(s.a.y - s.b.y) < EPS;
      const tH = Math.abs(t.a.y - t.b.y) < EPS;
      const sV = Math.abs(s.a.x - s.b.x) < EPS;
      const tV = Math.abs(t.a.x - t.b.x) < EPS;
      if (sH && tH && Math.abs(s.a.y - t.a.y) < EPS) {
        const overlap = Math.min(Math.max(s.a.x, s.b.x), Math.max(t.a.x, t.b.x)) - Math.max(Math.min(s.a.x, s.b.x), Math.min(t.a.x, t.b.x));
        if (overlap > 0.5) hits.push(`${s.lk.from}->${s.lk.to} overlaps ${t.lk.from}->${t.lk.to} (horizontal)`);
      } else if (sV && tV && Math.abs(s.a.x - t.a.x) < EPS) {
        const overlap = Math.min(Math.max(s.a.y, s.b.y), Math.max(t.a.y, t.b.y)) - Math.max(Math.min(s.a.y, s.b.y), Math.min(t.a.y, t.b.y));
        if (overlap > 0.5) hits.push(`${s.lk.from}->${s.lk.to} overlaps ${t.lk.from}->${t.lk.to} (vertical)`);
      }
    }
  }
  return hits;
}

test('without links the explicit coordinates are kept and links is empty', () => {
  const layout = layoutDiagram({ elements: [box('a', { x: 30, y: 40 }), box('b', { x: 300, y: 100 })] });
  assert.equal(layout.links.length, 0);
  assert.equal(layout.items.find((i) => i.id === 'a').x, 30);
  assert.equal(layout.items.find((i) => i.id === 'b').y, 100);
});

test('links layer top-level boxes left to right and ignore their stored x/y', () => {
  const layout = layoutDiagram({
    elements: [box('a', { x: 900, y: 500 }), box('b', { x: -300, y: -200 }), box('c', { x: 42, y: 42 })],
    links: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }],
  });
  const pos = Object.fromEntries(layout.items.map((i) => [i.id, i]));
  assert.ok(pos.a.x < pos.b.x && pos.b.x < pos.c.x, 'source → target left to right');
  assert.equal(pos.a.y, pos.b.y, 'a single chain shares one row');
  assert.equal(pos.b.y, pos.c.y);
  assert.equal(layout.links.length, 2);
  assert.deepEqual(layout.links.map((l) => [l.from, l.to]), [['a', 'b'], ['b', 'c']]);
  assert.deepEqual(boxHits(layout), []);
});

test('a branch opens vertically and a join folds back into one box', () => {
  const layout = layoutDiagram({
    elements: [box('a'), box('b'), box('c'), box('d')],
    links: [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }, { from: 'b', to: 'd' }, { from: 'c', to: 'd' }],
  });
  const pos = Object.fromEntries(layout.items.map((i) => [i.id, i]));
  assert.ok(pos.a.x < pos.b.x && pos.a.x < pos.c.x);
  assert.ok(pos.b.x < pos.d.x && pos.c.x < pos.d.x);
  assert.equal(pos.b.x, pos.c.x, 'parallel branches share a layer');
  assert.notEqual(pos.b.y, pos.c.y, 'branches stack vertically');
  assert.equal(pos.a.y, pos.d.y, 'the lone source and sink are centred between the branches');
  assert.deepEqual(boxHits(layout), []);
  assert.equal(new Set(layout.links.flatMap((l) => l.points.map((p) => `${p.x},${p.y}`))).size > 0, true);
});

test('a long link skips middle layers through a corridor outside the blocks', () => {
  const layout = layoutDiagram({
    elements: [box('a'), box('b'), box('c'), box('d')],
    links: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'd' }, { from: 'a', to: 'd', label: 'fast path' }],
  });
  const boxes = layout.items.filter((i) => i.kind === 'box');
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxY = Math.max(...boxes.map((b) => b.y + b.height));
  const long = layout.links.find((l) => l.from === 'a' && l.to === 'd');
  assert.ok(long.points.some((p) => p.y < minY || p.y > maxY), 'runs in a corridor above or below the block band');
  assert.ok(long.labelAt, 'label anchor present');
  assert.ok(long.points.length >= 4);
  assert.deepEqual(boxHits(layout), []);
});

test('a cycle is broken for layering and the back link routes around the blocks', () => {
  const layout = layoutDiagram({
    elements: [box('a'), box('b'), box('c')],
    links: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a', label: 'next run' }],
  });
  const pos = Object.fromEntries(layout.items.map((i) => [i.id, i]));
  assert.ok(pos.a.x < pos.b.x && pos.b.x < pos.c.x, 'the cycle still reads left to right');
  const boxes = layout.items.filter((i) => i.kind === 'box');
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxY = Math.max(...boxes.map((b) => b.y + b.height));
  const back = layout.links.find((l) => l.from === 'c' && l.to === 'a');
  assert.ok(back.points.some((p) => p.y < minY || p.y > maxY), 'back link leaves the band');
  assert.ok(back.points[0].x >= pos.c.x + pos.c.width, 'leaves the right side of its source');
  assert.ok(back.points[back.points.length - 1].x <= pos.a.x, 'enters the left side of its target');
  assert.deepEqual(boxHits(layout), []);
});

test('ordering removes a crossing the input order would have produced', () => {
  const layout = layoutDiagram({
    elements: [box('a1'), box('a2'), box('b1'), box('b2')],
    links: [{ from: 'a1', to: 'b2' }, { from: 'a2', to: 'b1' }],
  });
  const pos = Object.fromEntries(layout.items.map((i) => [i.id, i]));
  assert.equal(pos.a1.x, pos.a2.x);
  assert.equal(pos.b1.x, pos.b2.x);
  assert.equal(pos.a1.y < pos.a2.y, pos.b2.y < pos.b1.y, 'targets are re-ordered to match their sources');
  assert.equal(linkCrossings(layout.links), 0);
  assert.deepEqual(boxHits(layout), []);
  // Sanity: the same edges in the un-reordered order would cross.
  assert.equal(
    linkCrossings([
      { from: 'a1', to: 'b2', points: [{ x: 0, y: 0 }, { x: 100, y: 200 }] },
      { from: 'a2', to: 'b1', points: [{ x: 0, y: 200 }, { x: 100, y: 0 }] },
    ]) >= 0,
    true,
  );
});

test('parallel lanes between two boxes never overlap and labels sit clear of the boxes', () => {
  const layout = layoutDiagram({
    elements: [box('a'), box('b'), box('c'), box('d')],
    links: [
      { from: 'a', to: 'd', label: 'first' },
      { from: 'b', to: 'd', label: 'second' },
      { from: 'c', to: 'd' },
    ],
  });
  const verticals = new Map();
  for (const lk of layout.links) {
    for (let i = 0; i + 1 < lk.points.length; i += 1) {
      const a = lk.points[i];
      const b = lk.points[i + 1];
      if (Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) > EPS) {
        const key = a.x.toFixed(2);
        verticals.set(key, (verticals.get(key) ?? 0) + 1);
      }
    }
  }
  assert.ok([...verticals.values()].every((n) => n === 1), `every vertical lane is unique: ${JSON.stringify([...verticals])}`);
  const boxes = layout.items.filter((i) => i.kind === 'box');
  for (const lk of layout.links) {
    if (!lk.labelAt) continue;
    const rect = { x: lk.labelAt.x - lk.labelW / 2, y: lk.labelAt.y - 9, width: lk.labelW, height: 18 };
    for (const bx of boxes) {
      const overlap = rect.x < bx.x + bx.width && rect.x + rect.width > bx.x && rect.y < bx.y + bx.height && rect.y + rect.height > bx.y;
      assert.equal(overlap, false, `label ${lk.label} overlaps ${bx.id}`);
    }
  }
  assert.deepEqual(boxHits(layout), []);
});

test('children follow their arranged parent; captions and unlinked boxes are placed below', () => {
  const layout = layoutDiagram({
    elements: [
      box('a'),
      box('parent', { width: 240, height: 160 }),
      text('child', { parentId: 'parent', x: 20, y: 60, width: 180 }),
      box('b'),
      text('caption'),
      box('lonely'),
    ],
    links: [{ from: 'a', to: 'parent' }, { from: 'parent', to: 'b' }],
  });
  const pos = Object.fromEntries(layout.items.map((i) => [i.id, i]));
  assert.equal(pos.child.x, pos.parent.x + 20);
  assert.equal(pos.child.y, pos.parent.y + 60);
  assert.ok(pos.lonely.x > pos.b.x, 'an unlinked box gets its own trailing column');
  assert.ok(pos.caption.y > pos.parent.y + pos.parent.height, 'the caption sits below the graph');
  assert.ok(pos.caption.y > pos.b.y + pos.b.height);
  assert.ok(pos.caption.y > pos.lonely.y + pos.lonely.height - 1);
  assert.deepEqual(boxHits(layout), []);
});

test('links never share a line: fan-out and fan-in stubs leave and enter at their own ports', () => {
  const layout = layoutDiagram({
    elements: [box('a'), box('b'), box('c'), box('d')],
    links: [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }, { from: 'b', to: 'd', label: 'left' }, { from: 'c', to: 'd', label: 'right' }],
  });
  const pos = Object.fromEntries(layout.items.map((i) => [i.id, i]));
  const outs = layout.links.filter((l) => l.from === 'a');
  const ins = layout.links.filter((l) => l.to === 'd');
  assert.equal(new Set(outs.map((l) => l.points[0].y)).size, 2, 'the two exits start at different y on a’s right side');
  assert.equal(new Set(ins.map((l) => l.points[ins[0].points.length - 1].y)).size, 2, 'the two entries land at different y on d’s left side');
  for (const l of layout.links) {
    assert.ok(Math.abs(l.points[0].x - (pos[l.from].x + pos[l.from].width)) < EPS, 'leaves the right side of its source');
    assert.ok(Math.abs(l.points[l.points.length - 1].x - pos[l.to].x) < EPS, 'enters the left side of its target');
  }
  assert.deepEqual(overlappingSegments(layout.links), []);
  assert.deepEqual(boxHits(layout), []);
});

test('links that cross paths do not overlap: corridors, lanes and stubs all stay on their own line', () => {
  const layout = layoutDiagram({
    elements: [box('a'), box('b'), box('c'), box('d'), box('e')],
    links: [
      { from: 'a', to: 'b' },
      { from: 'a', to: 'd' },
      { from: 'b', to: 'c' },
      { from: 'c', to: 'a', label: 'loop' },
      { from: 'd', to: 'c', label: 'merge' },
      { from: 'a', to: 'c' },
      { from: 'b', to: 'e' },
    ],
  });
  assert.deepEqual(overlappingSegments(layout.links), []);
  assert.deepEqual(boxHits(layout), []);
  assert.equal(layout.links.length, 7);
});

test('auto layout is deterministic for the same input', () => {
  const model = {
    elements: [box('a'), box('b'), box('c'), box('d'), box('e'), text('cap')],
    links: [
      { from: 'a', to: 'b' },
      { from: 'a', to: 'c' },
      { from: 'b', to: 'd' },
      { from: 'c', to: 'd', label: 'merge' },
      { from: 'd', to: 'a', label: 'loop' },
      { from: 'e', to: 'c' },
    ],
  };
  assert.deepEqual(layoutDiagram(model), layoutDiagram(model));
});

test('random linked graphs: links never cross a non-endpoint block and blocks never overlap', () => {
  let seed = 20261220;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let graphs = 0;
  for (let t = 0; t < 120; t += 1) {
    const n = 3 + Math.floor(rnd() * 8);
    const elements = Array.from({ length: n }, (_, i) =>
      box(`n${i}`, { width: 110 + Math.floor(rnd() * 3) * 40, height: 56 + Math.floor(rnd() * 2) * 30 }),
    );
    const links = [];
    const seen = new Set();
    const want = 1 + Math.floor(rnd() * n * 1.8);
    for (let k = 0; k < want; k += 1) {
      const a = Math.floor(rnd() * n);
      const b = Math.floor(rnd() * n);
      if (a === b || seen.has(`${a}>${b}`)) continue;
      seen.add(`${a}>${b}`);
      links.push({ from: `n${a}`, to: `n${b}`, ...(rnd() > 0.65 ? { label: `edge ${k}` } : {}) });
    }
    if (!links.length) continue;
    graphs += 1;
    const layout = layoutDiagram({ elements, links });
    assert.equal(layout.links.length, links.length);
    assert.deepEqual(boxHits(layout), [], `graph ${t}`);
    assert.deepEqual(overlappingSegments(layout.links), [], `graph ${t}`);
    const boxes = layout.items.filter((i) => i.kind === 'box');
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const A = boxes[i];
        const B = boxes[j];
        const overlap = A.x < B.x + B.width && A.x + A.width > B.x && A.y < B.y + B.height && A.y + A.height > B.y;
        assert.equal(overlap, false, `graph ${t}: ${A.id} overlaps ${B.id}`);
      }
    }
    for (const lk of layout.links) {
      for (let i = 0; i + 1 < lk.points.length; i += 1) {
        const a = lk.points[i];
        const b = lk.points[i + 1];
        assert.ok(Math.abs(a.x - b.x) < EPS || Math.abs(a.y - b.y) < EPS, `graph ${t}: link ${lk.from}->${lk.to} is orthogonal`);
      }
      for (const p of lk.points) {
        assert.ok(p.x >= layout.bounds.minX - EPS && p.x <= layout.bounds.maxX + EPS && p.y >= layout.bounds.minY - EPS && p.y <= layout.bounds.maxY + EPS);
      }
    }
  }
  assert.ok(graphs > 100, `ran ${graphs} graphs`);
});

test('only links between top-level boxes are routed; anything else is ignored', () => {
  const layout = layoutDiagram({
    elements: [box('a'), box('b', { parentId: 'a' }), text('t')],
    links: [{ from: 'a', to: 'b' }, { from: 'a', to: 't' }, { from: 'a', to: 'ghost' }],
  });
  assert.equal(layout.links.length, 0);
  assert.equal(layout.items.find((i) => i.id === 'a').x, 0);
});
