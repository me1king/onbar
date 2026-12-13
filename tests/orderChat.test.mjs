import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidOrderChatCursor,
  normalizeOrderChatMessage,
  ORDER_CHAT_QUICK_REPLIES
} from '../lib/orderChat.mjs';

test('quick replies are role-scoped templates that resolve to their exact text', () => {
  for (const role of ['customer', 'merchant']) {
    for (const reply of ORDER_CHAT_QUICK_REPLIES[role]) {
      assert.equal(normalizeOrderChatMessage({ role, templateId: reply.id }), reply.text);
    }
  }
  assert.equal(normalizeOrderChatMessage({ role: 'customer', templateId: 'preparing' }), null);
});

test('chat messages are trimmed, required, and bounded', () => {
  assert.equal(normalizeOrderChatMessage({ role: 'customer', text: '  Hello  ' }), 'Hello');
  assert.equal(normalizeOrderChatMessage({ role: 'customer', text: '  ' }), null);
  assert.equal(normalizeOrderChatMessage({ role: 'merchant', text: 'x'.repeat(1001) }), null);
  assert.equal(normalizeOrderChatMessage({ role: 'customer', text: 'hello', templateId: 'thank-you' }), null);
});

test('message pagination cursors accept only positive safe integer ids', () => {
  assert.equal(isValidOrderChatCursor('1'), true);
  assert.equal(isValidOrderChatCursor(String(Number.MAX_SAFE_INTEGER)), true);
  assert.equal(isValidOrderChatCursor('0'), false);
  assert.equal(isValidOrderChatCursor('1.5'), false);
  assert.equal(isValidOrderChatCursor('9007199254740992'), false);
  assert.equal(isValidOrderChatCursor('1 OR 1=1'), false);
});
