export type OrderChatRole = 'customer' | 'merchant';

export const ORDER_CHAT_PAGE_SIZE: number;
export const ORDER_CHAT_MAX_MESSAGE_LENGTH: number;
export const ORDER_CHAT_QUICK_REPLIES: Readonly<{
  customer: readonly Readonly<{ id: string; text: string }>[];
  merchant: readonly Readonly<{ id: string; text: string }>[];
}>;

export function normalizeOrderChatMessage(input: {
  role: OrderChatRole;
  text?: unknown;
  templateId?: unknown;
}): string | null;

export function isValidOrderChatCursor(value: unknown): value is string;
