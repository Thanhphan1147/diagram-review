import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../server/store.js';

const MODEL = {
  elements: [
    { id: 'p', kind: 'box', x: 0, y: 0, width: 300, height: 160, text: 'Parent' },
    { id: 'c', kind: 'text', parentId: 'p', x: 10, y: 40, width: 240, text: 'Child text' },
  ],
};

const MODEL_V2 = {
  elements: [
    { id: 'p', kind: 'box', x: 0, y: 0, width: 300, height: 160, text: 'Parent, revised' },
    { id: 'c', kind: 'text', parentId: 'p', x: 10, y: 40, width: 240, text: 'Child text' },
  ],
};

const MODEL_V3 = {
  elements: [
    { id: 'p', kind: 'box', x: 0, y: 0, width: 300, height: 160, text: 'Parent, again' },
    { id: 'c', kind: 'text', parentId: 'p', x: 10, y: 40, width: 240, text: 'Child text' },
  ],
};

function makeStore() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'diagram-review-handoff-'));
  const dataDir = path.join(root, 'data');
  const samplesDir = path.join(root, 'samples');
  fs.mkdirSync(samplesDir, { recursive: true });
  fs.writeFileSync(path.join(samplesDir, 'demo.json'), JSON.stringify({ slug: 'demo', title: 'Demo', model: MODEL }));
  const store = createStore({ samplesDir, dataDir });
  store.init();
  return { store, dataDir, samplesDir };
}

function versionFiles(dataDir, slug = 'demo') {
  return fs.readdirSync(path.join(dataDir, slug, 'versions')).sort();
}

test('markReady flags the head, is idempotent and reports the shape agents poll', () => {
  const { store } = makeStore();
  assert.deepEqual(store.getReady('demo'), {
    slug: 'demo',
    ready: false,
    readyAt: null,
    headVersionId: 'v1',
    annotationCount: 0,
  });
  store.createAnnotation('demo', { elementId: 'p', comment: 'note' });
  const first = store.markReady('demo');
  assert.equal(first.ready, true);
  assert.equal(first.headVersionId, 'v1');
  assert.equal(first.annotationCount, 1);
  assert.ok(first.readyAt);
  const again = store.markReady('demo', { versionId: 'v1' });
  assert.equal(again.readyAt, first.readyAt, 'marking an already-ready head keeps the timestamp');

  assert.throws(() => store.markReady('demo', { versionId: 'v9' }), (e) => e.status === 404 && e.code === 'version_not_found');
  assert.throws(() => store.markReady('demo', { versionId: '' }), (e) => e.status === 400 && e.code === 'invalid_version');
  assert.throws(() => store.markReady('demo', { extra: 1 }), (e) => e.status === 400 && e.code === 'invalid_request');
  assert.throws(() => store.markReady('missing'), (e) => e.status === 404 && e.code === 'diagram_not_found');
});

test('registerAgentVersion writes vN+1 on top of baseId and clears ready', () => {
  const { store, dataDir } = makeStore();
  store.markReady('demo');
  const { version, diagram } = store.registerAgentVersion('demo', {
    baseId: 'v1',
    model: MODEL_V2,
    note: '  Revised the parent label  ',
  });
  assert.equal(version.id, 'v2');
  assert.equal(version.baseId, 'v1');
  assert.equal(version.isHead, true);
  assert.equal(version.note, 'Revised the parent label');
  assert.equal(version.elementCount, 2);
  assert.equal(diagram.head, 'v2');
  assert.equal(diagram.ready, false);
  assert.equal(diagram.readyAt, null);
  assert.equal(diagram.versionCount, 2);
  assert.deepEqual(store.getReady('demo'), {
    slug: 'demo',
    ready: false,
    readyAt: null,
    headVersionId: 'v2',
    annotationCount: 0,
  });
  const snapshot = JSON.parse(fs.readFileSync(path.join(dataDir, 'demo', 'versions', 'v2.json'), 'utf8'));
  assert.equal(snapshot.elements[0].text, 'Parent, revised');
  assert.equal(snapshot.elements[1].id, 'c', 'element ids are kept');
  assert.deepEqual(versionFiles(dataDir), ['v1.json', 'v2.json']);
  // A new note is new feedback, so it clears the ready flag; the snapshot and
  // the note itself are untouched.
  store.markReady('demo');
  store.createAnnotation('demo', { elementId: 'c', comment: 'after ready' });
  assert.equal(store.getReady('demo').ready, false);
  assert.equal(store.getReady('demo').readyAt, null);
  assert.deepEqual(diagramSummary(store), { head: 'v2', ready: false, versionCount: 2 });
});

function diagramSummary(store) {
  const d = store.getDiagram('demo').diagram;
  return { head: d.head, ready: d.ready, versionCount: d.versionCount };
}

test('unmarkReady takes the head back out of the queue, idempotently', () => {
  const { store } = makeStore();
  assert.equal(store.unmarkReady('demo').ready, false, 'already not ready: a no-op');
  store.markReady('demo');
  const after = store.unmarkReady('demo');
  assert.deepEqual(after, { slug: 'demo', ready: false, readyAt: null, headVersionId: 'v1', annotationCount: 0 });
  assert.equal(store.getReady('demo').ready, false);
  assert.equal(store.unmarkReady('demo').ready, false, 'second unmark is a no-op');
  assert.equal(store.getDiagram('demo').diagram.versionCount, 1, 'no version is touched by unmarkReady');
  assert.throws(() => store.unmarkReady('missing'), (e) => e.status === 404 && e.code === 'diagram_not_found');
});

test('adding a note clears ready; editing or deleting a note does not', () => {
  const { store } = makeStore();
  store.markReady('demo');
  const added = store.createAnnotation('demo', { elementId: 'p', comment: 'one' });
  assert.equal(store.getReady('demo').ready, false, 'a new note un-readies the head');

  store.markReady('demo');
  const readyAt = store.getReady('demo').readyAt;
  store.updateAnnotation('demo', added.annotation.id, { comment: 'one, edited' });
  assert.equal(store.getReady('demo').ready, true, 'editing an existing note does not un-ready');
  assert.equal(store.getReady('demo').readyAt, readyAt);
  store.deleteAnnotation('demo', added.annotation.id);
  assert.equal(store.getReady('demo').ready, true, 'deleting a note does not un-ready');
  store.createAnnotation('demo', { elementId: 'c', comment: 'new feedback' });
  assert.equal(store.getReady('demo').ready, false, 'the next new note does');
});

test('registerAgentVersion validation: 400s, stale base 409, invalid or identical model 422, nothing written', () => {
  const { store, dataDir } = makeStore();
  const before = versionFiles(dataDir);
  const fails = [
    [{ model: MODEL_V2 }, 400, 'invalid_version'],
    [{ baseId: 'v1' }, 400, 'invalid_model'],
    [{ baseId: 'v1', model: { elements: [] } }, 422, 'cannot_register'],
    [{ baseId: 'v1', model: { elements: [{ id: 'x', kind: 'box', x: 0, y: 0, width: 10 }] } }, 422, 'cannot_register'],
    [{ baseId: 'v1', model: MODEL }, 422, 'cannot_register'],
    [{ baseId: 'v1', model: MODEL_V2, note: 7 }, 400, 'invalid_note'],
    [{ baseId: 'v1', model: MODEL_V2, extra: true }, 400, 'invalid_request'],
  ];
  for (const [body, status, code] of fails) {
    assert.throws(() => store.registerAgentVersion('demo', body), (e) => e.status === status && e.code === code, JSON.stringify(body));
  }
  assert.deepEqual(versionFiles(dataDir), before, 'no snapshot written by a refused registration');
  assert.equal(store.getDiagram('demo').diagram.head, 'v1');

  store.registerAgentVersion('demo', { baseId: 'v1', model: MODEL_V2 });
  assert.throws(
    () => store.registerAgentVersion('demo', { baseId: 'v1', model: MODEL_V3 }),
    (e) => e.status === 409 && e.code === 'version_conflict' && /"v2"/.test(e.message),
  );
  assert.equal(store.getDiagram('demo').diagram.head, 'v2');
  assert.deepEqual(versionFiles(dataDir), ['v1.json', 'v2.json']);
  assert.throws(() => store.registerAgentVersion('missing', { baseId: 'v1', model: MODEL_V2 }), (e) => e.status === 404);
});

test('agent notes are trimmed, default to empty and are capped at 300 characters with an ellipsis', () => {
  const { store } = makeStore();
  const a = store.registerAgentVersion('demo', { baseId: 'v1', model: MODEL_V2, note: '   ' });
  assert.equal(a.version.id, 'v2');
  assert.equal(a.version.note, '');
  const long = 'x'.repeat(400);
  const b = store.registerAgentVersion('demo', { baseId: 'v2', model: MODEL_V3, note: long });
  assert.equal(b.version.id, 'v3');
  assert.equal(b.version.note.length, 300);
  assert.ok(b.version.note.endsWith('…'));
});

test('rollback moves the head pointer: nothing deleted, rejected notes stay locked, next version continues numbering', () => {
  const { store, dataDir } = makeStore();
  const oldNote = store.createAnnotation('demo', { elementId: 'p', comment: 'v1 note' }).annotation;
  store.registerAgentVersion('demo', { baseId: 'v1', model: MODEL_V2, note: 'Agent revision' });
  const agentNote = store.createAnnotation('demo', { elementId: 'c', comment: 'note on v2' }).annotation;
  store.markReady('demo');

  const { event, diagram } = store.rollback('demo', { versionId: 'v2', toVersionId: 'v1', reason: '  The label got shorter, not clearer  ' });
  assert.deepEqual(Object.keys(event), ['id', 'type', 'at', 'from', 'fromNote', 'to', 'reason', 'by']);
  assert.equal(event.id, 'e1');
  assert.equal(event.type, 'rollback');
  assert.equal(event.from, 'v2');
  assert.equal(event.fromNote, 'Agent revision');
  assert.equal(event.to, 'v1');
  assert.equal(event.reason, 'The label got shorter, not clearer');
  assert.equal(event.by, 'reviewer');
  assert.equal(diagram.head, 'v1');
  assert.equal(diagram.ready, false);
  assert.equal(diagram.readyAt, null);
  assert.equal(diagram.versionCount, 2);

  // The rejected version stays in the store with its snapshot and its notes.
  assert.deepEqual(versionFiles(dataDir), ['v1.json', 'v2.json']);
  const rejectedModel = store.getContent('demo', 'v2');
  assert.equal(rejectedModel.model.elements[0].text, 'Parent, revised');
  assert.equal(rejectedModel.version.isHead, false);
  assert.equal(rejectedModel.ready, false);
  assert.deepEqual(store.getAnnotations('demo', 'v2').annotations.map((a) => a.id), [agentNote.id]);
  assert.throws(() => store.updateAnnotation('demo', agentNote.id, { comment: 'edit' }), (e) => e.status === 409 && e.code === 'version_not_head');
  assert.throws(() => store.deleteAnnotation('demo', agentNote.id), (e) => e.status === 409 && e.code === 'version_not_head');
  assert.deepEqual(store.getAnnotations('demo', 'v1').annotations.map((a) => a.id), [oldNote.id]);

  // Events and the shaped rejection record for the next run.
  const { events } = store.getEvents('demo');
  assert.deepEqual(events, [event]);
  assert.deepEqual(store.getRejections('demo'), {
    slug: 'demo',
    rejections: [
      {
        id: 'e1',
        at: event.at,
        rejectedVersionId: 'v2',
        rejectedNote: 'Agent revision',
        restoredVersionId: 'v1',
        reason: 'The label got shorter, not clearer',
      },
    ],
  });

  // The next agent version is based on the restored head and keeps counting.
  const next = store.registerAgentVersion('demo', { baseId: 'v1', model: MODEL_V3, note: 'Second attempt' });
  assert.equal(next.version.id, 'v3');
  assert.equal(next.version.baseId, 'v1');
  assert.deepEqual(store.getDiagram('demo').diagram.versions.map((v) => v.id), ['v1', 'v2', 'v3']);
});

test('rollback validation: stale from 409, unknown or current target, blank or long reason, unknown fields', () => {
  const { store } = makeStore();
  store.registerAgentVersion('demo', { baseId: 'v1', model: MODEL_V2 });
  const fails = [
    [{ versionId: 'v1', toVersionId: 'v2', reason: 'x' }, 409, 'version_conflict'],
    [{ versionId: 'v9', toVersionId: 'v1', reason: 'x' }, 409, 'version_conflict'],
    [{ toVersionId: 'v9', reason: 'x' }, 404, 'version_not_found'],
    [{}, 400, 'invalid_rollback'],
    [{ toVersionId: 'v2', reason: 'x' }, 422, 'cannot_rollback'],
    [{ toVersionId: 'v1' }, 400, 'invalid_reason'],
    [{ toVersionId: 'v1', reason: '   ' }, 400, 'invalid_reason'],
    [{ toVersionId: 'v1', reason: 'x'.repeat(1001) }, 422, 'invalid_reason'],
    [{ toVersionId: 'v1', reason: 'x', extra: 1 }, 400, 'invalid_request'],
  ];
  for (const [body, status, code] of fails) {
    assert.throws(() => store.rollback('demo', body), (e) => e.status === status && e.code === code, JSON.stringify(body));
  }
  assert.equal(store.getDiagram('demo').diagram.head, 'v2');
  assert.deepEqual(store.getEvents('demo').events, []);
});

test('stacked rollbacks keep event order, newest-first rejections, and cap rejections at five', () => {
  const { store } = makeStore();
  const models = [MODEL_V2, MODEL_V3];
  const make = (i) => ({
    elements: [
      { id: 'p', kind: 'box', x: 0, y: 0, width: 300, height: 160, text: `Parent ${i}` },
      { id: 'c', kind: 'text', parentId: 'p', x: 10, y: 40, width: 240, text: 'Child text' },
    ],
  });
  for (let i = 0; i < 6; i += 1) {
    const head = store.getDiagram('demo').diagram.head;
    const reg = store.registerAgentVersion('demo', { baseId: head, model: make(i), note: `attempt ${i}` });
    const r = store.rollback('demo', { toVersionId: 'v1', reason: `reason ${i}` });
    assert.equal(r.event.from, reg.version.id);
    assert.equal(r.event.to, 'v1');
  }
  const { events } = store.getEvents('demo');
  assert.equal(events.length, 6);
  assert.deepEqual(events.map((e) => e.id), ['e1', 'e2', 'e3', 'e4', 'e5', 'e6']);
  assert.ok(events.every((e, i) => i === 0 || events[i - 1].at < e.at), 'event timestamps strictly increase');
  const { rejections } = store.getRejections('demo');
  assert.equal(rejections.length, 5);
  assert.deepEqual(rejections.map((r) => r.id), ['e6', 'e5', 'e4', 'e3', 'e2']);
  assert.deepEqual(rejections.map((r) => r.reason), ['reason 5', 'reason 4', 'reason 3', 'reason 2', 'reason 1']);
  assert.deepEqual(rejections[0], {
    id: 'e6',
    at: events[5].at,
    rejectedVersionId: 'v7',
    rejectedNote: 'attempt 5',
    restoredVersionId: 'v1',
    reason: 'reason 5',
  });
  assert.ok(models.length === 2);
});

test('deleteVersion removes a non-head version and its notes; the head is protected; ids are never reused', () => {
  const { store, dataDir } = makeStore();
  store.registerAgentVersion('demo', { baseId: 'v1', model: MODEL_V2, note: 'Agent revision' });
  store.createAnnotation('demo', { elementId: 'c', comment: 'note on v2' });
  store.rollback('demo', { toVersionId: 'v1', reason: 'nope' });
  store.registerAgentVersion('demo', { baseId: 'v1', model: MODEL_V3, note: 'Second attempt' });
  const keptNote = store.createAnnotation('demo', { elementId: 'p', comment: 'note on v3' }).annotation;

  assert.throws(() => store.deleteVersion('demo', 'v3'), (e) => e.status === 422 && e.code === 'cannot_delete_head');
  assert.throws(() => store.deleteVersion('demo', 'v9'), (e) => e.status === 404 && e.code === 'version_not_found');
  assert.throws(() => store.deleteVersion('demo', ''), (e) => e.status === 400 && e.code === 'invalid_version');
  assert.throws(() => store.deleteVersion('missing', 'v1'), (e) => e.status === 404 && e.code === 'diagram_not_found');

  const res = store.deleteVersion('demo', 'v2');
  assert.equal(res.deleted, 'v2');
  assert.equal(res.notesRemoved, 1);
  assert.deepEqual(versionFiles(dataDir), ['v1.json', 'v3.json']);
  assert.deepEqual(store.getDiagram('demo').diagram.versions.map((v) => v.id), ['v1', 'v3']);
  assert.throws(() => store.getAnnotations('demo', 'v2'), (e) => e.status === 404 && e.code === 'version_not_found');
  assert.deepEqual(store.getAnnotations('demo', 'v3').annotations.map((a) => a.id), [keptNote.id]);
  assert.throws(() => store.deleteVersion('demo', 'v2'), (e) => e.status === 404);
  // History is not rewritten by a delete; the next version number is never reused.
  assert.equal(store.getEvents('demo').events.length, 1);
  const next = store.registerAgentVersion('demo', { baseId: 'v3', model: MODEL_V2, note: 'Fourth' });
  assert.equal(next.version.id, 'v4');
});

test('deleteDiagram removes the entry and its directory; a later diagram with the same slug starts fresh', () => {
  const { store, dataDir } = makeStore();
  assert.deepEqual(store.deleteDiagram('demo'), { deleted: 'demo' });
  assert.deepEqual(store.listDiagrams(), []);
  assert.equal(fs.existsSync(path.join(dataDir, 'demo')), false);
  assert.throws(() => store.deleteDiagram('demo'), (e) => e.status === 404 && e.code === 'diagram_not_found');

  const created = store.createDiagram({ title: 'Demo', slug: 'demo', model: MODEL });
  assert.equal(created.diagram.head, 'v1');
  assert.equal(created.diagram.versionCount, 1);
  assert.deepEqual(store.getEvents('demo').events, []);
  assert.equal(store.getReady('demo').ready, false);
});

test('version numbering, ready and events survive a store restart', () => {
  const { store, dataDir, samplesDir } = makeStore();
  store.markReady('demo');
  store.registerAgentVersion('demo', { baseId: 'v1', model: MODEL_V2, note: 'Agent revision' });
  store.rollback('demo', { toVersionId: 'v1', reason: 'not quite' });
  store.markReady('demo');

  const reopened = createStore({ samplesDir, dataDir });
  reopened.init();
  assert.equal(reopened.getReady('demo').ready, true);
  assert.equal(reopened.getReady('demo').headVersionId, 'v1');
  const next = reopened.registerAgentVersion('demo', { baseId: 'v1', model: MODEL_V3, note: 'Third' });
  assert.equal(next.version.id, 'v3');
  const second = reopened.rollback('demo', { toVersionId: 'v1', reason: 'again' });
  assert.equal(second.event.id, 'e2');
  assert.deepEqual(reopened.getRejections('demo').rejections.map((r) => r.id), ['e2', 'e1']);
});
