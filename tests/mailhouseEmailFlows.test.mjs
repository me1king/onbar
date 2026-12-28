import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');

function compileTypeScript(source) {
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText;
}

const themesSource = readFileSync(new URL('../lib/mailhouseThemes.ts', import.meta.url), 'utf8');
const themesModule = { exports: {} };
new Function('module', 'exports', compileTypeScript(themesSource))(themesModule, themesModule.exports);

const source = readFileSync(new URL('../lib/mailhouseEmailFlows.ts', import.meta.url), 'utf8');
const compiled = compileTypeScript(source);
const compiledModule = { exports: {} };
const mockedRequire = name => {
  if (name === '@/lib/mailhouseThemes') return themesModule.exports;
  return require(name);
};
new Function('require', 'module', 'exports', compiled)(mockedRequire, compiledModule, compiledModule.exports);
const {
  MAILHOUSE_EMAIL_FLOWS,
  createDefaultMailhouseEmailFlowTemplate,
  createDefaultMailhouseEmailFlowTemplates,
  parseMailhouseEmailFlowTemplate,
  parseMailhouseEmailFlowTemplates,
  renderMailhouseEmailFlow
} = compiledModule.exports;

test('Mailhouse flow templates reject unsafe links, invalid colors, and incomplete buttons', () => {
  const template = createDefaultMailhouseEmailFlowTemplate();
  assert.equal(parseMailhouseEmailFlowTemplate(template)?.enabled, false);
  assert.equal(parseMailhouseEmailFlowTemplate({ ...template, imageUrl: 'http://images.example.com/hero.jpg' }), null);
  assert.equal(parseMailhouseEmailFlowTemplate({
    ...template,
    ctaLabel: 'Open',
    ctaUrl: ''
  }), null);
  assert.equal(parseMailhouseEmailFlowTemplate({
    ...template,
    colors: { ...template.colors, accent: 'url(javascript:alert(1))' }
  }), null);
});

test('Flow registry parses partial saved templates while retaining defaults', () => {
  const flowId = MAILHOUSE_EMAIL_FLOWS[0].id;
  const template = { ...createDefaultMailhouseEmailFlowTemplate(), enabled: true, subject: 'Welcome' };
  const templates = parseMailhouseEmailFlowTemplates({ templates: { [flowId]: template } });

  assert.equal(templates[flowId].subject, 'Welcome');
  assert.equal(templates.order_status.enabled, false);
  assert.equal(Object.keys(createDefaultMailhouseEmailFlowTemplates()).length, MAILHOUSE_EMAIL_FLOWS.length);
});

test('Enabled templates retain dynamic message content and escape configured text', () => {
  const template = {
    ...createDefaultMailhouseEmailFlowTemplate(),
    enabled: true,
    subject: 'Hello <customer>',
    headline: '<Welcome>',
    body: 'Before {{content}} after',
    ctaLabel: 'Track order',
    ctaUrl: 'https://example.com/track?id=42&source=email',
    imageUrl: 'https://example.com/hero.jpg'
  };
  const original = {
    subject: 'Original',
    text: 'Order #42',
    html: '<!doctype html><html><body><p>Order <strong>#42</strong></p></body></html>'
  };
  const rendered = renderMailhouseEmailFlow(template, original);

  assert.equal(rendered.subject, 'Hello <customer>');
  assert.match(rendered.html, /&lt;Welcome&gt;/);
  assert.match(rendered.html, /Before <p>Order <strong>#42<\/strong><\/p> after/);
  assert.match(rendered.html, /id=42&amp;source=email/);
  assert.match(rendered.html, /<img src="https:\/\/example\.com\/hero\.jpg"/);
  assert.match(rendered.text, /Before Order #42 after/);
  assert.deepEqual(renderMailhouseEmailFlow({ ...template, enabled: false }, original), original);
});
