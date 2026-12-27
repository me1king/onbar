import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../lib/riderSession.server.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const compiledModule = { exports: {} };
new Function('module', 'exports', 'require', compiled)(compiledModule, compiledModule.exports, require);
const { createRiderSession, verifyRiderSession } = compiledModule.exports;

test('signed rider sessions can be verified and cannot be tampered with', () => {
    const priorSecret = process.env.RIDER_SESSION_SECRET;
    process.env.RIDER_SESSION_SECRET = 'test-rider-session-secret';
    try {
        const token = createRiderSession('+254700000001');
        assert.equal(verifyRiderSession(token)?.phone, '+254700000001');
        assert.equal(verifyRiderSession(`${token}x`), null);
        assert.equal(verifyRiderSession(''), null);
    } finally {
        if (priorSecret === undefined) delete process.env.RIDER_SESSION_SECRET;
        else process.env.RIDER_SESSION_SECRET = priorSecret;
    }
});

test('rider sessions fail closed when signing configuration is missing', () => {
    const priorSecret = process.env.RIDER_SESSION_SECRET;
    const priorServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.RIDER_SESSION_SECRET;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    try {
        assert.throws(() => createRiderSession('+254700000001'), /not configured/);
        assert.equal(verifyRiderSession('anything'), null);
    } finally {
        if (priorSecret !== undefined) process.env.RIDER_SESSION_SECRET = priorSecret;
        if (priorServiceKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = priorServiceKey;
    }
});
