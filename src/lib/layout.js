// Pure layout math for the static renderer: absolute positions from parent
// offsets, bounds, a render order that keeps parents under their children, and
// — when a model carries `links` — a layered left-to-right auto arrangement
// with orthogonal edge routing that never runs a link through a block.

const CHAR_W = 7.1; // average glyph width at 14px IBM Plex Sans
const LINE_H = 21; // 14px * 1.5 line-height

// Auto-layout spacing (all in stage pixels).
const ROW_GAP = 28; // between boxes stacked in a column
const COL_GAP_MIN = 76; // between columns when no lanes need the room
const LANE_PITCH = 12; // spacing between parallel edge lanes inside a gap
const GAP_MARGIN = 36; // room inside a column gap beyond its lanes
const CORRIDOR_OFFSET = 40; // first corridor lane outside the block band
const CORRIDOR_PITCH = 26; // corridor lanes apart (leaves room for labels)
const LABEL_CHAR_W = 6.3; // edge label glyph width at 11.5px
const LABEL_PAD = 14;

// Greedy word wrap, matching how the browser wraps `white-space: pre-wrap`
// text at spaces (and breaks a word that is wider than the line).
export function estimateTextHeight(text, width) {
  const perLine = Math.max(1, Math.floor(width / CHAR_W));
  let lines = 0;
  for (const para of String(text ?? '').split('\n')) {
    if (para.length <= perLine) {
      lines += 1;
      continue;
    }
    let cur = 0;
    let n = 1;
    for (const word of para.split(' ')) {
      if (word.length === 0) continue;
      const need = cur === 0 ? word.length : cur + 1 + word.length;
      if (need <= perLine) {
        cur = need;
        continue;
      }
      if (word.length > perLine) {
        if (cur > 0) {
          n += 1;
          cur = 0;
        }
        n += Math.floor((word.length - 1) / perLine);
        cur = word.length % perLine || perLine;
        continue;
      }
      n += 1;
      cur = word.length;
    }
    lines += n;
  }
  return lines * LINE_H;
}

function labelWidth(label) {
  return Math.max(18, Math.round(label.length * LABEL_CHAR_W) + LABEL_PAD);
}

/** Drop repeated and collinear vertices from an orthogonal polyline. */
function simplify(points) {
  const dedup = [];
  for (const p of points) {
    const last = dedup[dedup.length - 1];
    if (!last || Math.abs(last.x - p.x) > 0.01 || Math.abs(last.y - p.y) > 0.01) dedup.push({ x: p.x, y: p.y });
  }
  const out = [];
  for (let i = 0; i < dedup.length; i += 1) {
    const prev = out[out.length - 1];
    const cur = dedup[i];
    const next = dedup[i + 1];
    if (prev && next) {
      const collinearH = Math.abs(prev.y - cur.y) < 0.01 && Math.abs(cur.y - next.y) < 0.01;
      const collinearV = Math.abs(prev.x - cur.x) < 0.01 && Math.abs(cur.x - next.x) < 0.01;
      if (collinearH || collinearV) continue;
    }
    out.push(cur);
  }
  return out;
}

/** Point half-way along an orthogonal polyline (by arc length). */
function polylineMidpoint(points) {
  const lengths = [];
  let total = 0;
  for (let i = 0; i + 1 < points.length; i += 1) {
    const d = Math.abs(points[i + 1].x - points[i].x) + Math.abs(points[i + 1].y - points[i].y);
    lengths.push(d);
    total += d;
  }
  if (!total) return { x: points[0].x, y: points[0].y };
  let left = total / 2;
  for (let i = 0; i < lengths.length; i += 1) {
    if (left <= lengths[i]) {
      const a = points[i];
      const b = points[i + 1];
      const t = lengths[i] ? left / lengths[i] : 0;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    left -= lengths[i];
  }
  return { x: points[points.length - 1].x, y: points[points.length - 1].y };
}

/** DFS back edges: they close a cycle and are laid out right-to-left. */
function findBackEdges(n, edges) {
  const adj = Array.from({ length: n }, () => []);
  edges.forEach((e, i) => adj[e.from].push(i));
  const state = new Array(n).fill(0); // 0 new, 1 on stack, 2 done
  const back = new Set();
  for (let s = 0; s < n; s += 1) {
    if (state[s] !== 0) continue;
    const stack = [{ v: s, k: 0 }];
    state[s] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1];
      const out = adj[top.v];
      if (top.k >= out.length) {
        state[top.v] = 2;
        stack.pop();
        continue;
      }
      const ei = out[top.k];
      top.k += 1;
      const to = edges[ei].to;
      if (state[to] === 1) back.add(ei);
      else if (state[to] === 0) {
        state[to] = 1;
        stack.push({ v: to, k: 0 });
      }
    }
  }
  return back;
}

/**
 * Arrange top-level boxes left-to-right in layers derived from the links,
 * order each layer to reduce crossings, then route every link orthogonally.
 * Guarantees: no link segment passes through a block that is not its endpoint;
 * parallel lanes never overlap; deterministic for the same input.
 */
function arrangeGraph(nodes, links) {
  const n = nodes.length;
  const indexOf = new Map(nodes.map((node, i) => [node.id, i]));
  const edges = links.map((l, i) => ({ from: indexOf.get(l.from), to: indexOf.get(l.to), label: l.label ?? '', index: i }));

  const back = findBackEdges(n, edges);

  // --- Layers (longest path over the acyclic remainder) ---
  const layer = new Array(n).fill(0);
  const indeg = new Array(n).fill(0);
  const fadj = Array.from({ length: n }, () => []);
  const involved = new Array(n).fill(false);
  edges.forEach((e, i) => {
    involved[e.from] = true;
    involved[e.to] = true;
    if (!back.has(i)) {
      fadj[e.from].push(e.to);
      indeg[e.to] += 1;
    }
  });
  const queue = [];
  for (let i = 0; i < n; i += 1) if (involved[i] && indeg[i] === 0) queue.push(i);
  let head = 0;
  while (head < queue.length) {
    const v = queue[head];
    head += 1;
    for (const w of fadj[v]) {
      layer[w] = Math.max(layer[w], layer[v] + 1);
      indeg[w] -= 1;
      if (indeg[w] === 0) queue.push(w);
    }
  }
  let maxInvolvedLayer = -1;
  for (let i = 0; i < n; i += 1) if (involved[i]) maxInvolvedLayer = Math.max(maxInvolvedLayer, layer[i]);
  // Unlinked boxes sit in their own trailing column, in input order.
  for (let i = 0; i < n; i += 1) if (!involved[i]) layer[i] = maxInvolvedLayer + 1;
  const maxLayer = Math.max(0, ...layer);

  const byLayer = Array.from({ length: maxLayer + 1 }, () => []);
  for (let i = 0; i < n; i += 1) byLayer[layer[i]].push(i);
  for (const col of byLayer) col.sort((a, b) => a - b);

  // --- Crossing reduction: barycentre sweeps, best ordering kept ---
  const nbrs = Array.from({ length: n }, () => []);
  for (const e of edges) {
    nbrs[e.from].push(e.to);
    nbrs[e.to].push(e.from);
  }
  const orderPos = new Array(n).fill(0);
  const reindex = (cols) => {
    cols.forEach((col) => col.forEach((v, i) => (orderPos[v] = i)));
  };
  reindex(byLayer);

  // Geometric proxy: each node at (layer, its order in the layer).
  const crossings = (cols) => {
    const rank = new Array(n).fill(0);
    cols.forEach((col) => col.forEach((v, i) => (rank[v] = i)));
    const segs = edges.map((e) => ({ x1: layer[e.from], y1: rank[e.from], x2: layer[e.to], y2: rank[e.to], a: e.from, b: e.to }));
    let count = 0;
    for (let i = 0; i < segs.length; i += 1) {
      for (let j = i + 1; j < segs.length; j += 1) {
        const s = segs[i];
        const t = segs[j];
        if (s.a === t.a || s.a === t.b || s.b === t.a || s.b === t.b) continue;
        const d1 = (t.x2 - t.x1) * (s.y1 - t.y1) - (t.y2 - t.y1) * (s.x1 - t.x1);
        const d2 = (t.x2 - t.x1) * (s.y2 - t.y1) - (t.y2 - t.y1) * (s.x2 - t.x1);
        const d3 = (s.x2 - s.x1) * (t.y1 - s.y1) - (s.y2 - s.y1) * (t.x1 - s.x1);
        const d4 = (s.x2 - s.x1) * (t.y2 - s.y1) - (s.y2 - s.y1) * (t.x2 - s.x1);
        if ((d1 > 0) !== (d2 > 0) && (d3 > 0) !== (d4 > 0)) count += 1;
      }
    }
    return count;
  };

  let bestCols = byLayer.map((col) => [...col]);
  let bestScore = crossings(bestCols);
  let cols = byLayer.map((col) => [...col]);
  reindex(cols);

  const sweep = (forward) => {
    if (forward) {
      for (let l = 1; l <= maxLayer; l += 1) {
        const keys = new Map();
        for (const v of cols[l]) {
          const near = nbrs[v].filter((w) => layer[w] === l - 1);
          keys.set(v, near.length ? near.reduce((sum, w) => sum + orderPos[w], 0) / near.length : orderPos[v]);
        }
        cols[l] = [...cols[l]].sort((a, b) => keys.get(a) - keys.get(b) || orderPos[a] - orderPos[b]);
        cols[l].forEach((v, i) => (orderPos[v] = i));
      }
    } else {
      for (let l = maxLayer - 1; l >= 0; l -= 1) {
        const keys = new Map();
        for (const v of cols[l]) {
          const near = nbrs[v].filter((w) => layer[w] === l + 1);
          keys.set(v, near.length ? near.reduce((sum, w) => sum + orderPos[w], 0) / near.length : orderPos[v]);
        }
        cols[l] = [...cols[l]].sort((a, b) => keys.get(a) - keys.get(b) || orderPos[a] - orderPos[b]);
        cols[l].forEach((v, i) => (orderPos[v] = i));
      }
    }
  };

  for (let pass = 0; pass < 4; pass += 1) {
    sweep(true);
    sweep(false);
    const score = crossings(cols);
    if (score < bestScore) {
      bestScore = score;
      bestCols = cols.map((col) => [...col]);
    }
  }
  // Small local improvement: adjacent transposes while the score drops.
  if (n <= 80 && edges.length <= 80) {
    cols = bestCols.map((col) => [...col]);
    reindex(cols);
    for (let round = 0; round < 4; round += 1) {
      let improved = false;
      for (const col of cols) {
        for (let i = 0; i + 1 < col.length; i += 1) {
          [col[i], col[i + 1]] = [col[i + 1], col[i]];
          reindex(cols);
          const score = crossings(cols);
          if (score < bestScore) {
            bestScore = score;
            bestCols = cols.map((c) => [...c]);
            improved = true;
          } else {
            [col[i], col[i + 1]] = [col[i + 1], col[i]];
            reindex(cols);
          }
        }
      }
      if (!improved) break;
    }
  }
  cols = bestCols;
  reindex(cols);

  // --- Column geometry ---
  const colW = new Array(maxLayer + 1).fill(0);
  for (let v = 0; v < n; v += 1) colW[layer[v]] = Math.max(colW[layer[v]], nodes[v].width);
  const VGAP = ROW_GAP;
  const layerH = cols.map((col) => col.reduce((sum, v) => sum + nodes[v].height, 0) + VGAP * Math.max(0, col.length - 1));
  const bandH = Math.max(0, ...layerH);
  const cy = new Array(n).fill(0);
  cols.forEach((col, l) => {
    let y = (bandH - layerH[l]) / 2;
    for (const v of col) {
      cy[v] = y + nodes[v].height / 2;
      y += nodes[v].height + VGAP;
    }
  });

  // --- Classify edges and allocate corridor lanes ---
  const gapKeyBefore = (l) => (l === 0 ? -1 : l - 1);
  const gapKeyAfter = (l) => l; // 0..maxLayer-1 between columns; maxLayer trailing
  const routes = edges.map((e) => {
    const la = layer[e.from];
    const lb = layer[e.to];
    const short = !back.has(e.index) && lb === la + 1;
    return {
      e,
      la,
      lb,
      short,
      side: null,
      corridorY: 0,
      points: [],
      labelAt: null,
      labelW: e.label ? labelWidth(e.label) : 0,
    };
  });
  const corridorTop = [];
  const corridorBottom = [];
  for (const r of routes) {
    if (r.short) continue;
    const topCost = cy[r.e.from] + cy[r.e.to];
    const bottomCost = bandH - cy[r.e.from] + (bandH - cy[r.e.to]);
    if (topCost <= bottomCost) {
      r.side = 'top';
      corridorTop.push(r);
    } else {
      r.side = 'bottom';
      corridorBottom.push(r);
    }
  }
  const laneSort = (a, b) => cy[a.e.from] - cy[b.e.from] || cy[a.e.to] - cy[b.e.to] || a.e.index - b.e.index;
  corridorTop.sort(laneSort).forEach((r, k) => {
    r.corridorY = -(CORRIDOR_OFFSET + k * CORRIDOR_PITCH);
  });
  corridorBottom.sort(laneSort).forEach((r, k) => {
    r.corridorY = bandH + CORRIDOR_OFFSET + k * CORRIDOR_PITCH;
  });

  // --- Ports: links leaving or entering the same side of a box get their own
  // y on that side, so no two links share a stub along the box edge. ---
  const exitRoutes = Array.from({ length: n }, () => []);
  const entryRoutes = Array.from({ length: n }, () => []);
  for (const r of routes) {
    exitRoutes[r.e.from].push(r);
    entryRoutes[r.e.to].push(r);
  }
  // Ports are quantised to two residue classes of a 6px grid: exits sit on
  // multiples of 6, entries on multiples of 6 plus 3. An exit stub and an entry
  // stub therefore never share a y, so no two horizontal stubs can overlap.
  const EXIT_RESIDUE = 0;
  const ENTRY_RESIDUE = 3;
  const portYs = (v, count, residue) => {
    const node = nodes[v];
    const lo = cy[v] - node.height / 2 + 3;
    const hi = cy[v] + node.height / 2 - 3;
    const slots = [];
    for (let y = Math.ceil((lo - residue) / 6) * 6 + residue; y <= hi; y += 6) slots.push(y);
    if (slots.length >= count) {
      const used = new Set();
      const out = [];
      for (let k = 0; k < count; k += 1) {
        const ideal = count === 1 ? cy[v] : lo + ((hi - lo) * (k + 1)) / (count + 1);
        let best = null;
        for (const s of slots) {
          if (used.has(s)) continue;
          if (best === null || Math.abs(s - ideal) < Math.abs(best - ideal)) best = s;
        }
        used.add(best);
        out.push(best);
      }
      return out;
    }
    // Very short box with more links than grid slots: fall back to fractions.
    return Array.from({ length: count }, (_, k) => lo + ((hi - lo) * (k + 1)) / (count + 1));
  };
  for (let v = 0; v < n; v += 1) {
    exitRoutes[v].sort((a, b) => cy[a.e.to] - cy[b.e.to] || a.e.index - b.e.index);
    const sy = portYs(v, exitRoutes[v].length, EXIT_RESIDUE);
    exitRoutes[v].forEach((r, k) => {
      r.sy = sy[k];
    });
    entryRoutes[v].sort((a, b) => cy[a.e.from] - cy[b.e.from] || a.e.index - b.e.index);
    const ty = portYs(v, entryRoutes[v].length, ENTRY_RESIDUE);
    entryRoutes[v].forEach((r, k) => {
      r.ty = ty[k];
    });
  }

  // --- Allocate a vertical lane in every gap the edge uses ---
  const gapSegs = new Map(); // gap key -> [{ r, role, y1, y2 }]
  const addSeg = (key, seg) => {
    if (!gapSegs.has(key)) gapSegs.set(key, []);
    gapSegs.get(key).push(seg);
  };
  for (const r of routes) {
    if (r.short) {
      addSeg(gapKeyAfter(r.la), { r, role: 'short', y1: r.sy, y2: r.ty });
    } else {
      addSeg(gapKeyAfter(r.la), { r, role: 'src', y1: r.sy, y2: r.corridorY });
      addSeg(gapKeyBefore(r.lb), { r, role: 'tgt', y1: r.ty, y2: r.corridorY });
    }
  }
  for (const segs of gapSegs.values()) {
    segs.sort(
      (a, b) =>
        Math.min(a.y1, a.y2) - Math.min(b.y1, b.y2) ||
        Math.max(a.y1, a.y2) - Math.max(b.y1, b.y2) ||
        a.r.e.index - b.r.e.index ||
        a.role.localeCompare(b.role),
    );
  }

  const gapWidth = (key) => {
    if (key === -1 || key === maxLayer) {
      // Outer margin gap: only as wide as its lanes need.
      const count = gapSegs.get(key)?.length ?? 0;
      return count ? 24 + (count - 1) * LANE_PITCH + 10 : 0;
    }
    const segs = gapSegs.get(key) ?? [];
    let width = Math.max(COL_GAP_MIN, segs.length * LANE_PITCH + GAP_MARGIN);
    // Short edges with a label keep the label inside their gap, right of every
    // lane: the gap widens so half of it (past the centred lanes) fits the label.
    let maxLabelW = 0;
    for (const seg of segs) if (seg.role === 'short' && seg.r.e.label) maxLabelW = Math.max(maxLabelW, seg.r.labelW);
    if (maxLabelW) width = Math.max(width, maxLabelW + 24);
    return width;
  };
  const gapBounds = new Map();
  {
    let x = gapWidth(-1);
    gapBounds.set(-1, { left: 0, width: x });
    for (let l = 0; l <= maxLayer; l += 1) {
      gapBounds.set(l, { left: x + colW[l], width: gapWidth(l) });
      x = gapBounds.get(l).left + gapBounds.get(l).width;
    }
  }
  const colLeft = new Array(maxLayer + 1).fill(0);
  {
    let x = gapBounds.get(-1).width;
    for (let l = 0; l <= maxLayer; l += 1) {
      colLeft[l] = x;
      x += colW[l];
      x += gapBounds.get(l).width;
    }
  }
  // Lane x inside each gap, ordered along y.
  const laneX = new Map();
  for (const [key, segs] of gapSegs.entries()) {
    const { left, width } = gapBounds.get(key);
    const count = segs.length;
    const span = (count - 1) * LANE_PITCH;
    const start = left + (width - span) / 2;
    segs.forEach((seg, k) => laneX.set(seg, start + k * LANE_PITCH));
  }
  const segOf = (r, role) => {
    for (const segs of gapSegs.values()) for (const seg of segs) if (seg.r === r && seg.role === role) return seg;
    return null;
  };

  // --- Node rectangles ---
  const pos = new Map();
  for (let v = 0; v < n; v += 1) {
    const l = layer[v];
    pos.set(nodes[v].id, {
      x: colLeft[l] + (colW[l] - nodes[v].width) / 2,
      y: cy[v] - nodes[v].height / 2,
    });
  }

  // --- Orthogonal routes ---
  for (const r of routes) {
    const fromNode = nodes[r.e.from];
    const toNode = nodes[r.e.to];
    const fromPos = pos.get(fromNode.id);
    const toPos = pos.get(toNode.id);
    const sx = fromPos.x + fromNode.width;
    const sy = r.sy;
    const tx = toPos.x;
    const ty = r.ty;
    let points;
    if (r.short) {
      const lx = laneX.get(segOf(r, 'short'));
      points = [{ x: sx, y: sy }, { x: lx, y: sy }, { x: lx, y: ty }, { x: tx, y: ty }];
      if (r.e.label) {
        // The chip sits centred in the gap, over the lane it belongs to.
        const gap = gapBounds.get(gapKeyAfter(r.la));
        r.labelAt = { x: gap.left + gap.width / 2, y: (sy + ty) / 2 };
      } else {
        r.labelAt = null;
      }
    } else {
      const srcX = laneX.get(segOf(r, 'src'));
      const tgtX = laneX.get(segOf(r, 'tgt'));
      const cyLine = r.corridorY;
      points = [
        { x: sx, y: sy },
        { x: srcX, y: sy },
        { x: srcX, y: cyLine },
        { x: tgtX, y: cyLine },
        { x: tgtX, y: ty },
        { x: tx, y: ty },
      ];
      r.labelAt = r.e.label ? { x: (srcX + tgtX) / 2, y: cyLine - 13 } : null;
    }
    r.points = simplify(points);
    r.midAt = polylineMidpoint(r.points);
  }

  return {
    pos,
    routes: routes.map((r) => ({
      from: nodes[r.e.from].id,
      to: nodes[r.e.to].id,
      label: r.e.label,
      points: r.points,
      labelAt: r.labelAt,
      labelW: r.labelW,
      midAt: r.midAt,
    })),
  };
}

export function layoutDiagram(model) {
  const elements = Array.isArray(model?.elements) ? model.elements : [];
  const rawLinks = Array.isArray(model?.links) ? model.links : [];
  const byId = new Map(elements.map((el) => [el.id, el]));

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

  const base = elements.map((el, index) => {
    const height = el.kind === 'box' ? el.height : (el.height ?? estimateTextHeight(el.text, el.width));
    return {
      id: el.id,
      kind: el.kind,
      parentId: el.parentId ?? null,
      text: el.text ?? '',
      tone: el.tone ?? 'neutral',
      rx: el.x,
      ry: el.y,
      width: el.width,
      height,
      hasChildren: childCount.has(el.id),
      depth: depthOf(el),
      index,
    };
  });

  // Text wraps to the height estimateTextHeight gives it. When a wrapped line
  // is taller than the slot the model left for it, push the siblings below it
  // down and grow the parent box, so wrapped text never overlaps the next row.
  const byIdBase = new Map(base.map((b) => [b.id, b]));
  const kidsOf = new Map();
  for (const b of base) {
    if (!b.parentId) continue;
    if (!kidsOf.has(b.parentId)) kidsOf.set(b.parentId, []);
    kidsOf.get(b.parentId).push(b);
  }
  // Deepest parents first, so a grown nested box feeds its own parent's reflow.
  const parents = [...kidsOf.keys()].sort((a, b) => (byIdBase.get(b)?.depth ?? 0) - (byIdBase.get(a)?.depth ?? 0));
  for (const pid of parents) {
    const parent = byIdBase.get(pid);
    const kids = kidsOf.get(pid).slice().sort((a, b) => a.ry - b.ry || a.index - b.index);
    const origRy = new Map(kids.map((k) => [k, k.ry]));
    // Bottom padding the model left inside its box, measured on the original rows.
    let pad = 0;
    if (parent && parent.kind === 'box') {
      const origBottom = Math.max(...kids.map((k) => origRy.get(k) + k.height));
      pad = Math.max(0, parent.height - origBottom);
    }
    let shift = 0;
    let prevBottom = -Infinity;
    let prevStoredY = null;
    for (const k of kids) {
      const storedY = origRy.get(k);
      let y = storedY + shift;
      if (prevStoredY !== null) {
        const gap = Math.max(2, storedY - prevStoredY - LINE_H);
        const need = prevBottom + gap;
        if (y < need) {
          shift += need - y;
          y = need;
        }
      }
      k.ry = y;
      prevBottom = y + k.height;
      prevStoredY = storedY;
    }
    if (parent && parent.kind === 'box') {
      const bottom = Math.max(...kids.map((k) => k.ry + k.height));
      parent.height = Math.max(parent.height, Math.ceil(bottom + pad));
    }
  }

  // Links only drive the layout when both ends are top-level boxes.
  const links = rawLinks.filter((l) => {
    const a = byId.get(l?.from);
    const b = byId.get(l?.to);
    return a && b && a.kind === 'box' && b.kind === 'box' && !a.parentId && !b.parentId && l.from !== l.to;
  });

  const abs = new Map();
  let routes = [];

  // Children keep their relative offsets; resolve them once the top-level
  // positions are known (input order may put a child before its parent).
  function resolveChildren() {
    const pending = base.filter((b) => b.parentId);
    let progress = true;
    while (progress && pending.length) {
      progress = false;
      for (let i = pending.length - 1; i >= 0; i -= 1) {
        const b = pending[i];
        const parent = abs.get(b.parentId);
        if (!parent) continue;
        abs.set(b.id, { x: parent.x + b.rx, y: parent.y + b.ry });
        pending.splice(i, 1);
        progress = true;
      }
    }
    for (const b of pending) abs.set(b.id, { x: b.rx, y: b.ry });
  }

  if (links.length > 0) {
    const nodes = base
      .filter((b) => !b.parentId && b.kind === 'box')
      .map((b) => ({ id: b.id, width: b.width, height: b.height, index: b.index }));
    const graph = arrangeGraph(nodes, links);

    // Top-level boxes take the arranged position; free top-level text sits in
    // rows under the graph, left-aligned with it.
    const topPos = new Map(graph.pos);
    let graphMinX = Infinity;
    let graphMaxY = -Infinity;
    for (const node of nodes) {
      const p = graph.pos.get(node.id);
      graphMinX = Math.min(graphMinX, p.x);
      graphMaxY = Math.max(graphMaxY, p.y + node.height);
    }
    for (const r of graph.routes) {
      for (const p of r.points) {
        graphMinX = Math.min(graphMinX, p.x);
        graphMaxY = Math.max(graphMaxY, p.y);
      }
      if (r.labelAt) {
        graphMaxY = Math.max(graphMaxY, r.labelAt.y + 9);
        graphMinX = Math.min(graphMinX, r.labelAt.x - r.labelW / 2);
      }
    }
    let freeY = graphMaxY + 26;
    for (const b of base) {
      if (b.parentId || b.kind !== 'text') continue;
      topPos.set(b.id, { x: Number.isFinite(graphMinX) ? graphMinX : 0, y: freeY });
      freeY += b.height + 14;
    }
    for (const b of base) {
      if (b.parentId) continue;
      abs.set(b.id, topPos.get(b.id) ?? { x: b.rx, y: b.ry });
    }
    resolveChildren();
    routes = graph.routes;
  } else {
    for (const b of base) {
      if (!b.parentId) abs.set(b.id, { x: b.rx, y: b.ry });
    }
    resolveChildren();
  }

  const items = base
    .map((b) => ({
      id: b.id,
      kind: b.kind,
      parentId: b.parentId,
      text: b.text,
      tone: b.tone,
      x: abs.get(b.id).x,
      y: abs.get(b.id).y,
      width: b.width,
      height: b.height,
      hasChildren: b.hasChildren,
      depth: b.depth,
      index: b.index,
    }))
    .sort((a, b) => a.depth - b.depth || a.index - b.index);

  if (items.length === 0) {
    return { items: [], bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 }, links: [] };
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
  for (const r of routes) {
    for (const p of r.points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    if (r.labelAt) {
      minX = Math.min(minX, r.labelAt.x - r.labelW / 2);
      maxX = Math.max(maxX, r.labelAt.x + r.labelW / 2);
      minY = Math.min(minY, r.labelAt.y - 9);
      maxY = Math.max(maxY, r.labelAt.y + 9);
    }
  }
  return {
    items,
    bounds: { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY },
    links: routes,
  };
}
