import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore, HttpError } from '../server/store.js';

const MODEL = {
  elements: [
    { id: 'p', kind: 'box', x: 0, y: 0, width: 300, height: 160, text: 'Parent' },
    { id: 'c', kind: 'text', parentId: 'p', x: 10, y: 40, width: 240, text: 'Child text' },
    { id: 'q', kind: 'box', x: 400, y: 0, width: 200, height: 90, text: 'Next' },
  ],
  links: [{ from: 'p', to: 'q', label: 'hand-off' }],
};

function makeStore() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'diagram-review-ann-'));
  const dataDir = path.join(root, 'data');
  const samplesDir = path.join(root, 'samples');
  fs.mkdirSync(samplesDir, { recursive: true });
  fs.writeFileSync(path.join(samplesDir, 'demo.json'), JSON.stringify({ slug: 'demo', title: 'Demo', model: MODEL }));
  const store = createStore({ samplesDir, dataDir });
  store.init();
  return { store, dataDir };
}

// Register a second version directly in the store's files (the agent-version
// API arrives in step 3); v2 becomes head and v1 is now an older version.
function addV2(store, dataDir, slug) {
  const metaFile = path.join(dataDir, slug, 'meta.json');
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  const model = JSON.parse(fs.readFileSync(path.join(dataDir, slug, 'versions', 'v1.json'), 'utf8'));
  fs.writeFileSync(path.join(dataDir, slug, 'versions', 'v2.json'), JSON.stringify(model));
  meta.versions.push({ id: 'v2', createdAt: new Date(Date.now() + 5000).toISOString(), note: 'Agent revision', elementCount: model.elements.length });
  meta.head = 'v2';
  meta.nextVersion = 3;
  fs.writeFileSync(metaFile, JSON.stringify(meta));
  // reload the store in memory
  const reloaded = createStore({ samplesDir: path.join(dataDir, '..', 'samples'), dataDir });
  reloaded.init();
  return reloaded;
}

test('creating a note stores the element, version, trimmed comment and timestamps', () => {
  const { store } = makeStore();
  const { annotation } = store.createAnnotation('demo', { elementId: 'c', comment: '  Make this shorter  ' });
  assert.deepEqual(Object.keys(annotation), ['id', 'versionId', 'elementId', 'comment', 'createdAt', 'updatedAt']);
  assert.equal(annotation.id, 'a1');
  assert.equal(annotation.versionId, 'v1');
  assert.equal(annotation.elementId, 'c');
  assert.equal(annotation.comment, 'Make this shorter');
  assert.equal(annotation.createdAt, annotation.updatedAt);

  const { annotation: second } = store.createAnnotation('demo', { elementId: 'p', comment: 'Parent note' });
  assert.equal(second.id, 'a2');
  assert.ok(second.createdAt > annotation.createdAt, 'timestamps are strictly increasing');
});

test('any element can be annotated: leaf box, text child, and a parent with children', () => {
  const { store } = makeStore();
  for (const elementId of ['p', 'c']) {
    const { annotation } = store.createAnnotation('demo', { elementId, comment: `note on ${elementId}` });
    assert.equal(annotation.elementId, elementId);
  }
  const list = store.getAnnotations('demo').annotations;
  assert.deepEqual(list.map((a) => a.elementId), ['p', 'c']);
});

test('getAnnotations returns only the requested version, oldest first, with isHead', () => {
  const { store, dataDir } = makeStore();
  store.createAnnotation('demo', { elementId: 'p', comment: 'on v1' });
  const s2 = addV2(store, dataDir, 'demo');
  s2.createAnnotation('demo', { elementId: 'p', comment: 'on v2 first' });
  s2.createAnnotation('demo', { elementId: 'c', comment: 'on v2 second' });

  const head = s2.getAnnotations('demo');
  assert.equal(head.version, 'v2');
  assert.equal(head.isHead, true);
  assert.deepEqual(head.annotations.map((a) => a.comment), ['on v2 first', 'on v2 second']);

  const old = s2.getAnnotations('demo', 'v1');
  assert.equal(old.version, 'v1');
  assert.equal(old.isHead, false);
  assert.deepEqual(old.annotations.map((a) => a.comment), ['on v1']);

  // Counts appear in the list and version views per version.
  assert.equal(s2.listDiagrams().find((d) => d.slug === 'demo').annotationCount, 2);
  const versions = s2.getVersions('demo').versions;
  assert.equal(versions.find((v) => v.id === 'v2').annotationCount, 2);
  assert.equal(versions.find((v) => v.id === 'v1').annotationCount, 1);
});

test('notes are rejected for unknown elements, versions, empty comments and unknown fields', () => {
  const { store } = makeStore();
  assert.throws(() => store.createAnnotation('demo', { elementId: 'nope', comment: 'x' }), (e) => e.status === 400 && e.code === 'invalid_element');
  assert.throws(() => store.createAnnotation('demo', { elementId: 'p' }), (e) => e.status === 400 && e.code === 'invalid_comment');
  assert.throws(() => store.createAnnotation('demo', { elementId: 'p', comment: '   ' }), (e) => e.status === 400 && e.code === 'invalid_comment');
  assert.throws(() => store.createAnnotation('demo', { elementId: 'p', comment: 'x'.repeat(2001) }), /at most 2000/);
  assert.throws(() => store.createAnnotation('demo', { elementId: 'p', comment: 'x', extra: 1 }), (e) => e.status === 400 && e.code === 'invalid_request');
  assert.throws(() => store.createAnnotation('demo', { elementId: 'p', comment: 'x', versionId: 'v9' }), (e) => e.status === 404 && e.code === 'version_not_found');
  assert.throws(() => store.createAnnotation('missing', { elementId: 'p', comment: 'x' }), (e) => e.status === 404 && e.code === 'diagram_not_found');
});

test('update edits the comment and keeps id, elementId and createdAt', () => {
  const { store } = makeStore();
  const { annotation } = store.createAnnotation('demo', { elementId: 'p', comment: 'first' });
  const { annotation: updated } = store.updateAnnotation('demo', annotation.id, { comment: '  second  ' });
  assert.equal(updated.id, annotation.id);
  assert.equal(updated.elementId, 'p');
  assert.equal(updated.createdAt, annotation.createdAt);
  assert.equal(updated.comment, 'second');
  assert.ok(updated.updatedAt > annotation.updatedAt);
  assert.equal(store.getAnnotations('demo').annotations[0].comment, 'second');
  assert.throws(() => store.updateAnnotation('demo', 'a99', { comment: 'x' }), (e) => e.status === 404 && e.code === 'annotation_not_found');
  assert.throws(() => store.updateAnnotation('demo', annotation.id, { comment: '' }), (e) => e.status === 400);
  assert.throws(() => store.updateAnnotation('demo', annotation.id, { comment: 'x', elementId: 'c' }), (e) => e.status === 400);
});

test('delete removes a note; annotation ids are never reused afterwards', () => {
  const { store, dataDir } = makeStore();
  const a = store.createAnnotation('demo', { elementId: 'p', comment: 'one' }).annotation;
  const b = store.createAnnotation('demo', { elementId: 'c', comment: 'two' }).annotation;
  const res = store.deleteAnnotation('demo', a.id);
  assert.deepEqual(res, { deleted: 'a1', versionId: 'v1', elementId: 'p' });
  assert.deepEqual(store.getAnnotations('demo').annotations.map((x) => x.id), ['a2']);
  const c = store.createAnnotation('demo', { elementId: 'p', comment: 'three' }).annotation;
  assert.equal(c.id, 'a3');
  assert.equal(b.id, 'a2');
  assert.throws(() => store.deleteAnnotation('demo', a.id), (e) => e.status === 404 && e.code === 'annotation_not_found');

  // ids stay retired across a store restart
  const reopened = createStore({ samplesDir: path.join(dataDir, '..', 'samples'), dataDir });
  reopened.init();
  assert.equal(reopened.createAnnotation('demo', { elementId: 'p', comment: 'four' }).annotation.id, 'a4');
});

test('a note can target a link: create, list, update, delete', () => {
  const { store } = makeStore();
  const { annotation } = store.createAnnotation('demo', { linkId: 'p->q', comment: '  Explain this hand-off  ' });
  assert.deepEqual(Object.keys(annotation), ['id', 'versionId', 'linkId', 'comment', 'createdAt', 'updatedAt']);
  assert.equal(annotation.id, 'a1');
  assert.equal(annotation.versionId, 'v1');
  assert.equal(annotation.linkId, 'p->q');
  assert.equal(annotation.elementId, undefined);
  assert.equal(annotation.comment, 'Explain this hand-off');

  // Element and link notes share one id sequence and one count.
  const el = store.createAnnotation('demo', { elementId: 'p', comment: 'element note' }).annotation;
  assert.equal(el.id, 'a2');
  assert.equal(store.listDiagrams().find((d) => d.slug === 'demo').annotationCount, 2);
  assert.equal(store.getDiagram('demo').diagram.versions[0].annotationCount, 2);
  assert.equal(store.getReady('demo').annotationCount, 2);
  const list = store.getAnnotations('demo').annotations;
  assert.deepEqual(
    list.map((a) => [a.id, a.elementId ?? null, a.linkId ?? null]),
    [['a1', null, 'p->q'], ['a2', 'p', null]],
  );

  const { annotation: updated } = store.updateAnnotation('demo', annotation.id, { comment: '  Clearer  ' });
  assert.equal(updated.linkId, 'p->q');
  assert.equal(updated.elementId, undefined);
  assert.equal(updated.id, 'a1');
  assert.equal(updated.comment, 'Clearer');
  assert.deepEqual(store.deleteAnnotation('demo', annotation.id), { deleted: 'a1', versionId: 'v1', linkId: 'p->q' });
  assert.deepEqual(store.getAnnotations('demo').annotations.map((a) => a.id), ['a2']);
});

test('link notes are validated: unknown/reversed link, both targets, neither target, blank comment, older version', () => {
  const { store, dataDir } = makeStore();
  assert.throws(() => store.createAnnotation('demo', { linkId: 'p->nope', comment: 'x' }), (e) => e.status === 400 && e.code === 'invalid_link');
  assert.throws(() => store.createAnnotation('demo', { linkId: 'q->p', comment: 'x' }), (e) => e.status === 400 && e.code === 'invalid_link');
  assert.throws(() => store.createAnnotation('demo', { linkId: '', comment: 'x' }), (e) => e.status === 400 && e.code === 'invalid_link');
  assert.throws(() => store.createAnnotation('demo', { linkId: 7, comment: 'x' }), (e) => e.status === 400 && e.code === 'invalid_link');
  assert.throws(() => store.createAnnotation('demo', { linkId: 'p->q', elementId: 'p', comment: 'x' }), (e) => e.status === 400 && e.code === 'invalid_request');
  assert.throws(() => store.createAnnotation('demo', { comment: 'x' }), (e) => e.status === 400 && e.code === 'invalid_element');
  assert.throws(() => store.createAnnotation('demo', { linkId: 'p->q', comment: '   ' }), (e) => e.status === 400 && e.code === 'invalid_comment');

  const linkNote = store.createAnnotation('demo', { linkId: 'p->q', comment: 'v1 link note' }).annotation;
  // A new link note is new feedback too: it clears the ready flag.
  store.markReady('demo');
  store.createAnnotation('demo', { linkId: 'p->q', comment: 'second link note' });
  assert.equal(store.getReady('demo').ready, false);

  const s2 = addV2(store, dataDir, 'demo');
  assert.throws(() => s2.createAnnotation('demo', { linkId: 'p->q', comment: 'x', versionId: 'v1' }), (e) => e.status === 409 && e.code === 'version_not_head');
  assert.throws(() => s2.updateAnnotation('demo', linkNote.id, { comment: 'edit' }), (e) => e.status === 409 && e.code === 'version_not_head');
  assert.throws(() => s2.deleteAnnotation('demo', linkNote.id), (e) => e.status === 409 && e.code === 'version_not_head');
  // A version without links cannot take a link note.
  const created = s2.createDiagram({ title: 'Unlinked', slug: 'unlinked', model: { elements: [{ id: 'a', kind: 'box', x: 0, y: 0, width: 80, height: 40 }] } });
  assert.equal(created.diagram.head, 'v1');
  assert.throws(() => s2.createAnnotation('unlinked', { linkId: 'a->a', comment: 'x' }), (e) => e.status === 400 && e.code === 'invalid_link');
});

test('notes on an older version are read-only: create, update and delete all 409', () => {
  const { store, dataDir } = makeStore();
  const oldNote = store.createAnnotation('demo', { elementId: 'p', comment: 'v1 note' }).annotation;
  const s2 = addV2(store, dataDir, 'demo');

  assert.throws(() => s2.createAnnotation('demo', { elementId: 'p', comment: 'x', versionId: 'v1' }), (e) => e.status === 409 && e.code === 'version_not_head');
  assert.throws(() => s2.updateAnnotation('demo', oldNote.id, { comment: 'edited' }), (e) => e.status === 409 && e.code === 'version_not_head');
  assert.throws(() => s2.deleteAnnotation('demo', oldNote.id), (e) => e.status === 409 && e.code === 'version_not_head');
  assert.equal(s2.getAnnotations('demo', 'v1').annotations[0].comment, 'v1 note');
});
