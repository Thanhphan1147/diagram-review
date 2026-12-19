// Pure layout math for the static renderer: absolute positions from parent
// offsets, bounds, and a render order that keeps parents under their children.

const CHAR_W = 7.1; // average glyph width at 14px IBM Plex Sans
const LINE_H = 21; // 14px * 1.5 line-height

export function estimateTextHeight(text, width) {
  const perLine = Math.max(1, Math.floor(width / CHAR_W));
  let lines = 0;
  for (const para of String(text ?? '').split('\n')) lines += Math.max(1, Math.ceil(para.length / perLine));
  return lines * LINE_H;
}

export function layoutDiagram(model) {
  const elements = Array.isArray(model?.elements) ? model.elements : [];
  const byId = new Map(elements.map((el) => [el.id, el]));
  const abs = new Map();

  function absOf(el) {
    if (abs.has(el.id)) return abs.get(el.id);
    const parent = el.parentId ? byId.get(el.parentId) : null;
    const base = parent ? absOf(parent) : { x: 0, y: 0 };
    const pos = { x: base.x + el.x, y: base.y + el.y };
    abs.set(el.id, pos);
    return pos;
  }

  const childCount = new Map();
  for (const el of elements) {
    if (el.parentId) childCount.set(el.parentId, (childCount.get(el.parentId) ?? 0) + 1);
  }

  function depthOf(el) {
    let d = 0;
    let cur = el;
    const seen = new Set();
    while (cur?.parentId && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = byId.get(cur.parentId);
      d += 1;
    }
    return d;
  }

  const items = elements
    .map((el, index) => {
      const pos = absOf(el);
      const height = el.kind === 'box' ? el.height : (el.height ?? estimateTextHeight(el.text, el.width));
      return {
        id: el.id,
        kind: el.kind,
        parentId: el.parentId ?? null,
        text: el.text ?? '',
        tone: el.tone ?? 'neutral',
        x: pos.x,
        y: pos.y,
        width: el.width,
        height,
        hasChildren: childCount.has(el.id),
        depth: depthOf(el),
        index,
      };
    })
    .sort((a, b) => a.depth - b.depth || a.index - b.index);

  if (items.length === 0) {
    return { items: [], bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 } };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const it of items) {
    minX = Math.min(minX, it.x);
    minY = Math.min(minY, it.y);
    maxX = Math.max(maxX, it.x + it.width);
    maxY = Math.max(maxY, it.y + it.height);
  }
  return { items, bounds: { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY } };
}
