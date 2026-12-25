import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore, HttpError } from '../server/store.js';

const MODEL = {
  elements: [
    { id: 'a', kind: 'box', x: 0, y: 0, width: 200, height: 90, text: 'A' },
    { id: 'b', kind: 'box', x: 300, y: 0, width: 200, height: 90, text: 'B' },
  ],
  links: [{ from: 'a', to: 'b' }],
};

function makeStore() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'diagram-review-tags-'));
  const dataDir = path.join(root, 'data');
  const samplesDir = path.join(root, 'samples');
  fs.mkdirSync(samplesDir, { recursive: true });
  fs.writeFileSync(path.join(samplesDir, 'flow.json'), JSON.stringify({ slug: 'flow', title: 'Flow', tags: ['Flow', 'agent'], model: MODEL }));
  fs.writeFileSync(path.join(samplesDir, 'notes.json'), JSON.stringify({ slug: 'notes', title: 'Notes', tags: ['flow'], model: MODEL }));
  fs.writeFileSync(path.join(samplesDir, 'plain.json'), JSON.stringify({ slug: 'plain', title: 'Plain', model: MODEL }));
  const store = createStore({ samplesDir, dataDir });
  const warnings = store.init();
  return { store, dataDir, samplesDir, warnings };
}

function assertHttp(fn, status, code) {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof HttpError, `expected HttpError, got ${err}`);
    assert.equal(err.status, status);
    assert.equal(err.code, code);
    return err;
  }
  assert.fail(`expected ${status} ${code}`);
}

test('sample tags are seeded lowercase and deduped; diagrams without tags start empty', () => {
  const { store, warnings } = makeStore();
  assert.deepEqual(warnings, []);
  assert.deepEqual(store.getDiagram('flow').diagram.tags, ['flow', 'agent']);
  assert.deepEqual(store.getDiagram('notes').diagram.tags, ['flow']);
  assert.deepEqual(store.getDiagram('plain').diagram.tags, []);
  const row = store.listDiagrams().find((d) => d.slug === 'flow');
  assert.deepEqual(row.tags, ['flow', 'agent']);
});

test('a sample with invalid tags warns and is still created without them', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'diagram-review-tags-bad-'));
  const samplesDir = path.join(root, 'samples');
  fs.mkdirSync(samplesDir, { recursive: true });
  fs.writeFileSync(path.join(samplesDir, 'bad.json'), JSON.stringify({ slug: 'bad', title: 'Bad', tags: ['ok', 'not ok!'], model: MODEL }));
  const store = createStore({ samplesDir, dataDir: path.join(root, 'data') });
  const warnings = store.init();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /invalid tags/);
  assert.deepEqual(store.getDiagram('bad').diagram.tags, []);
});

test('createDiagram accepts tags, normalizes case and whitespace, and dedupes', () => {
  const { store } = makeStore();
  const { diagram } = store.createDiagram({ title: 'Tagged', tags: ['  Review ', 'review', 'v2.1_beta'], model: MODEL });
  assert.deepEqual(diagram.tags, ['review', 'v2.1_beta']);
  assert.deepEqual(store.getDiagram(diagram.slug).diagram.tags, ['review', 'v2.1_beta']);
});

test('createDiagram rejects bad tags, a non-array, and too many tags', () => {
  const { store } = makeStore();
  assertHttp(() => store.createDiagram({ title: 'X', model: MODEL, tags: 'flow' }), 400, 'invalid_tags');
  assertHttp(() => store.createDiagram({ title: 'X', model: MODEL, tags: [42] }), 400, 'invalid_tag');
  assertHttp(() => store.createDiagram({ title: 'X', model: MODEL, tags: [''] }), 400, 'invalid_tag');
  assertHttp(() => store.createDiagram({ title: 'X', model: MODEL, tags: ['two words'] }), 400, 'invalid_tag');
  assertHttp(() => store.createDiagram({ title: 'X', model: MODEL, tags: ['-leading'] }), 400, 'invalid_tag');
  assertHttp(() => store.createDiagram({ title: 'X', model: MODEL, tags: ['x'.repeat(33)] }), 400, 'invalid_tag');
  const tooMany = Array.from({ length: 13 }, (_, i) => `t${i}`);
  assertHttp(() => store.createDiagram({ title: 'X', model: MODEL, tags: tooMany }), 400, 'too_many_tags');
});

test('setTags replaces the whole set; addTag is idempotent; removeTag removes one', () => {
  const { store } = makeStore();
  let res = store.setTags('plain', { tags: ['zeta', 'Alpha'] });
  assert.deepEqual(res.diagram.tags, ['zeta', 'alpha']);

  res = store.addTag('plain', { tag: 'FLOW' });
  assert.equal(res.added, true);
  assert.deepEqual(res.diagram.tags, ['zeta', 'alpha', 'flow']);

  res = store.addTag('plain', { tag: 'flow' });
  assert.equal(res.added, false);
  assert.deepEqual(res.diagram.tags, ['zeta', 'alpha', 'flow']);

  res = store.removeTag('plain', 'alpha');
  assert.deepEqual(res.diagram.tags, ['zeta', 'flow']);

  store.setTags('plain', { tags: [] });
  assert.deepEqual(store.getDiagram('plain').diagram.tags, []);
});

test('tag endpoints refuse unknown fields, bad input, missing diagrams and missing tags', () => {
  const { store } = makeStore();
  assertHttp(() => store.setTags('ghost', { tags: ['a'] }), 404, 'diagram_not_found');
  assertHttp(() => store.setTags('plain', { tags: ['a'], extra: 1 }), 400, 'invalid_request');
  assertHttp(() => store.setTags('plain', {}), 400, 'invalid_tags');
  assertHttp(() => store.setTags('plain', { tags: ['bad!'] }), 400, 'invalid_tag');
  assertHttp(() => store.setTags('plain', { tags: Array.from({ length: 13 }, (_, i) => `t${i}`) }), 400, 'too_many_tags');
  assertHttp(() => store.addTag('plain', { tag: 'ok', nope: true }), 400, 'invalid_request');
  assertHttp(() => store.addTag('plain', {}), 400, 'invalid_tag');
  assertHttp(() => store.removeTag('plain', 'missing'), 404, 'tag_not_found');
  assertHttp(() => store.removeTag('plain', 'bad!'), 400, 'invalid_tag');
  assertHttp(() => store.removeTag('plain', 'ghost2'), 404, 'tag_not_found');

  // addTag stops at the 12-tag limit, while re-adding an existing tag still succeeds.
  store.setTags('plain', { tags: Array.from({ length: 12 }, (_, i) => `t${i}`) });
  assertHttp(() => store.addTag('plain', { tag: 'thirteen' }), 400, 'too_many_tags');
  assert.equal(store.addTag('plain', { tag: 't0' }).added, false);
});

test('listDiagrams filters by one tag or by several tags (all must match)', () => {
  const { store } = makeStore();
  const slugs = (opts) => store.listDiagrams(opts).map((d) => d.slug).sort();
  assert.deepEqual(slugs(), ['flow', 'notes', 'plain']);
  assert.deepEqual(slugs({ tags: 'flow' }), ['flow', 'notes']);
  assert.deepEqual(slugs({ tags: ['flow'] }), ['flow', 'notes']);
  assert.deepEqual(slugs({ tags: ['flow', 'agent'] }), ['flow']);
  assert.deepEqual(slugs({ tags: ['flow', 'missing'] }), []);
  assert.deepEqual(slugs({ tags: 'unknown-tag' }), []);
  assertHttp(() => store.listDiagrams({ tags: 'bad!' }), 400, 'invalid_tag');
  assertHttp(() => store.listDiagrams({ tags: ['ok', 7] }), 400, 'invalid_tag');
});

test('listTags reports every tag with counts, most used first then alphabetical', () => {
  const { store } = makeStore();
  store.setTags('plain', { tags: ['flow', 'zeta', 'alpha'] });
  assert.deepEqual(store.listTags(), [
    { tag: 'flow', count: 3 },
    { tag: 'agent', count: 1 },
    { tag: 'alpha', count: 1 },
    { tag: 'zeta', count: 1 },
  ]);
  store.removeTag('plain', 'zeta');
  assert.equal(store.listTags().some((t) => t.tag === 'zeta'), false);
});

test('tags persist across a store reload and legacy metas without tags read as []', () => {
  const { store, dataDir, samplesDir } = makeStore();
  store.setTags('notes', { tags: ['Persisted', 'flow'] });

  // A meta written before tags existed has no tags key at all.
  const legacy = JSON.parse(fs.readFileSync(path.join(dataDir, 'plain', 'meta.json'), 'utf8'));
  delete legacy.tags;
  fs.writeFileSync(path.join(dataDir, 'plain', 'meta.json'), JSON.stringify(legacy));

  const reloaded = createStore({ samplesDir, dataDir });
  assert.deepEqual(reloaded.init(), []);
  assert.deepEqual(reloaded.getDiagram('notes').diagram.tags, ['persisted', 'flow']);
  assert.deepEqual(reloaded.getDiagram('plain').diagram.tags, []);
  assert.deepEqual(reloaded.listDiagrams({ tags: 'persisted' }).map((d) => d.slug), ['notes']);
});

test('tags are diagram metadata: a new agent version keeps them, deleting the diagram clears them', () => {
  const { store } = makeStore();
  store.setTags('flow', { tags: ['flow', 'release'] });
  const changed = { ...MODEL, elements: MODEL.elements.map((e) => (e.id === 'b' ? { ...e, text: 'B2' } : e)) };
  const v2 = store.registerAgentVersion('flow', { baseId: 'v1', model: changed, note: 'Second' });
  assert.equal(v2.version.id, 'v2');
  assert.deepEqual(store.getDiagram('flow').diagram.tags, ['flow', 'release']);
  assert.deepEqual(store.listTags().find((t) => t.tag === 'release'), { tag: 'release', count: 1 });

  store.deleteDiagram('flow');
  assert.equal(store.listTags().some((t) => t.tag === 'release'), false);
  assert.deepEqual(store.listDiagrams({ tags: 'release' }), []);
});
