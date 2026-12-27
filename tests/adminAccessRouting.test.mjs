import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/engines/identityEngine.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', compiled)(compiledModule, compiledModule.exports);
const { canAccessRoute, getAdminLandingPath } = compiledModule.exports;

test('users without dashboard revenue access are routed to an allowed area', () => {
  const permissions = { can_manage_orders: true };
  const landingPath = getAdminLandingPath('staff', permissions);

  assert.equal(landingPath, '/lord/orders');
  assert.equal(canAccessRoute('staff', landingPath, permissions), true);
});

test('the main dashboard remains the landing page for revenue-authorized users', () => {
  assert.equal(getAdminLandingPath('staff', { can_view_revenue: true }), '/lord');
});

test('full admins can open admin routes that are not assigned to a narrower permission group', () => {
  const permissions = { is_administrator: true };

  assert.equal(canAccessRoute('admin', '/lord/launch', permissions), true);
  assert.equal(getAdminLandingPath('admin', permissions), '/lord');
});

test('marketing permission grants access to the Reelhouse Studio route shown in navigation', () => {
  assert.equal(
    canAccessRoute('staff', '/lord/merchant-reel-studio/studio', { can_manage_marketing: true }),
    true
  );
});

test('unassigned staff permissions do not grant access to unrelated admin routes', () => {
  assert.equal(
    canAccessRoute('staff', '/lord/merchant-reel-studio/studio', { can_manage_orders: true }),
    false
  );
});

test('users without any admin area are sent to login instead of a self-redirect', () => {
  assert.equal(getAdminLandingPath('unknown-role'), '/lord/login?reason=no-access');
});
