export const ORDER_CHAT_PAGE_SIZE = 50;
export const ORDER_CHAT_MAX_MESSAGE_LENGTH = 1000;

export const ORDER_CHAT_QUICK_REPLIES = Object.freeze({
  customer: Object.freeze([
    Object.freeze({ id: 'order-update', text: 'Could you please share an update on this order?' }),
    Object.freeze({ id: 'item-question', text: 'I have a question about an item in this order.' }),
    Object.freeze({ id: 'thank-you', text: 'Thank you for the update.' })
  ]),
  merchant: Object.freeze([
    Object.freeze({ id: 'preparing', text: 'Your order is being prepared.' }),
    Object.freeze({ id: 'checking', text: 'We’re checking this for you and will follow up here.' }),
    Object.freeze({ id: 'rider', text: 'Your order has been handed to the rider.' })
  ])
});

export function normalizeOrderChatMessage({ role, text, templateId }) {
  if (role !== 'customer' && role !== 'merchant') return null;
  const typedText = typeof text === 'string' ? text.trim() : '';
  const selectedTemplate = typeof templateId === 'string' ? templateId : '';
  if (typedText && selectedTemplate) return null;

  const template = ORDER_CHAT_QUICK_REPLIES[role].find(reply => reply.id === selectedTemplate);
  if (selectedTemplate && !template) return null;
  const message = template?.text || typedText;
  return message.length > 0 && message.length <= ORDER_CHAT_MAX_MESSAGE_LENGTH ? message : null;
}

export function isValidOrderChatCursor(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,15}$/.test(value)) return false;
  const cursor = Number(value);
  return Number.isSafeInteger(cursor) && cursor > 0;
}
