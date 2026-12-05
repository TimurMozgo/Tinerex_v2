import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('published 3D scene can load every prize image from its relative path', async () => {
  const bundle = await readFile(path.join(root, 'docs/cases/three/app.bundle.js'), 'utf8');
  assert.match(bundle, /image:`\.\.\/prizes\/\$\{o\}\.webp`/);
  assert.doesNotMatch(bundle, /image:`\/cases\/prizes\//);

  const source = (await readdir(path.join(root, 'public/cases/prizes'))).filter(name => name.endsWith('.webp')).sort();
  const published = (await readdir(path.join(root, 'docs/cases/prizes'))).filter(name => name.endsWith('.webp')).sort();
  assert.deepEqual(published, source);
  assert.ok(published.length >= 20);
  for (const name of published) assert.ok((await stat(path.join(root, 'docs/cases/prizes', name))).size > 0, name);
});

test('published box cards stay below the mobile image budget', async () => {
  const cards = await readdir(path.join(root, 'docs/cases/cards'));
  assert.deepEqual(cards.sort(), ['legend-front.jpg', 'pulse-front.jpg', 'spark-front.jpg', 'spark-white-front.jpg']);
  for (const name of cards) assert.ok((await stat(path.join(root, 'docs/cases/cards', name))).size < 100_000, name);
});
