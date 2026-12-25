export type AuditRisk = 'failed' | 'review' | 'sensitive' | 'legacy' | 'routine';
export type AuditRiskFilter = 'all' | AuditRisk;

export interface AuditForensicsRecord {
  id: string;
  staff_email?: string | null;
  actor_id?: string | null;
  actor_type?: string | null;
  actor_label?: string | null;
  actor_role?: string | null;
  action?: string | null;
  outcome?: string | null;
  details?: unknown;
  resource_type?: string | null;
  resource_id?: string | null;
  old_value?: unknown;
  new_value?: unknown;
  previous_hash?: string | null;
  event_hash?: string | null;
  chain_position?: number | null;
  correlation_id?: string | null;
  request_id?: string | null;
  ip_address?: string | null;
  device_info?: string | null;
  created_at?: string | null;
}

const failedOutcomes = new Set(['FAILED', 'FAILURE', 'ERROR', 'DENIED', 'BLOCKED', 'REJECTED']);
const reviewOutcomes = new Set(['REVIEW', 'WARNING', 'UNKNOWN', 'PENDING', 'UNCONFIRMED', 'IN_PROGRESS', 'TIMED_OUT', 'NOT_RECORDED']);

export function classifyAuditRisk(record: AuditForensicsRecord): AuditRisk {
  const outcome = (record.outcome || '').trim().toUpperCase();
  const action = (record.action || '').trim().toUpperCase();
  if (failedOutcomes.has(outcome) || /(?:^|_)(?:FAIL|FAILED|FAILURE|REJECTED|DENIED|ERROR)(?:_|$)/.test(action)) {
    return 'failed';
  }
  if (/(DELETE|REMOVE|PERMISSION|ROLE|MANUAL.*PAY|MARK.*PAID|REFUND|PAYOUT)/.test(action)) {
    return 'sensitive';
  }
  if (!record.event_hash) return 'legacy';
  if (!outcome || reviewOutcomes.has(outcome)) return 'review';
  return 'routine';
}

export function matchesAuditRiskFilter(record: AuditForensicsRecord, filter: AuditRiskFilter) {
  if (filter === 'all') return true;
  if (filter === 'legacy') return !record.event_hash;
  return classifyAuditRisk(record) === filter;
}

export function matchesAuditSearch(record: AuditForensicsRecord, query: string) {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) return true;
  return JSON.stringify(record).toLocaleLowerCase().includes(normalizedQuery);
}

const csvColumns: Array<[string, (record: AuditForensicsRecord) => unknown]> = [
  ['event_id', record => record.id],
  ['timestamp', record => record.created_at],
  ['actor', record => record.actor_label || record.staff_email || record.actor_type],
  ['actor_id', record => record.actor_id],
  ['role', record => record.actor_role],
  ['action', record => record.action],
  ['outcome', record => record.outcome],
  ['resource_type', record => record.resource_type],
  ['resource_id', record => record.resource_id],
  ['details', record => record.details],
  ['old_value', record => record.old_value],
  ['new_value', record => record.new_value],
  ['ip_address', record => record.ip_address],
  ['device_info', record => record.device_info],
  ['correlation_id', record => record.correlation_id],
  ['request_id', record => record.request_id],
  ['chain_position', record => record.chain_position],
  ['previous_hash', record => record.previous_hash],
  ['event_hash', record => record.event_hash]
];

function csvCell(value: unknown) {
  const text = value == null
    ? ''
    : typeof value === 'string'
      ? value
      : JSON.stringify(value);
  const safeText = /^[\u0000-\u0020\uFEFF]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replace(/"/g, '""')}"`;
}

export function serializeAuditLogsCsv(records: AuditForensicsRecord[]) {
  return [
    csvColumns.map(([name]) => csvCell(name)).join(','),
    ...records.map(record => csvColumns.map(([, value]) => csvCell(value(record))).join(','))
  ].join('\r\n');
}
