import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';

const MODEL = {
  elements: [
    { id: 'start', kind: 'box', x: 0, y: 0, width: 160, height: 80, text: 'Start' },
    { id: 'note', kind: 'text', x: 0, y: 100, width: 260, text: 'A note under the box' },
  ],
};

const MODEL_B = {
  elements: [
    { id: 'start', kind: 'box', x: 0, y: 0, width: 160, height: 80, text: 'Start, revised' },
    { id: 'note', kind: 'text', x: 0, y: 100, width: 260, text: 'A note under the box' },
  ],
};

function makeServer() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'diagram-review-handoff-api-'));
  const dataDir = path.join(root, 'data');
  const samplesDir = path.join(root, 'samples');
  const publicDir = path.join(root, 'dist');
  fs.mkdirSync(samplesDir, { recursive: true });
  fs.mkdirSync(path.join(publicDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><html><body><div id="app"></div></body></html>');
  fs.writeFileSync(path.join(samplesDir, 'seed.json'), JSON.stringify({ slug: 'seed', title: 'Seed diagram', model: MODEL }));
  const { app } = createApp({ samplesDir, dataDir, publicDir });
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      resolve({
        base: `http://127.0.0.1:${server.address().port}`,
        dataDir,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

const send = (base, method, url, body) =>
  fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

test('ready endpoint: tiny JSON with no-store + ETag, 304 on revalidation, ETag changes when state changes', async () => {
  const s = await makeServer();
  try {
    let res = await fetch(`${s.base}/api/diagrams/seed/ready`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const etag = res.headers.get('etag');
    assert.ok(etag && etag.length > 2, 'ETag is set');
    assert.deepEqual(await res.json(), { slug: 'seed', ready: false, readyAt: null, headVersionId: 'v1', annotationCount: 0 });

    res = await fetch(`${s.base}/api/diagrams/seed/ready`, { headers: { 'If-None-Match': etag } });
    assert.equal(res.status, 304);
    assert.equal((await res.text()).length, 0);

    res = await send(s.base, 'POST', '/api/diagrams/seed/ready', { versionId: 'v1' });
    assert.equal(res.status, 200);
    const ready = await res.json();
    assert.equal(ready.ready, true);
    assert.equal(ready.headVersionId, 'v1');
    assert.equal(ready.annotationCount, 0);

    res = await fetch(`${s.base}/api/diagrams/seed/ready`, { headers: { 'If-None-Match': etag } });
    assert.equal(res.status, 200, 'old ETag no longer matches');
    const etag2 = res.headers.get('etag');
    assert.notEqual(etag2, etag);
    assert.equal((await res.json()).ready, true);

    res = await send(s.base, 'POST', '/api/diagrams/seed/annotations', { elementId: 'start', comment: 'new feedback' });
    assert.equal(res.status, 201);
    res = await fetch(`${s.base}/api/diagrams/seed/ready`);
    let noteReady = await res.json();
    assert.equal(noteReady.ready, false, 'a new note clears the ready flag');
    assert.equal(noteReady.annotationCount, 1);

    res = await send(s.base, 'POST', '/api/diagrams/seed/ready', { versionId: 'v1' });
    assert.equal((await res.json()).ready, true);
    res = await send(s.base, 'DELETE', '/api/diagrams/seed/ready');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { slug: 'seed', ready: false, readyAt: null, headVersionId: 'v1', annotationCount: 1 });
    res = await send(s.base, 'DELETE', '/api/diagrams/seed/ready');
    assert.equal(res.status, 200);
    assert.equal((await res.json()).ready, false, 'DELETE /ready is idempotent');
    res = await send(s.base, 'DELETE', '/api/diagrams/missing/ready');
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'diagram_not_found');

    res = await send(s.base, 'POST', '/api/diagrams/seed/ready', { versionId: 'v2' });
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'version_not_found');

    res = await fetch(`${s.base}/api/diagrams/missing/ready`);
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'diagram_not_found');
  } finally {
    await s.close();
  }
});

test('agent versions over HTTP: 201 + Location, conflict 409 naming the head, validation, ready cleared', async () => {
  const s = await makeServer();
  try {
    await send(s.base, 'POST', '/api/diagrams/seed/ready', { versionId: 'v1' });
    await send(s.base, 'POST', '/api/diagrams/seed/annotations', { elementId: 'start', comment: 'Keep the title short' });

    let res = await send(s.base, 'POST', '/api/diagrams/seed/versions', {
      baseId: 'v1',
      model: MODEL_B,
      note: 'Reworded the box label after review.',
    });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('location'), '/api/diagrams/seed/content?version=v2');
    const created = await res.json();
    assert.equal(created.version.id, 'v2');
    assert.equal(created.version.baseId, 'v1');
    assert.equal(created.version.isHead, true);
    assert.equal(created.version.annotationCount, 0);
    assert.equal(created.diagram.head, 'v2');
    assert.equal(created.diagram.ready, false);
    assert.deepEqual(created.diagram.versions.map((v) => [v.id, v.baseId]), [['v1', null], ['v2', 'v1']]);

    res = await fetch(`${s.base}/api/diagrams/seed/content?version=v2`);
    assert.equal((await res.json()).model.elements[0].text, 'Start, revised');
    // The note written on v1 stays on v1 (and v1 is now read-only).
    res = await fetch(`${s.base}/api/diagrams/seed/annotations?version=v1`);
    assert.deepEqual((await res.json()).annotations.map((a) => a.elementId), ['start']);
    res = await send(s.base, 'POST', '/api/diagrams/seed/annotations', { elementId: 'start', comment: 'on v1', versionId: 'v1' });
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error.code, 'version_not_head');

    // Stale base: 409 naming the current head; nothing changes.
    res = await send(s.base, 'POST', '/api/diagrams/seed/versions', { baseId: 'v1', model: MODEL_B, note: 'again' });
    assert.equal(res.status, 409);
    const conflict = await res.json();
    assert.equal(conflict.error.code, 'version_conflict');
    assert.match(conflict.error.message, /"v2"/);
    assert.equal((await (await fetch(`${s.base}/api/diagrams/seed`)).json()).diagram.versionCount, 2);

    // Identical, invalid and malformed bodies.
    res = await send(s.base, 'POST', '/api/diagrams/seed/versions', { baseId: 'v2', model: MODEL_B });
    assert.equal(res.status, 422);
    assert.equal((await res.json()).error.code, 'cannot_register');
    res = await send(s.base, 'POST', '/api/diagrams/seed/versions', { baseId: 'v2', model: { elements: [] } });
    assert.equal(res.status, 422);
    assert.equal((await res.json()).error.code, 'cannot_register');
    res = await send(s.base, 'POST', '/api/diagrams/seed/versions', { model: MODEL_B });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_version');
    res = await send(s.base, 'POST', '/api/diagrams/seed/versions', { baseId: 'v2', model: MODEL_B, note: 5 });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_note');
  } finally {
    await s.close();
  }
});

test('rollback over HTTP: 201 + Location, events and rejections readback, rejected notes stay locked', async () => {
  const s = await makeServer();
  try {
    await send(s.base, 'POST', '/api/diagrams/seed/versions', { baseId: 'v1', model: MODEL_B, note: 'Agent revision' });
    await send(s.base, 'POST', '/api/diagrams/seed/annotations', { elementId: 'note', comment: 'note on v2' });
    await send(s.base, 'POST', '/api/diagrams/seed/ready', {});

    // A blank reason is a 400 and records nothing (head is v2 here, target v1).
    let res = await send(s.base, 'POST', '/api/diagrams/seed/rollbacks', { toVersionId: 'v1', reason: '   ' });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_reason');
    assert.equal((await (await fetch(`${s.base}/api/diagrams/seed/events`)).json()).events.length, 0);

    res = await send(s.base, 'POST', '/api/diagrams/seed/rollbacks', {
      versionId: 'v2',
      toVersionId: 'v1',
      reason: 'The revision dropped the note element.',
    });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('location'), '/api/diagrams/seed/content?version=v1');
    const { event, diagram } = await res.json();
    assert.equal(event.id, 'e1');
    assert.equal(event.from, 'v2');
    assert.equal(event.fromNote, 'Agent revision');
    assert.equal(event.to, 'v1');
    assert.equal(diagram.head, 'v1');
    assert.equal(diagram.ready, false);

    const events = await (await fetch(`${s.base}/api/diagrams/seed/events`)).json();
    assert.deepEqual(events, { slug: 'seed', events: [event] });
    const rejections = await (await fetch(`${s.base}/api/diagrams/seed/rejections`)).json();
    assert.deepEqual(rejections, {
      slug: 'seed',
      rejections: [
        {
          id: 'e1',
          at: event.at,
          rejectedVersionId: 'v2',
          rejectedNote: 'Agent revision',
          restoredVersionId: 'v1',
          reason: 'The revision dropped the note element.',
        },
      ],
    });

    // v2 is still in the store with its note, read-only.
    const versions = await (await fetch(`${s.base}/api/diagrams/seed/versions`)).json();
    assert.deepEqual(versions.versions.map((v) => [v.id, v.isHead]), [['v2', false], ['v1', true]]);
    const v2Notes = await (await fetch(`${s.base}/api/diagrams/seed/annotations?version=v2`)).json();
    assert.equal(v2Notes.annotations.length, 1);
    res = await send(s.base, 'PATCH', `/api/diagrams/seed/annotations/${v2Notes.annotations[0].id}`, { comment: 'edit' });
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error.code, 'version_not_head');

    // Stale rollback: 409, head and event list untouched.
    res = await send(s.base, 'POST', '/api/diagrams/seed/rollbacks', { versionId: 'v2', toVersionId: 'v1', reason: 'late' });
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error.code, 'version_conflict');
    assert.equal((await (await fetch(`${s.base}/api/diagrams/seed/events`)).json()).events.length, 1);
  } finally {
    await s.close();
  }
});

test('lifecycle over HTTP: delete an old version (head refused), then delete the diagram', async () => {
  const s = await makeServer();
  try {
    await send(s.base, 'POST', '/api/diagrams/seed/versions', { baseId: 'v1', model: MODEL_B, note: 'Agent revision' });
    await send(s.base, 'POST', '/api/diagrams/seed/annotations', { elementId: 'note', comment: 'note on v2' });
    await send(s.base, 'POST', '/api/diagrams/seed/rollbacks', { toVersionId: 'v1', reason: 'rejected' });
    await send(s.base, 'POST', '/api/diagrams/seed/versions', { baseId: 'v1', model: MODEL_B, note: 'Second attempt' });

    let res = await send(s.base, 'DELETE', '/api/diagrams/seed/versions/v3');
    assert.equal(res.status, 422);
    assert.equal((await res.json()).error.code, 'cannot_delete_head');

    res = await send(s.base, 'DELETE', '/api/diagrams/seed/versions/v2');
    assert.equal(res.status, 200);
    const removed = await res.json();
    assert.equal(removed.deleted, 'v2');
    assert.equal(removed.notesRemoved, 1);
    assert.deepEqual(removed.diagram.versions.map((v) => v.id), ['v1', 'v3']);
    assert.equal(fs.existsSync(path.join(s.dataDir, 'seed', 'versions', 'v2.json')), false);

    // The next registered version is v4: v2 is never reused.
    res = await send(s.base, 'POST', '/api/diagrams/seed/versions', { baseId: 'v3', model: MODEL, note: 'Fourth' });
    assert.equal(res.status, 201);
    assert.equal((await res.json()).version.id, 'v4');

    res = await send(s.base, 'DELETE', '/api/diagrams/seed');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { deleted: 'seed' });
    res = await fetch(`${s.base}/api/diagrams/seed`);
    assert.equal(res.status, 404);
    assert.equal((await (await fetch(`${s.base}/api/diagrams`)).json()).diagrams.length, 0);
  } finally {
    await s.close();
  }
});
