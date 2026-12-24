import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/blogContent.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', compiled)(compiledModule, compiledModule.exports);
const { removeBlogImages } = compiledModule.exports;

test('removes direct, picture-wrapped, SVG, and figure-wrapped images', () => {
  const content = '<p>Guide</p><img src="bad.jpg"><picture><source srcset="bad.webp"><img src="bad.jpg"></picture><figure><img src="bad.png"><figcaption>Bad art</figcaption></figure><svg><image href="bad.svg"></image></svg>';
  assert.equal(removeBlogImages(content), '<p>Guide</p>');
});

test('preserves ordinary article text and text-only figures', () => {
  const content = '<p>Serve chilled.</p><figure><figcaption>Pairing notes</figcaption></figure>';
  assert.equal(removeBlogImages(content), content);
});
