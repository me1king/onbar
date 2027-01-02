import type { CustomerNotificationStatus } from '@/lib/customerMessaging';

type CustomerDeliveryAlertStatus = Extract<
  CustomerNotificationStatus,
  'Delivery Delayed' | 'Delivery Issue' | 'Delivery Rescheduled'
>;

export async function sendCustomerDeliveryAlert(
  requestUrl: string,
  orderId: number,
  status: CustomerDeliveryAlertStatus,
  notificationKey?: string
): Promise<string | null> {
  const secret = process.env.INTERNAL_API_SECRET?.trim() || process.env.ADMIN_PASSWORD?.trim();
  if (!secret) return 'Automatic customer delivery messages are not configured on the server.';

  try {
    const response = await fetch(new URL('/api/admin/notify-customer', requestUrl), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ orderId, status, ...(notificationKey ? { notificationKey } : {}) }),
      cache: 'no-store'
    });
    const result = await response.json() as {
      error?: string;
      ok?: boolean;
      popup?: string;
      skipped?: string[];
      results?: Array<{ status: string; error?: string }>;
    };
    if (!response.ok || result.ok === false) {
      return result.error || 'The customer delivery update could not be sent.';
    }
    const sent = result.popup === 'sent'
      || result.popup === 'already_sent'
      || (result.results || []).some(channel => channel.status === 'sent');
    if (!sent) {
      const detail = [
        ...(result.skipped || []),
        ...(result.results || []).map(channel => channel.error).filter((value): value is string => Boolean(value))
      ].find(Boolean);
      return detail
        ? `The customer delivery update was not sent: ${detail}`
        : 'The customer delivery update was not sent because no opted-in channel was available.';
    }
    return null;
  } catch (error) {
    console.error('[CustomerDeliveryAlert] Notification request failed:', error);
    return 'The customer delivery update could not be sent.';
  }
}
