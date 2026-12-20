import test from 'node:test';
import assert from 'node:assert/strict';
import { validateModel, ModelError, LIMITS } from '../server/model.js';

const box = (over = {}) => ({ id: 'a', kind: 'box', x: 0, y: 0, width: 100, height: 60, ...over });
const text = (over = {}) => ({ id: 't', kind: 'text', x: 0, y: 0, width: 200, text: 'hello', ...over });

test('a valid model normalizes: defaults tone, keeps box text optional', () => {
  const model = validateModel({ elements: [box({ text: undefined }), text({ height: 40 })] });
  assert.equal(model.elements.length, 2);
  assert.deepEqual(model.elements[0], { id: 'a', kind: 'box', x: 0, y: 0, width: 100, height: 60, text: '', tone: 'neutral' });
  assert.deepEqual(model.elements[1], { id: 't', kind: 'text', x: 0, y: 0, width: 200, height: 40, text: 'hello', tone: 'neutral' });
});

test('children may name a box parent; nested positions and tones are kept', () => {
  const model = validateModel({
    elements: [box({ id: 'p', text: 'Parent' }), box({ id: 'c', parentId: 'p', x: 12, y: 34, tone: 'accent' })],
  });
  assert.equal(model.elements[1].parentId, 'p');
  assert.equal(model.elements[1].tone, 'accent');
});

test('rejects duplicate ids, bad ids and unknown fields', () => {
  assert.throws(() => validateModel({ elements: [box(), box()] }), /already used/);
  assert.throws(() => validateModel({ elements: [box({ id: 'bad id' })] }), /\.id must be/);
  assert.throws(() => validateModel({ elements: [box({ colour: 'red' })] }), /unknown field "colour"/);
  assert.throws(() => validateModel({ elements: [], extra: 1 }), /unknown field "extra"/);
});

test('rejects missing or out-of-range geometry and bad kinds', () => {
  assert.throws(() => validateModel({ elements: [box({ width: 0 })] }), /width must be greater than 0/);
  assert.throws(() => validateModel({ elements: [box({ height: undefined })] }), /height must be a finite number/);
  assert.throws(() => validateModel({ elements: [box({ kind: 'circle' })] }), /kind must be/);
  assert.throws(() => validateModel({ elements: [box({ x: LIMITS.maxCoord + 1 })] }), /x must be at most/);
  assert.throws(() => validateModel({ elements: [text({ text: '   ' })] }), /text is required for a text element/);
  assert.throws(() => validateModel({ elements: [box({ tone: 'loud' })] }), /tone must be one of/);
});

test('rejects dangling parents, text parents, self-parents and cycles', () => {
  assert.throws(() => validateModel({ elements: [box({ parentId: 'nope' })] }), /does not match any element/);
  assert.throws(
    () => validateModel({ elements: [text({ id: 'p' }), box({ id: 'c', parentId: 'p' })] }),
    /is a text element; only a box can be a parent/,
  );
  assert.throws(() => validateModel({ elements: [box({ id: 'a', parentId: 'a' })] }), /cannot be its own parent/);
  assert.throws(
    () =>
      validateModel({
        elements: [box({ id: 'a', parentId: 'b' }), box({ id: 'b', parentId: 'a' })],
      }),
    /parent cycle/,
  );
});

test('rejects models over the caps', () => {
  const many = Array.from({ length: LIMITS.maxElements + 1 }, (_, i) => box({ id: `e${i}` }));
  assert.throws(() => validateModel({ elements: many }), /the limit is 500/);
  assert.throws(() => validateModel({ elements: [box({ text: 'x'.repeat(LIMITS.maxText + 1) })] }), /longer than 2000/);
  assert.throws(() => validateModel({ elements: [] }), /at least one element/);
});

test('non-object models are rejected with ModelError', () => {
  for (const bad of [null, undefined, [], 'x', { elements: 'no' }]) {
    assert.throws(() => validateModel(bad), ModelError);
  }
});

test('links are optional, normalized, and absent links become an empty array', () => {
  assert.deepEqual(validateModel({ elements: [box()] }).links, []);
  const model = validateModel({
    elements: [box({ id: 'a' }), box({ id: 'b' })],
    links: [{ from: 'a', to: 'b' }, { from: 'a', to: 'b', label: ' x ' }].slice(0, 1).concat([{ from: 'b', to: 'a', label: '  back  ' }]),
  });
  assert.deepEqual(model.links, [{ from: 'a', to: 'b' }, { from: 'b', to: 'a', label: 'back' }]);
  const blank = validateModel({ elements: [box({ id: 'a' }), box({ id: 'b' })], links: [{ from: 'a', to: 'b', label: '   ' }] });
  assert.deepEqual(blank.links, [{ from: 'a', to: 'b' }], 'a blank label is dropped');
  assert.deepEqual(validateModel({ elements: [box(), box({ id: 'b' })], links: [] }).links, []);
});

test('links reject bad shapes, dangling ends, self links, duplicates and non-top-level-box ends', () => {
  const two = () => [box({ id: 'a' }), box({ id: 'b' })];
  assert.throws(() => validateModel({ elements: two(), links: 'nope' }), /links must be an array/);
  assert.throws(() => validateModel({ elements: two(), links: ['nope'] }), /links\[0\] must be an object/);
  assert.throws(() => validateModel({ elements: two(), links: [{ from: 'a', to: 'b', colour: 'red' }] }), /links\[0\] has unknown field "colour"/);
  assert.throws(() => validateModel({ elements: two(), links: [{ from: '', to: 'b' }] }), /links\[0\]\.from must be an element id/);
  assert.throws(() => validateModel({ elements: two(), links: [{ from: 'a', to: 'ghost' }] }), /links\[0\]\.to "ghost" does not match any element/);
  assert.throws(() => validateModel({ elements: two(), links: [{ from: 'a', to: 'a' }] }), /cannot link "a" to itself/);
  assert.throws(
    () => validateModel({ elements: two(), links: [{ from: 'a', to: 'b' }, { from: 'a', to: 'b' }] }),
    /links\[1\] repeats the link "a" -> "b" \(already links\[0\]\)/,
  );
  assert.throws(() => validateModel({ elements: two(), links: [{ from: 'a', to: 'b', label: 5 }] }), /links\[0\]\.label must be a string/);
  assert.throws(
    () => validateModel({ elements: two(), links: [{ from: 'a', to: 'b', label: 'x'.repeat(LIMITS.maxLinkLabel + 1) }] }),
    /label is longer than 80 characters/,
  );
  assert.throws(
    () => validateModel({ elements: [box({ id: 'a' }), text({ id: 't' }), box({ id: 'b' })], links: [{ from: 'a', to: 't' }] }),
    /links\[0\]\.to "t" must be a top-level box/,
  );
  assert.throws(
    () => validateModel({ elements: [box({ id: 'p' }), box({ id: 'c', parentId: 'p' }), box({ id: 'b' })], links: [{ from: 'c', to: 'b' }] }),
    /links\[0\]\.from "c" must be a top-level box/,
  );
  const many = Array.from({ length: LIMITS.maxLinks + 1 }, () => ({ from: 'a', to: 'b' }));
  assert.throws(() => validateModel({ elements: two(), links: many }), /the limit is 200/);
});
