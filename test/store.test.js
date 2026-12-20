import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore, HttpError, slugify } from '../server/store.js';

const SAMPLE_MODEL = {
  elements: [
    { id: 'p', kind: 'box', x: 0, y: 0, width: 300, height: 160, text: 'Parent' },
    { id: 'c', kind: 'text', parentId: 'p', x: 10, y: 40, width: 240, text: 'Child text' },
  ],
};

function makeDirs({ withSample = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'diagram-review-store-'));
  const dataDir = path.join(root, 'data');
  const samplesDir = path.join(root, 'samples');
  fs.mkdirSync(samplesDir, { recursive: true });
  if (withSample) {
    fs.writeFileSync(
      path.join(samplesDir, 'demo.json'),
      JSON.stringify({ slug: 'demo', title: 'Demo diagram', model: SAMPLE_MODEL }),
    );
  }
  return { root, dataDir, samplesDir };
}

test('init seeds samples into the store once and does not overwrite changes', () => {
  const { dataDir, samplesDir } = makeDirs();
  const store = createStore({ samplesDir, dataDir });
  const warnings = store.init();
  assert.deepEqual(warnings, []);
  const list = store.listDiagrams();
  assert.equal(list.length, 1);
  assert.equal(list[0].slug, 'demo');
  assert.equal(list[0].head, 'v1');
  assert.equal(list[0].elementCount, 2);
  assert.equal(list[0].annotationCount, 0);

  const content = store.getContent('demo');
  assert.equal(content.version.id, 'v1');
  assert.equal(content.version.isHead, true);
  assert.deepEqual(content.model, {
    elements: [
      { id: 'p', kind: 'box', x: 0, y: 0, width: 300, height: 160, text: 'Parent', tone: 'neutral' },
      { id: 'c', kind: 'text', parentId: 'p', x: 10, y: 40, width: 240, text: 'Child text', tone: 'neutral' },
    ],
    links: [],
  });

  // A fresh store over the same data dir sees the same single diagram (no duplicate seed).
  const again = createStore({ samplesDir, dataDir });
  again.init();
  assert.equal(again.listDiagrams().length, 1);
});

test('init warns about an invalid sample and keeps going', () => {
  const { dataDir, samplesDir } = makeDirs({ withSample: false });
  fs.writeFileSync(path.join(samplesDir, 'broken.json'), '{ not json');
  fs.writeFileSync(path.join(samplesDir, 'bad-model.json'), JSON.stringify({ slug: 'bad', title: 'Bad', model: { elements: [] } }));
  fs.writeFileSync(path.join(samplesDir, 'good.json'), JSON.stringify({ slug: 'good', title: 'Good', model: SAMPLE_MODEL }));
  const store = createStore({ samplesDir, dataDir });
  const warnings = store.init();
  assert.equal(warnings.length, 2);
  assert.ok(warnings.some((w) => /broken\.json/.test(w)));
  assert.ok(warnings.some((w) => /bad-model\.json/.test(w)));
  assert.deepEqual(store.listDiagrams().map((d) => d.slug), ['good']);
});

test('createDiagram validates, generates a unique slug, and stores v1', () => {
  const { dataDir, samplesDir } = makeDirs();
  const store = createStore({ samplesDir, dataDir });
  store.init();

  const { diagram } = store.createDiagram({ title: 'Release flow!', model: SAMPLE_MODEL });
  assert.equal(diagram.slug, 'release-flow');
  assert.equal(diagram.head, 'v1');
  assert.equal(diagram.versionCount, 1);
  assert.equal(diagram.versions[0].note, 'Initial version');

  const second = store.createDiagram({ title: 'Release flow!', model: SAMPLE_MODEL });
  assert.equal(second.diagram.slug, 'release-flow-2');

  assert.throws(() => store.createDiagram({ title: 'Taken', slug: 'release-flow', model: SAMPLE_MODEL }), (err) => {
    assert.ok(err instanceof HttpError);
    assert.equal(err.status, 409);
    assert.equal(err.code, 'slug_taken');
    return true;
  });
  assert.throws(() => store.createDiagram({ title: 'Bad', model: { elements: [] } }), (err) => {
    assert.equal(err.status, 400);
    assert.equal(err.code, 'invalid_model');
    return true;
  });
  assert.throws(() => store.createDiagram({ title: '  ', model: SAMPLE_MODEL }), /title must be/);
  assert.throws(() => store.createDiagram({ title: 'X', slug: 'Not A Slug', model: SAMPLE_MODEL }), /slug must be/);
});

test('versions resolve head, explicit ids, and 404 on unknown ones', () => {
  const { dataDir, samplesDir } = makeDirs();
  const store = createStore({ samplesDir, dataDir });
  store.init();
  assert.equal(store.getContent('demo', 'head').version.id, 'v1');
  assert.equal(store.getContent('demo', 'v1').version.id, 'v1');
  assert.throws(() => store.getContent('demo', 'v9'), (err) => err.status === 404 && err.code === 'version_not_found');
  assert.throws(() => store.getContent('missing'), (err) => err.status === 404 && err.code === 'diagram_not_found');
  assert.equal(store.getVersions('demo').versions[0].id, 'v1');
  assert.throws(() => store.getDiagram('missing'), (err) => err.status === 404);
});

test('list sorts newest-updated first and timestamps are strictly increasing', () => {
  const { dataDir, samplesDir } = makeDirs({ withSample: false });
  const store = createStore({ samplesDir, dataDir });
  store.init();
  const a = store.createDiagram({ title: 'Alpha', model: SAMPLE_MODEL }).diagram;
  const b = store.createDiagram({ title: 'Beta', model: SAMPLE_MODEL }).diagram;
  assert.ok(b.createdAt > a.createdAt, 'second create is stamped later');
  const list = store.listDiagrams();
  assert.deepEqual(list.map((d) => d.slug), ['beta', 'alpha']);
});

test('slugify handles accents, punctuation and empty input', () => {
  assert.equal(slugify('Été 2026 — plan!'), 'ete-2026-plan');
  assert.equal(slugify(''), 'diagram');
  assert.equal(slugify('a'.repeat(80)), 'a'.repeat(48));
});
