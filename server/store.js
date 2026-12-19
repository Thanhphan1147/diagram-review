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
const ANNOTATION_KEYS = new Set(['versionId', 'elementId', 'comment']);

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
      versionCount: meta.versions.length,
      elementCount: headVersion?.elementCount ?? 0,
      annotationCount: counts.get(meta.head) ?? 0,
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

  function writeNewDiagram({ slug, title, model, note }) {
    const created = stamp();
    const meta = {
      slug,
      title,
      createdAt: created,
      updatedAt: created,
      head: 'v1',
      nextVersion: 2,
      versions: [{ id: 'v1', createdAt: created, note, elementCount: model.elements.length }],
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
      writeNewDiagram({ slug, title, model, note: 'Initial version' });
    }
    return warnings;
  }

  function listDiagrams() {
    return [...metas.values()]
      .map((meta) => {
        const view = publicDiagram(meta);
        return {
          slug: view.slug,
          title: view.title,
          head: view.head,
          versionCount: view.versionCount,
          elementCount: view.elementCount,
          annotationCount: view.annotationCount,
          updatedAt: view.updatedAt,
        };
      })
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.title.localeCompare(b.title)));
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

    const meta = writeNewDiagram({ slug, title, model, note });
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
    if (typeof body.elementId !== 'string' || body.elementId.length === 0) {
      throw new HttpError(400, 'invalid_element', 'elementId must be an element id');
    }
    const model = readVersionModel(slug, version.id);
    if (!model.elements.some((el) => el.id === body.elementId)) {
      throw new HttpError(400, 'invalid_element', `Version ${version.id} has no element "${body.elementId}"`);
    }
    const comment = commentOrThrow(body.comment);
    const data = readAnnotations(slug);
    const id = takeAnnotationNumber(meta, data.annotations);
    const now = stamp();
    const annotation = { id, versionId: version.id, elementId: body.elementId, comment, createdAt: now, updatedAt: now };
    data.annotations.push(annotation);
    writeAnnotations(slug, data);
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
    return { deleted: annotation.id, versionId: annotation.versionId, elementId: annotation.elementId };
  }

  return {
    init,
    listDiagrams,
    createDiagram,
    getDiagram,
    getVersions,
    getContent,
    getAnnotations,
    createAnnotation,
    updateAnnotation,
    deleteAnnotation,
  };
}
