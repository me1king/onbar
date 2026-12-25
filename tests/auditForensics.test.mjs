import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/auditForensics.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', compiled)(
  compiledModule,
  compiledModule.exports
);
const {
  classifyAuditRisk,
  matchesAuditRiskFilter,
  matchesAuditSearch,
  serializeAuditLogsCsv
} = compiledModule.exports;

test('audit risk uses recorded failure and review outcomes before other labels', () => {
  assert.equal(classifyAuditRisk({ id: '1', outcome: 'FAILED', event_hash: 'hash' }), 'failed');
  assert.equal(classifyAuditRisk({ id: '2', outcome: 'REVIEW', event_hash: 'hash' }), 'review');
  assert.equal(classifyAuditRisk({ id: '3', action: 'PAYMENT_CALLBACK_FAILED', event_hash: 'hash' }), 'failed');
  assert.equal(classifyAuditRisk({ id: '4', event_hash: 'hash' }), 'review');
});

test('sensitive actions and legacy unhashed events stay distinguishable', () => {
  assert.equal(classifyAuditRisk({ id: '1', action: 'UPDATE_PERMISSION', event_hash: 'hash' }), 'sensitive');
  assert.equal(classifyAuditRisk({ id: '2', outcome: 'SUCCESS' }), 'legacy');
  assert.equal(classifyAuditRisk({ id: '3', outcome: 'SUCCESS', event_hash: 'hash' }), 'routine');
  const unhashedPermissionChange = { id: '4', action: 'UPDATE_PERMISSION' };
  assert.equal(classifyAuditRisk(unhashedPermissionChange), 'sensitive');
  assert.equal(matchesAuditRiskFilter(unhashedPermissionChange, 'legacy'), true);
  assert.equal(matchesAuditRiskFilter(unhashedPermissionChange, 'sensitive'), true);
});

test('forensic search includes recorded metadata and identifiers', () => {
  const record = { id: 'event-1', details: { receipt: 'ABC123' }, request_id: 'request-9' };
  assert.equal(matchesAuditSearch(record, 'abc123'), true);
  assert.equal(matchesAuditSearch(record, 'request-9'), true);
  assert.equal(matchesAuditSearch(record, 'missing'), false);
});

test('CSV quotes cells and neutralizes spreadsheet formulas', () => {
  const csv = serializeAuditLogsCsv([{
    id: 'event-1',
    action: 'ORDER,"UPDATED"',
    details: 'customer said "yes"',
    actor_label: '=HYPERLINK("https://example.com")'
  }]);

  assert.ok(csv.includes('"ORDER,""UPDATED"""'));
  assert.ok(csv.includes('"customer said ""yes"""'));
  assert.match(csv, /"'=HYPERLINK/);
});
