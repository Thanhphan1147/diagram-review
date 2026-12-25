import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';

const MODEL = {
  elements: [
    { id: 'a', kind: 'box', x: 0, y: 0, width: 160, height: 80, text: 'A' },
    { id: 'b', kind: 'box', x: 300, y: 0, width: 160, height: 80, text: 'B' },
  ],
  links: [{ from: 'a', to: 'b' }],
};

function makeServer() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'diagram-review-tags-api-'));
  const dataDir = path.join(root, 'data');
  const samplesDir = path.join(root, 'samples');
  const publicDir = path.join(root, 'dist');
  fs.mkdirSync(samplesDir, { recursive: true });
  fs.mkdirSync(path.join(publicDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><html><body><div id="app"></div></body></html>');
  fs.writeFileSync(path.join(samplesDir, 'seed.json'), JSON.stringify({ slug: 'seed', title: 'Seed diagram', tags: ['flow'], model: MODEL }));
  const { app } = createApp({ samplesDir, dataDir, publicDir });
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      resolve({ base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

const send = (base, method, url, body) =>
  fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const getJson = async (base, url) => {
  const res = await fetch(`${base}${url}`);
  return { status: res.status, body: await res.json() };
};

test('tags over HTTP: create with tags, add/remove/replace, list, filter, tag index', async () => {
  const s = await makeServer();
  try {
    // Seed sample carries its tag.
    let r = await getJson(s.base, '/api/diagrams/seed');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.diagram.tags, ['flow']);

    // Create with tags (normalized + deduped).
    let res = await send(s.base, 'POST', '/api/diagrams', { title: 'Tagged flow', slug: 'tagged', tags: ['Flow', ' Agent ', 'flow'], model: MODEL });
    assert.equal(res.status, 201);
    let body = await res.json();
    assert.deepEqual(body.diagram.tags, ['flow', 'agent']);

    // Bad create payloads.
    res = await send(s.base, 'POST', '/api/diagrams', { title: 'Bad', slug: 'bad-tag', tags: ['no spaces'], model: MODEL });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_tag');
    res = await send(s.base, 'POST', '/api/diagrams', { title: 'Bad', slug: 'bad-tag', tags: 'flow', model: MODEL });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_tags');

    // List rows carry tags.
    r = await getJson(s.base, '/api/diagrams');
    assert.equal(r.status, 200);
    const row = r.body.diagrams.find((d) => d.slug === 'tagged');
    assert.deepEqual(row.tags, ['flow', 'agent']);
    assert.deepEqual(r.body.diagrams.find((d) => d.slug === 'seed').tags, ['flow']);

    // Filter by one tag and by two tags (AND).
    r = await getJson(s.base, '/api/diagrams?tag=flow');
    assert.deepEqual(r.body.diagrams.map((d) => d.slug).sort(), ['seed', 'tagged']);
    r = await getJson(s.base, '/api/diagrams?tag=flow&tag=agent');
    assert.deepEqual(r.body.diagrams.map((d) => d.slug), ['tagged']);
    r = await getJson(s.base, '/api/diagrams?tag=FLOW');
    assert.deepEqual(r.body.diagrams.map((d) => d.slug).sort(), ['seed', 'tagged']);
    r = await getJson(s.base, '/api/diagrams?tag=nothing-here');
    assert.deepEqual(r.body.diagrams, []);
    r = await getJson(s.base, '/api/diagrams?tag=bad%21');
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'invalid_tag');

    // Tag index.
    r = await getJson(s.base, '/api/tags');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.tags, [
      { tag: 'flow', count: 2 },
      { tag: 'agent', count: 1 },
    ]);

    // POST adds one tag (201 first time, 200 when already there).
    res = await send(s.base, 'POST', '/api/diagrams/tagged/tags', { tag: 'Release' });
    assert.equal(res.status, 201);
    body = await res.json();
    assert.deepEqual(body.diagram.tags, ['flow', 'agent', 'release']);
    res = await send(s.base, 'POST', '/api/diagrams/tagged/tags', { tag: 'release' });
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).diagram.tags, ['flow', 'agent', 'release']);
    res = await send(s.base, 'POST', '/api/diagrams/tagged/tags', { tag: 'bad tag' });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_tag');
    res = await send(s.base, 'POST', '/api/diagrams/tagged/tags', { tag: 'ok', extra: 1 });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_request');

    // DELETE removes one tag; a missing tag or diagram is 404.
    res = await send(s.base, 'DELETE', '/api/diagrams/tagged/tags/agent');
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).diagram.tags, ['flow', 'release']);
    res = await send(s.base, 'DELETE', '/api/diagrams/tagged/tags/agent');
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'tag_not_found');
    res = await send(s.base, 'DELETE', '/api/diagrams/tagged/tags/bad%20tag');
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_tag');
    res = await send(s.base, 'DELETE', '/api/diagrams/ghost/tags/flow');
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'diagram_not_found');

    // PUT replaces the whole set.
    res = await send(s.base, 'PUT', '/api/diagrams/tagged/tags', { tags: ['docs', 'Release', 'docs'] });
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).diagram.tags, ['docs', 'release']);
    res = await send(s.base, 'PUT', '/api/diagrams/tagged/tags', { tags: [] });
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).diagram.tags, []);
    res = await send(s.base, 'PUT', '/api/diagrams/tagged/tags', { tags: 'docs' });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_tags');
    res = await send(s.base, 'PUT', '/api/diagrams/tagged/tags', { tags: ['docs'], other: true });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'invalid_request');
    res = await send(s.base, 'PUT', '/api/diagrams/ghost/tags', { tags: ['docs'] });
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'diagram_not_found');

    // Filtering reflects the final state: only seed keeps "flow".
    r = await getJson(s.base, '/api/diagrams?tag=flow');
    assert.deepEqual(r.body.diagrams.map((d) => d.slug), ['seed']);
    r = await getJson(s.base, '/api/tags');
    assert.deepEqual(r.body.tags, [{ tag: 'flow', count: 1 }]);

    // Tag edits do not touch versions or notes.
    r = await getJson(s.base, '/api/diagrams/tagged/content');
    assert.equal(r.status, 200);
    assert.equal(r.body.version.id, 'v1');
    assert.deepEqual(r.body.model.elements.map((e) => e.id), ['a', 'b']);
  } finally {
    await s.close();
  }
});
