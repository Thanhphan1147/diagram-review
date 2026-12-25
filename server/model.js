// The diagram model, v1.
//
// A version snapshot is `{ elements: [...] }`. Every element is either a `box`
// (a positioned rectangle with an optional centred label, or a container whose
// children are positioned relative to it) or a `text` (a text block that wraps
// at its width). An element may name a `parentId`; the parent must be a box,
// and children coordinates are relative to the parent's top-left corner.
//
// Ids are assigned by whoever authors the diagram (the agent, or a person
// uploading JSON) and must stay stable across versions: annotations attach to
// them. Validation is strict — unknown keys and dangling parents are rejected
// so a typo in a version does not silently drop an element.

export const LIMITS = {
  maxElements: 500,
  maxText: 2000,
  maxCoord: 100000,
  maxWidth: 100000,
  maxDepth: 8,
  maxIdLength: 64,
  maxLinks: 200,
  maxLinkLabel: 80,
};

export const KINDS = ['box', 'text'];
export const TONES = ['neutral', 'accent', 'muted', 'warn'];

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ALLOWED_KEYS = new Set(['id', 'kind', 'parentId', 'x', 'y', 'width', 'height', 'text', 'tone']);
const LINK_KEYS = new Set(['from', 'to', 'label']);

export class ModelError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ModelError';
    this.code = 'invalid_model';
  }
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function checkNumber(value, where, { min = -LIMITS.maxCoord, max = LIMITS.maxCoord, exclusiveMin = false } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ModelError(`${where} must be a finite number`);
  }
  if (exclusiveMin ? value <= min : value < min) {
    throw new ModelError(`${where} must be ${exclusiveMin ? 'greater than' : 'at least'} ${min}`);
  }
  if (value > max) throw new ModelError(`${where} must be at most ${max}`);
  return value;
}

/**
 * Validate a model and return its canonical form.
 * Throws ModelError with a message that names the offending path.
 */
export function validateModel(input) {
  if (!isPlainObject(input)) throw new ModelError('model must be an object with an "elements" array');
  const unknownTop = Object.keys(input).filter((k) => k !== 'elements' && k !== 'links');
  if (unknownTop.length) throw new ModelError(`model has unknown field "${unknownTop[0]}"`);
  const { elements } = input;
  if (!Array.isArray(elements)) throw new ModelError('model.elements must be an array');
  if (elements.length === 0) throw new ModelError('model.elements must contain at least one element');
  if (elements.length > LIMITS.maxElements) {
    throw new ModelError(`model.elements has ${elements.length} elements; the limit is ${LIMITS.maxElements}`);
  }

  const out = [];
  const byId = new Map();

  // Pass 1: shape and ids.
  elements.forEach((el, i) => {
    const where = `elements[${i}]`;
    if (!isPlainObject(el)) throw new ModelError(`${where} must be an object`);
    for (const key of Object.keys(el)) {
      if (!ALLOWED_KEYS.has(key)) throw new ModelError(`${where} has unknown field "${key}"`);
    }
    if (typeof el.id !== 'string' || el.id.length === 0 || el.id.length > LIMITS.maxIdLength || !ID_RE.test(el.id)) {
      throw new ModelError(`${where}.id must be 1-${LIMITS.maxIdLength} characters of letters, digits, ".", "_" or "-"`);
    }
    if (byId.has(el.id)) throw new ModelError(`${where}.id "${el.id}" is already used by elements[${byId.get(el.id).index}]`);
    if (el.kind !== 'box' && el.kind !== 'text') {
      throw new ModelError(`${where}.kind must be "box" or "text"`);
    }

    const x = checkNumber(el.x, `${where}.x`);
    const y = checkNumber(el.y, `${where}.y`);
    const width = checkNumber(el.width, `${where}.width`, { min: 0, max: LIMITS.maxWidth, exclusiveMin: true });

    let height;
    if (el.kind === 'box') {
      height = checkNumber(el.height, `${where}.height`, { min: 0, max: LIMITS.maxWidth, exclusiveMin: true });
    } else if (el.height !== undefined) {
      height = checkNumber(el.height, `${where}.height`, { min: 0, max: LIMITS.maxWidth, exclusiveMin: true });
    }

    let text;
    if (el.text !== undefined && typeof el.text !== 'string') {
      throw new ModelError(`${where}.text must be a string`);
    }
    if (el.kind === 'box') {
      text = el.text ?? '';
    } else {
      text = el.text ?? '';
      if (text.trim().length === 0) throw new ModelError(`${where}.text is required for a text element`);
    }
    if (text.length > LIMITS.maxText) throw new ModelError(`${where}.text is longer than ${LIMITS.maxText} characters`);

    let tone = 'neutral';
    if (el.tone !== undefined) {
      if (!TONES.includes(el.tone)) throw new ModelError(`${where}.tone must be one of ${TONES.join(', ')}`);
      tone = el.tone;
    }

    let parentId;
    if (el.parentId !== undefined) {
      if (typeof el.parentId !== 'string' || el.parentId.length === 0) {
        throw new ModelError(`${where}.parentId must be an element id`);
      }
      parentId = el.parentId;
    }

    const element = { id: el.id, kind: el.kind };
    if (parentId !== undefined) element.parentId = parentId;
    element.x = x;
    element.y = y;
    element.width = width;
    if (height !== undefined) element.height = height;
    element.text = text;
    element.tone = tone;

    byId.set(el.id, { index: i, element });
    out.push(element);
  });

  // Pass 2: parent references, cycles, depth.
  const depth = new Map();
  const depthOf = (id, seen) => {
    if (depth.has(id)) return depth.get(id);
    const { element } = byId.get(id);
    if (!element.parentId) {
      depth.set(id, 0);
      return 0;
    }
    if (seen.has(id)) {
      const cycle = [...seen, id].map((x) => `"${x}"`).join(' -> ');
      throw new ModelError(`elements form a parent cycle: ${cycle}`);
    }
    seen.add(id);
    const parent = byId.get(element.parentId);
    if (!parent) {
      throw new ModelError(`elements[${byId.get(id).index}].parentId "${element.parentId}" does not match any element`);
    }
    if (element.parentId === id) {
      throw new ModelError(`elements[${byId.get(id).index}] cannot be its own parent`);
    }
    if (parent.element.kind !== 'box') {
      throw new ModelError(`elements[${byId.get(id).index}].parentId "${element.parentId}" is a text element; only a box can be a parent`);
    }
    const d = depthOf(element.parentId, seen) + 1;
    seen.delete(id);
    if (d > LIMITS.maxDepth) throw new ModelError(`element "${id}" is nested deeper than ${LIMITS.maxDepth} levels`);
    depth.set(id, d);
    return d;
  };
  for (const el of out) depthOf(el.id, new Set());

  // Pass 3: links between top-level boxes. Optional; drives the auto arrangement.
  const links = [];
  if (input.links !== undefined) {
    if (!Array.isArray(input.links)) throw new ModelError('model.links must be an array of { from, to, label? } objects');
    if (input.links.length > LIMITS.maxLinks) {
      throw new ModelError(`model.links has ${input.links.length} links; the limit is ${LIMITS.maxLinks}`);
    }
    const elById = new Map(out.map((el) => [el.id, el]));
    const seen = new Map();
    input.links.forEach((link, i) => {
      const where = `links[${i}]`;
      if (!isPlainObject(link)) throw new ModelError(`${where} must be an object`);
      for (const key of Object.keys(link)) {
        if (!LINK_KEYS.has(key)) throw new ModelError(`${where} has unknown field "${key}"`);
      }
      for (const end of ['from', 'to']) {
        const v = link[end];
        if (typeof v !== 'string' || v.length === 0) throw new ModelError(`${where}.${end} must be an element id`);
        const el = elById.get(v);
        if (!el) throw new ModelError(`${where}.${end} "${v}" does not match any element`);
        if (el.kind !== 'box' || el.parentId) {
          throw new ModelError(`${where}.${end} "${v}" must be a top-level box — links connect top-level boxes`);
        }
      }
      if (link.from === link.to) throw new ModelError(`${where} cannot link "${link.from}" to itself`);
      const key = `${link.from}\u0000${link.to}`;
      if (seen.has(key)) throw new ModelError(`${where} repeats the link "${link.from}" -> "${link.to}" (already links[${seen.get(key)}])`);
      let label;
      if (link.label !== undefined) {
        if (typeof link.label !== 'string') throw new ModelError(`${where}.label must be a string`);
        const trimmed = link.label.trim();
        if (trimmed.length > LIMITS.maxLinkLabel) throw new ModelError(`${where}.label is longer than ${LIMITS.maxLinkLabel} characters`);
        if (trimmed) label = trimmed;
      }
      const record = { from: link.from, to: link.to };
      if (label !== undefined) record.label = label;
      links.push(record);
      seen.set(key, i);
    });
  }

  return { elements: out, links };
}

/** Ids referenced as parents, mapped to the number of direct children. */
export function childCounts(elements) {
  const counts = new Map();
  for (const el of elements) {
    if (el.parentId) counts.set(el.parentId, (counts.get(el.parentId) ?? 0) + 1);
  }
  return counts;
}
