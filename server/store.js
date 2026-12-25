import fs from 'node:fs';
import path from 'node:path';
import { validateModel, ModelError } from './model.js';

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const MAX_TITLE = 120;
const MAX_NOTE = 300;
const MAX_COMMENT = 2000;
const VERSION_ID = /^v([1-9][0-9]*)$/;
const ANNOTATION_ID = /^a([1-9][0-9]*)$/;
const ANNOTATION_KEYS = new Set(['versionId', 'elementId', 'linkId', 'comment']);
const MAX_REASON = 1000;
const READY_KEYS = new Set(['versionId']);
const AGENT_VERSION_KEYS = new Set(['baseId', 'model', 'note']);
const ROLLBACK_KEYS = new Set(['versionId', 'toVersionId', 'reason']);
const EVENT_ID = /^e([1-9][0-9]*)$/;
const MAX_TAG_LEN = 32;
const MAX_TAGS = 12;
const TAG_RE = /^[a-z0-9][a-z0-9._-]*$/;
const TAG_SET_KEYS = new Set(['tags']);
const TAG_ADD_KEYS = new Set(['tag']);

// Timestamps that order versions: strictly increasing inside one process, so
// two writes in the same millisecond never reorder.
let lastStamp = 0;
function stamp() {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return new Date(lastStamp).toISOString();
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

export function slugify(text) {
  const s = String(text ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return s || 'diagram';
}

// Tags are lowercase metadata labels on a diagram: 1–32 characters of letters,
// digits, ".", "_" or "-", at most 12 per diagram.
function normalizeTag(value) {
  if (typeof value !== 'string') throw new HttpError(400, 'invalid_tag', 'tag must be a string');
  const tag = value.trim().toLowerCase();
  if (!tag || tag.length > MAX_TAG_LEN || !TAG_RE.test(tag)) {
    throw new HttpError(400, 'invalid_tag', `tag must be 1–${MAX_TAG_LEN} characters of lowercase letters, digits, ".", "_" or "-" (got "${String(value).slice(0, 40)}")`);
  }
  return tag;
}

function normalizeTagList(value, field = 'tags') {
  if (!Array.isArray(value)) throw new HttpError(400, 'invalid_tags', `${field} must be an array of strings`);
  const out = [];
  for (const raw of value) {
    const tag = normalizeTag(raw);
    if (!out.includes(tag)) out.push(tag);
  }
  if (out.length > MAX_TAGS) throw new HttpError(400, 'too_many_tags', `A diagram can carry at most ${MAX_TAGS} tags`);
  return out;
}

export function createStore({ samplesDir, dataDir }) {
  /** @type {Map<string, any>} slug -> meta */
  const metas = new Map();
  const warnings = [];

  const diagramDir = (slug) => path.join(dataDir, slug);
  const metaPath = (slug) => path.join(diagramDir(slug), 'meta.json');
  const versionsDir = (slug) => path.join(diagramDir(slug), 'versions');
  const versionPath = (slug, id) => path.join(versionsDir(slug), `${id}.json`);
  const annotationsPath = (slug) => path.join(diagramDir(slug), 'annotations.json');
  const eventsPath = (slug) => path.join(diagramDir(slug), 'events.json');

  function readAnnotations(slug) {
    const file = annotationsPath(slug);
    if (!fs.existsSync(file)) return { annotations: [] };
    return readJson(file);
  }

  function writeAnnotations(slug, value) {
    writeJson(annotationsPath(slug), value);
  }

  function readEvents(slug) {
    const file = eventsPath(slug);
    if (!fs.existsSync(file)) return { events: [] };
    return readJson(file);
  }

  function requireMeta(slug) {
    const meta = metas.get(slug);
    if (!meta) throw new HttpError(404, 'diagram_not_found', `No diagram named "${slug}"`);
    return meta;
  }

  function resolveVersion(meta, versionId) {
    const id = versionId && versionId !== 'head' ? String(versionId) : meta.head;
    const version = meta.versions.find((v) => v.id === id);
    if (!version) throw new HttpError(404, 'version_not_found', `Diagram "${meta.slug}" has no version "${id}"`);
    return version;
  }

  function annotationCounts(slug, meta) {
    const counts = new Map();
    for (const a of readAnnotations(slug).annotations) {
      counts.set(a.versionId, (counts.get(a.versionId) ?? 0) + 1);
    }
    return counts;
  }

  function versionView(version, isHead, counts) {
    return {
      id: version.id,
      createdAt: version.createdAt,
      note: version.note ?? '',
      elementCount: version.elementCount,
      annotationCount: counts?.get(version.id) ?? 0,
      baseId: version.baseId ?? null,
      isHead,
    };
  }

  function publicDiagram(meta) {
    const counts = annotationCounts(meta.slug, meta);
    const headVersion = meta.versions.find((v) => v.id === meta.head);
    return {
      slug: meta.slug,
      title: meta.title,
      createdAt: meta.createdAt,
      updatedAt: headVersion?.createdAt ?? meta.createdAt,
      head: meta.head,
      ready: !!meta.readyAt,
      readyAt: meta.readyAt ?? null,
      versionCount: meta.versions.length,
      elementCount: headVersion?.elementCount ?? 0,
      annotationCount: counts.get(meta.head) ?? 0,
      tags: Array.isArray(meta.tags) ? [...meta.tags] : [],
      versions: meta.versions.map((v) => versionView(v, v.id === meta.head, counts)),
    };
  }

  function uniqueSlug(base) {
    if (!metas.has(base)) return base;
    for (let n = 2; ; n += 1) {
      const candidate = `${base.slice(0, 44)}-${n}`;
      if (!metas.has(candidate)) return candidate;
    }
  }

  function writeNewDiagram({ slug, title, model, note, tags = [] }) {
    const created = stamp();
    const meta = {
      slug,
      title,
      createdAt: created,
      updatedAt: created,
      head: 'v1',
      nextVersion: 2,
      readyAt: null,
      nextEvent: 1,
      tags,
      versions: [{ id: 'v1', createdAt: created, note, elementCount: model.elements.length, baseId: null }],
    };
    writeJson(versionPath(slug, 'v1'), model);
    writeJson(annotationsPath(slug), { annotations: [] });
    writeJson(eventsPath(slug), { events: [] });
    writeJson(metaPath(slug), meta);
    metas.set(slug, meta);
    return meta;
  }

  function parseModelOrThrow(input) {
    try {
      return validateModel(input);
    } catch (err) {
      if (err instanceof ModelError) throw new HttpError(400, 'invalid_model', err.message);
      throw err;
    }
  }

  /** Load existing diagrams, then seed any sample whose slug is not in the store yet. */
  function init() {
    fs.mkdirSync(dataDir, { recursive: true });
    for (const entry of fs.readdirSync(dataDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = metaPath(entry.name);
      if (!fs.existsSync(file)) continue;
      try {
        const meta = readJson(file);
        if (!meta?.slug || !Array.isArray(meta.versions) || !meta.head) throw new Error('missing slug/versions/head');
        if (!Array.isArray(meta.tags)) meta.tags = []; // stores created before tags existed
        metas.set(meta.slug, meta);
      } catch (err) {
        warnings.push(`ignoring unreadable store entry "${entry.name}": ${err.message}`);
      }
    }

    if (!samplesDir || !fs.existsSync(samplesDir)) return warnings;
    const files = fs.readdirSync(samplesDir).filter((f) => f.endsWith('.json')).sort();
    for (const file of files) {
      let sample;
      try {
        sample = readJson(path.join(samplesDir, file));
      } catch (err) {
        warnings.push(`sample ${file} is not valid JSON: ${err.message}`);
        continue;
      }
      const title = typeof sample?.title === 'string' && sample.title.trim() ? sample.title.trim().slice(0, MAX_TITLE) : null;
      const slug = typeof sample?.slug === 'string' && SLUG_RE.test(sample.slug) ? sample.slug : title ? slugify(title) : null;
      if (!title || !slug) {
        warnings.push(`sample ${file} needs a title and a valid slug`);
        continue;
      }
      if (metas.has(slug)) continue;
      let model;
      try {
        model = validateModel(sample.model);
      } catch (err) {
        warnings.push(`sample ${file} has an invalid model: ${err.message}`);
        continue;
      }
      let tags = [];
      if (sample.tags !== undefined) {
        try {
          tags = normalizeTagList(sample.tags, 'sample tags');
        } catch (err) {
          warnings.push(`sample ${file} has invalid tags: ${err.message}`);
        }
      }
      writeNewDiagram({ slug, title, model, note: 'Initial version', tags });
    }
    return warnings;
  }

  // Tag filter for the list: every given tag must be on the diagram (AND).
  function normalizeFilterTags(tags) {
    if (tags === undefined || tags === null) return [];
    const raw = Array.isArray(tags) ? tags : [tags];
    const out = [];
    for (const t of raw) {
      const tag = normalizeTag(t);
      if (!out.includes(tag)) out.push(tag);
    }
    return out;
  }

  function listDiagrams({ tags } = {}) {
    const want = normalizeFilterTags(tags);
    return [...metas.values()]
      .filter((meta) => {
        if (!want.length) return true;
        const have = Array.isArray(meta.tags) ? meta.tags : [];
        return want.every((t) => have.includes(t));
      })
      .map((meta) => {
        const view = publicDiagram(meta);
        return {
          slug: view.slug,
          title: view.title,
          head: view.head,
          ready: view.ready,
          versionCount: view.versionCount,
          elementCount: view.elementCount,
          annotationCount: view.annotationCount,
          updatedAt: view.updatedAt,
          tags: view.tags,
        };
      })
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.title.localeCompare(b.title)));
  }

  // Every tag in use with the number of diagrams carrying it, most used first.
  function listTags() {
    const counts = new Map();
    for (const meta of metas.values()) {
      for (const tag of Array.isArray(meta.tags) ? meta.tags : []) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }

  function createDiagram(body) {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'invalid_request', 'Request body must be a JSON object');
    }
    let title = 'Untitled diagram';
    if (body.title !== undefined) {
      if (typeof body.title !== 'string' || body.title.trim().length === 0 || body.title.trim().length > MAX_TITLE) {
        throw new HttpError(400, 'invalid_title', `title must be a non-empty string of at most ${MAX_TITLE} characters`);
      }
      title = body.title.trim();
    }
    let note = 'Initial version';
    if (body.note !== undefined) {
      if (typeof body.note !== 'string' || body.note.length > MAX_NOTE) {
        throw new HttpError(400, 'invalid_note', `note must be a string of at most ${MAX_NOTE} characters`);
      }
      note = body.note;
    }
    const model = parseModelOrThrow(body.model);
    const tags = body.tags === undefined ? [] : normalizeTagList(body.tags);

    let slug;
    if (body.slug !== undefined) {
      if (typeof body.slug !== 'string' || !SLUG_RE.test(body.slug)) {
        throw new HttpError(400, 'invalid_slug', 'slug must be lowercase letters, digits and hyphens (max 48)');
      }
      if (metas.has(body.slug)) throw new HttpError(409, 'slug_taken', `A diagram with slug "${body.slug}" already exists`);
      slug = body.slug;
    } else {
      slug = uniqueSlug(slugify(title));
    }

    const meta = writeNewDiagram({ slug, title, model, note, tags });
    return { diagram: publicDiagram(meta) };
  }

  function getDiagram(slug) {
    const meta = requireMeta(slug);
    return { diagram: publicDiagram(meta) };
  }

  function getVersions(slug) {
    const meta = requireMeta(slug);
    const counts = annotationCounts(slug, meta);
    return {
      slug: meta.slug,
      title: meta.title,
      versions: [...meta.versions].reverse().map((v) => versionView(v, v.id === meta.head, counts)),
    };
  }

  function readVersionModel(slug, versionId) {
    const file = versionPath(slug, versionId);
    if (!fs.existsSync(file)) {
      throw new HttpError(500, 'version_missing', `Snapshot for ${slug} ${versionId} is missing from the store`);
    }
    try {
      return readJson(file);
    } catch (err) {
      throw new HttpError(500, 'version_unreadable', `Snapshot for ${slug} ${versionId} could not be read: ${err.message}`);
    }
  }

  function getContent(slug, versionId) {
    const meta = requireMeta(slug);
    const version = resolveVersion(meta, versionId);
    const model = readVersionModel(slug, version.id);
    return {
      slug: meta.slug,
      title: meta.title,
      version: versionView(version, version.id === meta.head, annotationCounts(slug, meta)),
      model,
      ready: !!(version.id === meta.head && meta.readyAt),
      readyAt: version.id === meta.head ? (meta.readyAt ?? null) : null,
    };
  }

  // ---------- Annotations ----------
  // One note type: { id, versionId, elementId, comment, createdAt, updatedAt }.
  // A note belongs to one element of one immutable version; the head version is
  // the only one notes can be written on, so older versions stay read-only.

  function requireHeadVersion(meta, versionId) {
    const version = resolveVersion(meta, versionId);
    if (version.id !== meta.head) {
      throw new HttpError(409, 'version_not_head', `Notes on ${version.id} are read-only; write to the head version ${meta.head}`);
    }
    return version;
  }

  function commentOrThrow(value) {
    if (typeof value !== 'string') throw new HttpError(400, 'invalid_comment', 'comment must be a string');
    const comment = value.trim();
    if (!comment) throw new HttpError(400, 'invalid_comment', 'comment must not be empty');
    if (comment.length > MAX_COMMENT) {
      throw new HttpError(400, 'invalid_comment', `comment must be at most ${MAX_COMMENT} characters`);
    }
    return comment;
  }

  function requireAnnotation(data, id) {
    const index = data.annotations.findIndex((a) => a.id === id);
    if (index < 0) throw new HttpError(404, 'annotation_not_found', `No annotation "${id}"`);
    return { index, annotation: data.annotations[index] };
  }

  function takeAnnotationNumber(meta, existing) {
    let max = 0;
    for (const a of existing) {
      const m = ANNOTATION_ID.exec(a.id);
      if (m) max = Math.max(max, Number(m[1]));
    }
    const n = Math.max(Number.isInteger(meta.nextAnnotation) ? meta.nextAnnotation : 0, max, 1);
    meta.nextAnnotation = n + 1;
    return `a${n}`;
  }

  function getAnnotations(slug, versionId) {
    const meta = requireMeta(slug);
    const version = resolveVersion(meta, versionId);
    const annotations = readAnnotations(slug)
      .annotations.filter((a) => a.versionId === version.id)
      .sort((a, b) => {
        if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
        return Number(a.id.slice(1)) - Number(b.id.slice(1));
      });
    return { slug: meta.slug, version: version.id, isHead: version.id === meta.head, annotations };
  }

  function createAnnotation(slug, body) {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'invalid_request', 'Request body must be a JSON object');
    }
    for (const key of Object.keys(body)) {
      if (!ANNOTATION_KEYS.has(key)) throw new HttpError(400, 'invalid_request', `Unknown field "${key}"`);
    }
    const meta = requireMeta(slug);
    const version = requireHeadVersion(meta, body.versionId);
    const hasElement = body.elementId !== undefined;
    const hasLink = body.linkId !== undefined;
    if (hasElement && hasLink) {
      throw new HttpError(400, 'invalid_request', 'Send either elementId or linkId, not both');
    }
    if (!hasElement && !hasLink) {
      throw new HttpError(400, 'invalid_element', 'elementId must be an element id — or linkId must be a link id');
    }
    const model = readVersionModel(slug, version.id);
    let target;
    if (hasLink) {
      if (typeof body.linkId !== 'string' || body.linkId.length === 0) {
        throw new HttpError(400, 'invalid_link', 'linkId must be a link id of the form "from->to"');
      }
      const link = (model.links ?? []).find((l) => `${l.from}->${l.to}` === body.linkId);
      if (!link) throw new HttpError(400, 'invalid_link', `Version ${version.id} has no link "${body.linkId}"`);
      target = { linkId: body.linkId };
    } else {
      if (typeof body.elementId !== 'string' || body.elementId.length === 0) {
        throw new HttpError(400, 'invalid_element', 'elementId must be an element id');
      }
      if (!model.elements.some((el) => el.id === body.elementId)) {
        throw new HttpError(400, 'invalid_element', `Version ${version.id} has no element "${body.elementId}"`);
      }
      target = { elementId: body.elementId };
    }
    const comment = commentOrThrow(body.comment);
    const data = readAnnotations(slug);
    const id = takeAnnotationNumber(meta, data.annotations);
    const now = stamp();
    // A note targets one thing: an element, or a link ("from->to").
    const annotation = { id, versionId: version.id, ...target, comment, createdAt: now, updatedAt: now };
    data.annotations.push(annotation);
    writeAnnotations(slug, data);
    // A new note is new feedback for the agent: the head is no longer ready.
    if (meta.readyAt) meta.readyAt = null;
    writeJson(metaPath(slug), meta);
    return { annotation };
  }

  function updateAnnotation(slug, id, body) {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'invalid_request', 'Request body must be a JSON object');
    }
    for (const key of Object.keys(body)) {
      if (key !== 'comment') throw new HttpError(400, 'invalid_request', `Unknown field "${key}"`);
    }
    const meta = requireMeta(slug);
    const data = readAnnotations(slug);
    const { index, annotation } = requireAnnotation(data, id);
    requireHeadVersion(meta, annotation.versionId);
    const comment = commentOrThrow(body.comment);
    const updated = { ...annotation, comment, updatedAt: stamp() };
    data.annotations[index] = updated;
    writeAnnotations(slug, data);
    return { annotation: updated };
  }

  function deleteAnnotation(slug, id) {
    const meta = requireMeta(slug);
    const data = readAnnotations(slug);
    const { index, annotation } = requireAnnotation(data, id);
    requireHeadVersion(meta, annotation.versionId);
    data.annotations.splice(index, 1);
    writeAnnotations(slug, data);
    return {
      deleted: annotation.id,
      versionId: annotation.versionId,
      ...(annotation.linkId !== undefined ? { linkId: annotation.linkId } : { elementId: annotation.elementId }),
    };
  }

  // ---------- Hand-off: ready flag, agent versions, rollback, lifecycle ----------
  // The reviewer marks the head ready; an agent outside this app polls, registers
  // the next version on top of it (baseId), and the reviewer keeps it or rolls
  // back with a reason the next run reads. Nothing is deleted by a rollback: the
  // rejected version keeps its snapshot and its notes, and numbering continues.

  function requireObject(body) {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'invalid_request', 'Request body must be a JSON object');
    }
  }

  function rejectUnknown(body, allowed) {
    for (const key of Object.keys(body)) {
      if (!allowed.has(key)) throw new HttpError(400, 'invalid_request', `Unknown field "${key}"`);
    }
  }

  function readyView(meta) {
    const counts = annotationCounts(meta.slug, meta);
    return {
      slug: meta.slug,
      ready: !!meta.readyAt,
      readyAt: meta.readyAt ?? null,
      headVersionId: meta.head,
      annotationCount: counts.get(meta.head) ?? 0,
    };
  }

  function getReady(slug) {
    return readyView(requireMeta(slug));
  }

  function markReady(slug, body = {}) {
    requireObject(body);
    rejectUnknown(body, READY_KEYS);
    const meta = requireMeta(slug);
    if (body.versionId !== undefined) {
      if (typeof body.versionId !== 'string' || !body.versionId.trim()) {
        throw new HttpError(400, 'invalid_version', 'versionId must be the id of the head version');
      }
      const version = resolveVersion(meta, body.versionId.trim());
      if (version.id !== meta.head) {
        throw new HttpError(409, 'version_conflict', `Only the current version can be marked ready — ${version.id} is not the head (${meta.head})`);
      }
    }
    // Idempotent: marking an already-ready head keeps the original timestamp.
    if (!meta.readyAt) {
      meta.readyAt = stamp();
      writeJson(metaPath(slug), meta);
    }
    return readyView(meta);
  }

  // The reviewer takes the head back out of the queue. Idempotent, like marking.
  function unmarkReady(slug) {
    const meta = requireMeta(slug);
    if (meta.readyAt) {
      meta.readyAt = null;
      writeJson(metaPath(slug), meta);
    }
    return readyView(meta);
  }

  function registerVersion(meta, { baseId, model, note }) {
    const slug = meta.slug;
    let maxNum = 1;
    for (const v of meta.versions) {
      const m = VERSION_ID.exec(v.id);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    const n = Math.max(Number.isInteger(meta.nextVersion) ? meta.nextVersion : 0, maxNum + 1);
    const id = `v${n}`;
    const createdAt = stamp();
    writeJson(versionPath(slug, id), model);
    meta.versions.push({ id, createdAt, note, elementCount: model.elements.length, baseId });
    meta.head = id;
    meta.nextVersion = n + 1;
    meta.updatedAt = createdAt;
    meta.readyAt = null;
    writeJson(metaPath(slug), meta);
    const version = versionView(meta.versions.find((v) => v.id === id), true, annotationCounts(slug, meta));
    return { version, diagram: publicDiagram(meta) };
  }

  function registerAgentVersion(slug, body = {}) {
    requireObject(body);
    rejectUnknown(body, AGENT_VERSION_KEYS);
    const meta = requireMeta(slug);
    if (typeof body.baseId !== 'string' || !body.baseId.trim()) {
      throw new HttpError(400, 'invalid_version', 'A new version needs baseId — the head version it was generated from');
    }
    const baseId = body.baseId.trim();
    if (baseId !== meta.head) {
      throw new HttpError(409, 'version_conflict', `Base version "${baseId}" is not the current head "${meta.head}"`);
    }
    if (body.model === undefined || body.model === null || typeof body.model !== 'object' || Array.isArray(body.model)) {
      throw new HttpError(400, 'invalid_model', 'A new version needs a model object with an "elements" array');
    }
    let model;
    try {
      model = validateModel(body.model);
    } catch (err) {
      if (err instanceof ModelError) throw new HttpError(422, 'cannot_register', `The model is not valid: ${err.message}`);
      throw err;
    }
    let note = '';
    if (body.note !== undefined && body.note !== null) {
      if (typeof body.note !== 'string') throw new HttpError(400, 'invalid_note', 'The note must be text');
      const trimmed = body.note.trim();
      if (trimmed) note = trimmed.length > MAX_NOTE ? `${trimmed.slice(0, MAX_NOTE - 1)}…` : trimmed;
    }
    const headModel = readVersionModel(slug, meta.head);
    if (JSON.stringify(model) === JSON.stringify(headModel)) {
      throw new HttpError(422, 'cannot_register', `The new version is identical to the current version (${meta.head})`);
    }
    return registerVersion(meta, { baseId, model, note });
  }

  function nextEventNumber(meta, events) {
    let max = 0;
    for (const e of events) {
      const m = EVENT_ID.exec(e.id);
      if (m) max = Math.max(max, Number(m[1]));
    }
    const n = Math.max(Number.isInteger(meta.nextEvent) ? meta.nextEvent : 0, max + 1, events.length + 1, 1);
    meta.nextEvent = n + 1;
    return `e${n}`;
  }

  function rollback(slug, body = {}) {
    requireObject(body);
    rejectUnknown(body, ROLLBACK_KEYS);
    const meta = requireMeta(slug);
    let from = meta.head;
    if (body.versionId !== undefined && body.versionId !== null && body.versionId !== 'head') {
      if (typeof body.versionId !== 'string' || !body.versionId.trim()) {
        throw new HttpError(400, 'invalid_version', 'versionId must be the version being rolled back from');
      }
      from = body.versionId.trim();
    }
    if (from !== meta.head) {
      throw new HttpError(409, 'version_conflict', `Version "${from}" is not the current head "${meta.head}"`);
    }
    if (typeof body.toVersionId !== 'string' || !body.toVersionId.trim()) {
      throw new HttpError(400, 'invalid_rollback', 'A rollback needs toVersionId — the version to make current again');
    }
    const target = resolveVersion(meta, body.toVersionId.trim());
    if (target.id === meta.head) {
      throw new HttpError(422, 'cannot_rollback', `Version "${target.id}" is already the current head`);
    }
    if (typeof body.reason !== 'string' || !body.reason.trim()) {
      throw new HttpError(400, 'invalid_reason', 'A rollback needs a reason — the next run reads it');
    }
    const why = body.reason.trim();
    if (why.length > MAX_REASON) {
      throw new HttpError(422, 'invalid_reason', `The reason is too long (${MAX_REASON} characters max)`);
    }

    const rejected = resolveVersion(meta, meta.head);
    const events = readEvents(slug).events;
    const lastAt = Date.parse(events[events.length - 1]?.at ?? '') || 0;
    const at = new Date(Math.max(Date.now(), lastAt + 1)).toISOString();
    const event = {
      id: nextEventNumber(meta, events),
      type: 'rollback',
      at,
      from: rejected.id,
      fromNote: rejected.note ?? '',
      to: target.id,
      reason: why,
      by: 'reviewer',
    };

    // Moving the head pointer is the whole rollback: the restored version keeps
    // its id, its timestamp and its snapshot, and the rejected one stays kept.
    meta.head = target.id;
    meta.updatedAt = at;
    meta.readyAt = null;
    writeJson(metaPath(slug), meta);
    writeJson(eventsPath(slug), { events: [...events, event] });
    return { event, diagram: publicDiagram(meta) };
  }

  function getEvents(slug) {
    const meta = requireMeta(slug);
    const events = readEvents(slug).events.slice().sort((a, b) => {
      if (a.at !== b.at) return a.at < b.at ? -1 : 1;
      return Number(String(a.id).slice(1)) - Number(String(b.id).slice(1));
    });
    return { slug: meta.slug, events };
  }

  function getRejections(slug, limit = 5) {
    const meta = requireMeta(slug);
    const rejected = readEvents(slug)
      .events.filter((e) => e.type === 'rollback')
      .slice(-limit)
      .reverse()
      .map((e) => ({
        id: e.id,
        at: e.at,
        rejectedVersionId: e.from,
        rejectedNote: e.fromNote ?? '',
        restoredVersionId: e.to,
        reason: e.reason,
      }));
    return { slug: meta.slug, rejections: rejected };
  }

  // ---------- Tags ----------
  // Mutable diagram metadata (not versioned). PUT replaces the whole set, POST
  // adds one tag idempotently, DELETE removes one.

  function setTags(slug, body) {
    const meta = requireMeta(slug);
    requireObject(body);
    rejectUnknown(body, TAG_SET_KEYS);
    if (body.tags === undefined) throw new HttpError(400, 'invalid_tags', 'tags must be an array of strings');
    meta.tags = normalizeTagList(body.tags);
    writeJson(metaPath(slug), meta);
    return { diagram: publicDiagram(meta) };
  }

  function addTag(slug, body) {
    const meta = requireMeta(slug);
    requireObject(body);
    rejectUnknown(body, TAG_ADD_KEYS);
    const tag = normalizeTag(body.tag);
    const tags = Array.isArray(meta.tags) ? meta.tags : [];
    const added = !tags.includes(tag);
    if (added) {
      if (tags.length >= MAX_TAGS) {
        throw new HttpError(400, 'too_many_tags', `A diagram can carry at most ${MAX_TAGS} tags`);
      }
      meta.tags = [...tags, tag];
      writeJson(metaPath(slug), meta);
    }
    return { diagram: publicDiagram(meta), added };
  }

  function removeTag(slug, rawTag) {
    const meta = requireMeta(slug);
    const tag = normalizeTag(rawTag);
    const tags = Array.isArray(meta.tags) ? meta.tags : [];
    if (!tags.includes(tag)) {
      throw new HttpError(404, 'tag_not_found', `Diagram "${slug}" has no tag "${tag}"`);
    }
    meta.tags = tags.filter((t) => t !== tag);
    writeJson(metaPath(slug), meta);
    return { diagram: publicDiagram(meta) };
  }

  function deleteDiagram(slug) {
    requireMeta(slug);
    metas.delete(slug);
    fs.rmSync(diagramDir(slug), { recursive: true, force: true });
    return { deleted: slug };
  }

  function deleteVersion(slug, versionId) {
    const meta = requireMeta(slug);
    if (typeof versionId !== 'string' || !versionId.trim()) {
      throw new HttpError(400, 'invalid_version', 'A version id is required');
    }
    const version = resolveVersion(meta, versionId.trim());
    if (version.id === meta.head) {
      throw new HttpError(422, 'cannot_delete_head', `Version "${version.id}" is current — roll back first to remove it`);
    }
    fs.rmSync(versionPath(slug, version.id), { force: true });
    meta.versions = meta.versions.filter((v) => v.id !== version.id);
    writeJson(metaPath(slug), meta);
    const data = readAnnotations(slug);
    const kept = data.annotations.filter((a) => a.versionId !== version.id);
    const notesRemoved = data.annotations.length - kept.length;
    if (notesRemoved) writeAnnotations(slug, { annotations: kept });
    return { deleted: version.id, versionId: version.id, notesRemoved, diagram: publicDiagram(meta) };
  }

  return {
    init,
    listDiagrams,
    listTags,
    setTags,
    addTag,
    removeTag,
    createDiagram,
    getDiagram,
    getVersions,
    getContent,
    getAnnotations,
    createAnnotation,
    updateAnnotation,
    deleteAnnotation,
    getReady,
    markReady,
    unmarkReady,
    registerAgentVersion,
    rollback,
    getEvents,
    getRejections,
    deleteDiagram,
    deleteVersion,
  };
}
