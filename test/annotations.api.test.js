import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';

const MODEL = {
  elements: [
    { id: 'start', kind: 'box', x: 0, y: 0, width: 160, height: 80, text: 'Start' },
    { id: 'end', kind: 'box', x: 300, y: 0, width: 160, height: 80, text: 'End' },
    { id: 'note', kind: 'text', x: 0, y: 100, width: 260, text: 'A note under the box' },
  ],
  links: [{ from: 'start', to: 'end', label: 'hands off' }],
};

function makeServer() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'diagram-review-ann-api-'));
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

test('annotation lifecycle over HTTP: create, list, patch, delete', async () => {
  const s = await makeServer();
  try {
    let res = await fetch(`${s.base}/api/diagrams/seed/annotations`);
    assert.equal(res.status, 200);
    let body = await res.json();
    assert.deepEqual(body, { slug: 'seed', version: 'v1', isHead: true, annotations: [] });

    res = await send(s.base, 'POST', '/api/diagrams/seed/annotations', { elementId: 'note', comment: 'Shorten this' });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('location'), '/api/diagrams/seed/annotations/a1');
    body = await res.json();
    const created = body.annotation;
    assert.equal(created.id, 'a1');
    assert.equal(created.elementId, 'note');
    assert.equal(created.comment, 'Shorten this');

    res = await send(s.base, 'POST', '/api/diagrams/seed/annotations', { elementId: 'start', comment: 'Rename to Draft' });
    assert.equal(res.status, 201);
    const second = (await res.json()).annotation;
    assert.equal(second.id, 'a2');

    body = await (await fetch(`${s.base}/api/diagrams/seed/annotations?version=v1`)).json();
    assert.deepEqual(body.annotations.map((a) => a.id), ['a1', 'a2']);

    res = await send(s.base, 'PATCH', '/api/diagrams/seed/annotations/a1', { comment: 'Even shorter' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).annotation.comment, 'Even shorter');

    res = await send(s.base, 'DELETE', '/api/diagrams/seed/annotations/a2');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { deleted: 'a2', versionId: 'v1', elementId: 'start' });

    body = await (await fetch(`${s.base}/api/diagrams/seed/annotations`)).json();
    assert.deepEqual(body.annotations.map((a) => [a.id, a.comment]), [['a1', 'Even shorter']]);
  } finally {
    await s.close();
  }
});

test('link notes over HTTP: linkId accepted, listed with the element notes, validated, patched, deleted', async () => {
  const s = await makeServer();
  try {
    let res = await send(s.base, 'POST', '/api/diagrams/seed/annotations', { linkId: 'start->end', comment: 'Explain this hand-off' });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('location'), '/api/diagrams/seed/annotations/a1');
    const linkNote = (await res.json()).annotation;
    assert.equal(linkNote.id, 'a1');
    assert.equal(linkNote.linkId, 'start->end');
    assert.equal(linkNote.elementId, undefined);
    assert.equal(linkNote.versionId, 'v1');

    res = await send(s.base, 'POST', '/api/diagrams/seed/annotations', { linkId: 'start->ghost', comment: 'x' });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_link');
    res = await send(s.base, 'POST', '/api/diagrams/seed/annotations', { linkId: 'start->end', elementId: 'start', comment: 'x' });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_request');
    res = await send(s.base, 'POST', '/api/diagrams/seed/annotations', { comment: 'x' });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_element');

    res = await send(s.base, 'POST', '/api/diagrams/seed/annotations', { elementId: 'start', comment: 'element note' });
    assert.equal(res.status, 201);
    const list = await (await fetch(`${s.base}/api/diagrams/seed/annotations`)).json();
    assert.deepEqual(
      list.annotations.map((a) => [a.id, a.elementId ?? null, a.linkId ?? null]),
      [['a1', null, 'start->end'], ['a2', 'start', null]],
    );
    const meta = await (await fetch(`${s.base}/api/diagrams/seed`)).json();
    assert.equal(meta.diagram.annotationCount, 2);
    assert.equal((await (await fetch(`${s.base}/api/diagrams/seed/ready`)).json()).annotationCount, 2);

    res = await send(s.base, 'PATCH', '/api/diagrams/seed/annotations/a1', { comment: 'A clearer link note' });
    assert.equal(res.status, 200);
    const patched = (await res.json()).annotation;
    assert.equal(patched.linkId, 'start->end');
    assert.equal(patched.comment, 'A clearer link note');

    res = await send(s.base, 'DELETE', '/api/diagrams/seed/annotations/a1');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { deleted: 'a1', versionId: 'v1', linkId: 'start->end' });
  } finally {
    await s.close();
  }
});

test('annotation counts flow into the diagram list, meta and version views', async () => {
  const s = await makeServer();
  try {
    await send(s.base, 'POST', '/api/diagrams/seed/annotations', { elementId: 'start', comment: 'One' });
    await send(s.base, 'POST', '/api/diagrams/seed/annotations', { elementId: 'note', comment: 'Two' });
    const list = await (await fetch(`${s.base}/api/diagrams`)).json();
    assert.equal(list.diagrams[0].annotationCount, 2);
    const meta = await (await fetch(`${s.base}/api/diagrams/seed`)).json();
    assert.equal(meta.diagram.annotationCount, 2);
    assert.equal(meta.diagram.versions[0].annotationCount, 2);
    const content = await (await fetch(`${s.base}/api/diagrams/seed/content`)).json();
    assert.equal(content.version.annotationCount, 2);
  } finally {
    await s.close();
  }
});

test('annotation errors: validation, 404s and JSON body errors', async () => {
  const s = await makeServer();
  try {
    let res = await send(s.base, 'POST', '/api/diagrams/seed/annotations', { elementId: 'ghost', comment: 'x' });
    assert.equal(res.status, 400);
    let body = await res.json();
    assert.equal(body.error.code, 'invalid_element');

    res = await send(s.base, 'POST', '/api/diagrams/seed/annotations', { elementId: 'start', comment: '' });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_comment');

    res = await send(s.base, 'POST', '/api/diagrams/missing/annotations', { elementId: 'start', comment: 'x' });
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'diagram_not_found');

    res = await send(s.base, 'PATCH', '/api/diagrams/seed/annotations/a9', { comment: 'x' });
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'annotation_not_found');

    res = await send(s.base, 'DELETE', '/api/diagrams/seed/annotations/a9');
    assert.equal(res.status, 404);

    res = await fetch(`${s.base}/api/diagrams/seed/annotations`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{oops' });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_json');
  } finally {
    await s.close();
  }
});
