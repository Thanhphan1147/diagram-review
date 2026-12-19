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

function makeServer({ withSample = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'diagram-review-api-'));
  const dataDir = path.join(root, 'data');
  const samplesDir = path.join(root, 'samples');
  const publicDir = path.join(root, 'dist');
  fs.mkdirSync(samplesDir, { recursive: true });
  fs.mkdirSync(path.join(publicDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><html><body><div id="app"></div></body></html>');
  fs.writeFileSync(path.join(publicDir, 'assets', 'app-abc123.js'), 'console.log("app");\n');
  if (withSample) {
    fs.writeFileSync(
      path.join(samplesDir, 'seed.json'),
      JSON.stringify({ slug: 'seed', title: 'Seed diagram', model: MODEL }),
    );
  }
  const { app } = createApp({ samplesDir, dataDir, publicDir });
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      resolve({
        base: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

const post = (base, url, body) =>
  fetch(`${base}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('health and list report seeded diagrams', async () => {
  const s = await makeServer();
  try {
    const health = await (await fetch(`${s.base}/api/health`)).json();
    assert.deepEqual(health, { ok: true, diagrams: 1 });
    const list = await (await fetch(`${s.base}/api/diagrams`)).json();
    assert.equal(list.diagrams.length, 1);
    assert.equal(list.diagrams[0].slug, 'seed');
    assert.equal(list.diagrams[0].elementCount, 2);
  } finally {
    await s.close();
  }
});

test('POST /api/diagrams creates v1 and reads back content and versions', async () => {
  const s = await makeServer();
  try {
    const res = await post(s.base, '/api/diagrams', { title: 'My flow', model: MODEL, note: 'First upload' });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('location'), '/api/diagrams/my-flow');
    const { diagram } = await res.json();
    assert.equal(diagram.slug, 'my-flow');
    assert.equal(diagram.versions[0].note, 'First upload');

    const meta = await (await fetch(`${s.base}/api/diagrams/my-flow`)).json();
    assert.equal(meta.diagram.head, 'v1');
    assert.equal(meta.diagram.versionCount, 1);

    const content = await (await fetch(`${s.base}/api/diagrams/my-flow/content`)).json();
    assert.equal(content.version.id, 'v1');
    assert.equal(content.version.isHead, true);
    assert.equal(content.model.elements.length, 2);

    const versions = await (await fetch(`${s.base}/api/diagrams/my-flow/versions`)).json();
    assert.equal(versions.versions.length, 1);
    assert.equal(versions.versions[0].id, 'v1');

    const list = await (await fetch(`${s.base}/api/diagrams`)).json();
    assert.deepEqual(list.diagrams.map((d) => d.slug), ['my-flow', 'seed']);
  } finally {
    await s.close();
  }
});

test('invalid uploads are rejected with specific codes', async () => {
  const s = await makeServer();
  try {
    let res = await post(s.base, '/api/diagrams', { title: 'Bad', model: { elements: [{ id: 'x', kind: 'box', x: 0, y: 0, width: 10 }] } });
    assert.equal(res.status, 400);
    let body = await res.json();
    assert.equal(body.error.code, 'invalid_model');
    assert.match(body.error.message, /height must be a finite number/);

    res = await post(s.base, '/api/diagrams', { title: 'Dup', slug: 'seed', model: MODEL });
    assert.equal(res.status, 409);
    body = await res.json();
    assert.equal(body.error.code, 'slug_taken');

    res = await fetch(`${s.base}/api/diagrams`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"title": ',
    });
    assert.equal(res.status, 400);
    body = await res.json();
    assert.equal(body.error.code, 'invalid_json');
  } finally {
    await s.close();
  }
});

test('unknown diagrams, versions and API routes are 404s', async () => {
  const s = await makeServer();
  try {
    let res = await fetch(`${s.base}/api/diagrams/nope`);
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'diagram_not_found');

    res = await fetch(`${s.base}/api/diagrams/seed/content?version=v7`);
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'version_not_found');

    res = await fetch(`${s.base}/api/nothing`);
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'not_found');
  } finally {
    await s.close();
  }
});
