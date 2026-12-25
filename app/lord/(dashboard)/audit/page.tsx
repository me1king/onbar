'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  History,
  Search,
  RefreshCcw,
  ShieldCheck,
  Activity,
  Package,
  Shield,
  Trash,
  PlusCircle,
  Truck,
  CheckCircle2,
  XCircle,
  Download,
  X,
  AlertTriangle,
  Clock3,
  Database
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatPrice, cn } from '@/lib/utils';
import { useAdmin } from '@/context/AdminContext';
import {
  classifyAuditRisk,
  matchesAuditRiskFilter,
  matchesAuditSearch,
  serializeAuditLogsCsv,
  type AuditRisk,
  type AuditRiskFilter
} from '@/lib/auditForensics';

interface AuditLog {
  id: string;
  staff_email?: string | null;
  actor_id?: string | null;
  actor_type?: string | null;
  actor_label?: string | null;
  actor_role?: string | null;
  action?: string | null;
  outcome?: string | null;
  details?: Record<string, unknown> | null;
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

const riskFilters: Array<{ value: AuditRiskFilter; label: string }> = [
  { value: 'all', label: 'All records' },
  { value: 'failed', label: 'Recorded failures' },
  { value: 'review', label: 'Review / unknown' },
  { value: 'sensitive', label: 'Sensitive actions' },
  { value: 'legacy', label: 'Unhashed records' },
  { value: 'routine', label: 'Routine' }
];

const riskStyles: Record<AuditRisk, string> = {
  failed: 'border-rose-200 bg-rose-50 text-rose-700',
  review: 'border-amber-200 bg-amber-50 text-amber-700',
  sensitive: 'border-violet-200 bg-violet-50 text-violet-700',
  legacy: 'border-slate-200 bg-slate-100 text-slate-600',
  routine: 'border-emerald-200 bg-emerald-50 text-emerald-700'
};

const riskLabels: Record<AuditRisk, string> = {
  failed: 'Recorded failure',
  review: 'Review / unknown',
  sensitive: 'Sensitive action',
  legacy: 'No event hash',
  routine: 'Routine'
};

function elapsedSincePreviousEvent(current: AuditLog, previous?: AuditLog) {
  if (
    !previous
    || current.resource_type !== 'order'
    || current.resource_id !== previous.resource_id
  ) return null;

  const currentTimestamp = Date.parse(current.created_at || '');
  const previousTimestamp = Date.parse(previous.created_at || '');
  if (!Number.isFinite(currentTimestamp) || !Number.isFinite(previousTimestamp)) return null;

  const elapsedSeconds = Math.max(
    0,
    Math.floor((currentTimestamp - previousTimestamp) / 1000)
  );
  const hours = Math.floor(elapsedSeconds / 3600);
  const minutes = Math.floor((elapsedSeconds % 3600) / 60);
  const seconds = elapsedSeconds % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

interface LogDetails {
  name?: string;
  title?: string;
  platform?: string;
  stock?: number;
  price?: number;
  initial_stock?: number;
  id?: number | string;
  newStatus?: string;
  count?: number;
  rider?: string;
  current_location?: string;
  email?: string;
  role?: string;
  field?: string;
  value?: unknown;
}

function DetailRenderer({ log }: { log: AuditLog }) {
    const d = log.details as LogDetails;
    if (!d) return null;

    switch (log.action) {
        case 'UPDATE_PRODUCT':
            return (
                <div className="flex flex-col gap-1">
                    <p className="text-xs font-black text-foreground uppercase">Restocked: {d.name}</p>
                    <div className="flex gap-4">
                        <span className="text-[10px] font-bold text-primary uppercase">Stock: {d.stock} Units</span>
                        <span className="text-[10px] font-bold text-primary uppercase">Price: {formatPrice(d.price)}</span>
                    </div>
                </div>
            );
        case 'CREATE_PRODUCT':
            return (
                <div className="flex flex-col gap-1">
                    <p className="text-xs font-black text-primary uppercase">New Inventory: {d.name}</p>
                    <span className="text-[10px] font-bold text-slate-400 uppercase">Initial: {d.initial_stock} Bottles @ {formatPrice(d.price)}</span>
                </div>
            );
        case 'DELETE_PRODUCT':
            return (
                <div className="flex items-center gap-2 text-rose-500">
                    <Trash className="h-3 w-3" />
                    <p className="text-xs font-black uppercase">Product Node Expelled: ID #{d.id}</p>
                </div>
            );
        case 'CREATE_BLOG':
            return (
                <div className="flex flex-col gap-1">
                    <p className="text-xs font-black text-foreground uppercase">Manuscript Authorized: {d.title}</p>
                    <span className="text-[10px] font-bold text-primary uppercase">Library ID: #{d.id}</span>
                </div>
            );
        case 'UPDATE_BLOG':
            return (
                <div className="flex flex-col gap-1">
                    <p className="text-xs font-black text-foreground uppercase">Manuscript Refined: {d.title}</p>
                    <span className="text-[10px] font-bold text-slate-400 uppercase">Version Synced</span>
                </div>
            );
        case 'DELETE_BLOG':
            return (
                <div className="flex items-center gap-2 text-rose-500">
                    <Trash className="h-3 w-3" />
                    <p className="text-xs font-black uppercase">Manuscript Expunged: ID #{d.id}</p>
                </div>
            );
        case 'UPDATE_PROFILE':
            return (
                <div className="flex flex-col gap-1">
                    <p className="text-xs font-black text-foreground uppercase">Identity Updated: {d.name}</p>
                    <span className="text-[10px] font-bold text-primary uppercase">Security Sync Complete</span>
                </div>
            );
        case 'SOCIAL_ACCOUNT_CONNECTED':
            return (
                <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                    <p className="text-xs font-bold text-foreground uppercase">Channel Linked: <span className="text-primary font-black">{d.platform}</span></p>
                </div>
            );
        case 'SOCIAL_ACCOUNT_DISCONNECTED':
            return (
                <div className="flex items-center gap-2 text-rose-500">
                    <XCircle className="h-3 w-3" />
                    <p className="text-xs font-black uppercase">Channel Severed: {d.platform}</p>
                </div>
            );
        case 'UPDATE_ORDER_STATUS':
            return (
                <div className="flex items-center gap-2">
                    <Package className="h-3 w-3 text-slate-400" />
                    <p className="text-xs font-bold text-foreground uppercase">Order #{d.id} set to <span className="text-primary font-black">{d.newStatus}</span></p>
                </div>
            );
        case 'BULK_UPDATE_ORDERS':
            return (
                <div className="flex items-center gap-2">
                    <History className="h-3 w-3 text-primary" />
                    <p className="text-xs font-bold text-foreground uppercase">Bulk Updated <span className="text-primary font-black">{d.count} Orders</span> to {d.newStatus}</p>
                </div>
            );
        case 'ASSIGN_RIDER':
            return (
                <div className="flex items-center gap-2">
                    <Activity className="h-3 w-3 text-primary" />
                    <p className="text-xs font-bold text-foreground uppercase">Rider <span className="text-foreground font-black">{d.rider}</span> assigned to #{d.id}</p>
                </div>
            );
        case 'UPDATE_RIDER_STATUS':
            return (
                <div className="flex items-center gap-2">
                    <Truck className="h-3 w-3 text-primary" />
                    <p className="text-xs font-bold text-foreground uppercase">Rider <span className="text-foreground font-black">{d.rider}</span> moved to <span className="text-primary font-black">{d.current_location}</span></p>
                </div>
            );
        case 'ADD_STAFF':
            return (
                <div className="flex items-center gap-2">
                    <PlusCircle className="h-3 w-3 text-primary" />
                    <p className="text-xs font-bold text-foreground uppercase">Authorized <span className="text-foreground font-black">{d.email}</span> as {d.role}</p>
                </div>
            );
        case 'UPDATE_PERMISSION':
            return (
                <div className="flex items-center gap-2">
                    <Shield className="h-3 w-3 text-amber-500" />
                    <p className="text-xs font-bold text-foreground uppercase">Toggle <span className="text-amber-600 font-black">{d.field}</span> to {String(d.value)}</p>
                </div>
            );
        case 'REMOVE_STAFF':
            return (
                <div className="flex items-center gap-2 text-rose-600">
                    <Trash className="h-3 w-3" />
                    <p className="text-xs font-black uppercase tracking-tighter italic">Revoked access for {d.email}</p>
                </div>
            );
        default:
            return (
                <p className="text-[10px] font-medium text-slate-400 font-mono truncate">
                    {typeof d === 'object' ? JSON.stringify(d) : String(d)}
                </p>
            );
    }
}

export default function AdminAuditPage() {
  const { role, permissions } = useAdmin();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [riskFilter, setRiskFilter] = useState<AuditRiskFilter>('all');
  const [outcomeFilter, setOutcomeFilter] = useState('all');
  const [selectedLog, setSelectedLog] = useState<AuditLog | null>(null);
  const [timeline, setTimeline] = useState<AuditLog[]>([]);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [timelineError, setTimelineError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [storageStatus, setStorageStatus] = useState('');
  const [storageLoading, setStorageLoading] = useState(false);
  const [integrity, setIntegrity] = useState<{
    valid: boolean;
    checked_events?: number;
    broken_event_id?: string | null;
  } | null>(null);
  const [integrityError, setIntegrityError] = useState('');
  const [integrityLoading, setIntegrityLoading] = useState(false);
  const timelineRequest = useRef<AbortController | null>(null);

  const fetchLogs = useCallback(async (query = '') => {
    setLoading(true);
    setLoadError('');
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      const suffix = params.size ? `?${params.toString()}` : '';
      const response = await fetch(`/api/admin/audit-logs${suffix}`, { cache: 'no-store' });
      const result = await response.json() as { logs?: AuditLog[]; error?: string };
      if (!response.ok) throw new Error(result.error || 'Audit logs could not be loaded.');
      const nextLogs = result.logs || [];
      setLogs(nextLogs);
      setSelectedLog(previous => previous
        ? nextLogs.find(log => log.id === previous.id) || null
        : null);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Audit logs could not be loaded.';
      console.error('[AdminAudit] Could not load audit logs:', err);
      setLoadError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchLogs();
  }, [fetchLogs]);

  const checkStorage = async () => {
    setStorageLoading(true);
    setStorageStatus('');
    try {
      const response = await fetch('/api/admin/audit-logs', { method: 'POST' });
      const result = await response.json() as { healthy?: boolean; count?: number; error?: string };
      if (!response.ok) throw new Error(result.error || 'Audit storage check failed.');
      if (!result.healthy) throw new Error('Audit storage did not confirm a healthy status.');
      setStorageStatus(`Connected · ${result.count ?? 0} records stored`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Audit storage check failed.';
      setStorageStatus(`Check failed · ${message}`);
    } finally {
      setStorageLoading(false);
    }
  };

  const verifyAuditChain = async () => {
    setIntegrityLoading(true);
    setIntegrityError('');
    setIntegrity(null);
    try {
      const response = await fetch('/api/admin/audit-logs?verify=true', { cache: 'no-store' });
      const result = await response.json() as {
        integrity?: { valid?: boolean; checked_events?: number; broken_event_id?: string | null };
        error?: string;
      };
      if (!response.ok) throw new Error(result.error || 'Audit integrity check failed.');
      if (!result.integrity || typeof result.integrity.valid !== 'boolean') {
        throw new Error('The integrity check returned no verifiable result.');
      }
      setIntegrity({
        valid: result.integrity.valid,
        checked_events: result.integrity.checked_events,
        broken_event_id: result.integrity.broken_event_id
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Audit integrity check failed.';
      setIntegrityError(message);
    } finally {
      setIntegrityLoading(false);
    }
  };

  const showRelatedEvents = async (log: AuditLog) => {
    timelineRequest.current?.abort();
    setSelectedLog(log);
    setTimeline([]);
    setTimelineError('');
    const params = new URLSearchParams();
    if (log.resource_id) {
      params.set('resourceId', log.resource_id);
      if (log.resource_type) params.set('resourceType', log.resource_type);
    } else if (log.correlation_id) {
      params.set('correlationId', log.correlation_id);
    } else if (log.request_id) {
      params.set('requestId', log.request_id);
    } else {
      setTimelineLoading(false);
      setTimelineError('No resource, correlation, or request identifier was recorded for this event.');
      return;
    }

    const controller = new AbortController();
    timelineRequest.current = controller;
    setTimelineLoading(true);
    try {
      const response = await fetch(`/api/admin/audit-logs?${params.toString()}`, {
        cache: 'no-store',
        signal: controller.signal
      });
      const result = await response.json() as { logs?: AuditLog[]; error?: string };
      if (!response.ok) throw new Error(result.error || 'Related audit events could not be loaded.');
      setTimeline((result.logs || []).sort((first, second) =>
        Date.parse(first.created_at || '') - Date.parse(second.created_at || '')
      ));
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      const message = err instanceof Error ? err.message : 'Related audit events could not be loaded.';
      setTimelineError(message);
    } finally {
      if (timelineRequest.current === controller) {
        timelineRequest.current = null;
        setTimelineLoading(false);
      }
    }
  };

  const exportCsv = () => {
    const csv = serializeAuditLogsCsv(filteredLogs);
    const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `onlinebar-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const filteredLogs = logs.filter(log =>
    matchesAuditSearch(log, searchQuery)
    && matchesAuditRiskFilter(log, riskFilter)
    && (
      outcomeFilter === 'all'
      || (outcomeFilter === 'not-recorded' ? !log.outcome : log.outcome?.trim().toUpperCase() === outcomeFilter)
    )
  );
  const outcomeOptions = Array.from(new Set(
    logs.map(log => log.outcome?.trim().toUpperCase()).filter((outcome): outcome is string => Boolean(outcome))
  )).sort();
  const failedCount = logs.filter(log => classifyAuditRisk(log) === 'failed').length;
  const reviewCount = logs.filter(log => classifyAuditRisk(log) === 'review').length;
  const sensitiveCount = logs.filter(log => classifyAuditRisk(log) === 'sensitive').length;
  const legacyCount = logs.filter(log => !log.event_hash).length;
  const selectedRisk = selectedLog ? classifyAuditRisk(selectedLog) : null;
  const selectedMetadata: Array<[string, string]> = selectedLog ? [
    ['Timestamp', selectedLog.created_at ? new Date(selectedLog.created_at).toLocaleString() : 'Not recorded'],
    ['Actor', selectedLog.actor_label || selectedLog.staff_email || selectedLog.actor_type || 'Not recorded'],
    ['Actor ID', selectedLog.actor_id || 'Not recorded'],
    ['Role / type', [selectedLog.actor_role, selectedLog.actor_type].filter(Boolean).join(' · ') || 'Not recorded'],
    ['Resource', selectedLog.resource_type && selectedLog.resource_id ? `${selectedLog.resource_type} · ${selectedLog.resource_id}` : 'Not recorded'],
    ['IP address', selectedLog.ip_address || 'Not recorded'],
    ['Correlation ID', selectedLog.correlation_id || 'Not recorded'],
    ['Request ID', selectedLog.request_id || 'Not recorded']
  ] : [];
  const selectedValues: Array<[string, unknown]> = selectedLog
    ? [['Before', selectedLog.old_value], ['After', selectedLog.new_value]]
    : [];

  if (role !== 'owner' && !permissions.can_view_audit_logs) {
      return (
          <div className="p-24 flex flex-col items-center justify-center text-center">
              <Shield className="h-16 w-16 text-rose-500 mb-6" />
              <h2 className="text-2xl font-black uppercase text-foreground">Access Denied</h2>
              <p className="text-slate-500 mt-2">Only the Master Admin can review system audit logs.</p>
          </div>
      );
  }

  return (
    <div className="p-8 space-y-8 bg-slate-50 min-h-screen text-left selection:bg-primary/20">
      <header className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-6 border-b border-slate-200 pb-8">
        <div>
          <div className="flex items-center gap-3 mb-2">
              <Shield className="h-4 w-4 text-primary" />
              <span className="text-[10px] font-black uppercase tracking-[0.3em] text-primary italic">Protocol Integrity Monitor</span>
          </div>
          <h1 className="text-4xl font-black text-foreground uppercase tracking-tighter">Forensic <span className="text-primary">Audit.</span></h1>
          <p className="mt-2 max-w-2xl text-sm font-medium text-slate-500">Investigate recorded admin events, trace related activity, and verify the integrity of the audit chain.</p>
        </div>
        <div className="flex flex-wrap gap-2">
            <Button onClick={checkStorage} disabled={storageLoading} variant="outline" className="h-11 rounded-xl border-primary/20 bg-primary/5 px-4 text-[10px] font-black uppercase tracking-widest text-primary hover:bg-primary hover:text-white">
                <Database className={cn("mr-2 h-4 w-4", storageLoading && "animate-pulse")} /> Test storage
            </Button>
            <Button onClick={verifyAuditChain} disabled={integrityLoading} variant="outline" className="h-11 rounded-xl border-emerald-200 bg-emerald-50 px-4 text-[10px] font-black uppercase tracking-widest text-emerald-700">
                <ShieldCheck className={cn("mr-2 h-4 w-4", integrityLoading && "animate-pulse")} /> Verify chain
            </Button>
            <Button onClick={() => void fetchLogs(searchQuery)} disabled={loading} variant="outline" className="h-11 rounded-xl border-slate-200 bg-white px-4 text-[10px] font-black uppercase tracking-widest">
                <RefreshCcw className={cn("mr-2 h-4 w-4", loading && "animate-spin")} /> Refresh
            </Button>
            <Button onClick={exportCsv} disabled={filteredLogs.length === 0} variant="outline" className="h-11 rounded-xl border-slate-200 bg-white px-4 text-[10px] font-black uppercase tracking-widest">
                <Download className="mr-2 h-4 w-4" /> Export CSV
            </Button>
        </div>
      </header>

      {(loadError || storageStatus || integrity || integrityError) && (
        <div className="space-y-2" aria-live="polite">
          {loadError && (
            <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm font-medium text-rose-800">
              Audit records could not be loaded: {loadError}
            </div>
          )}
          {storageStatus && (
            <div className={cn(
              "rounded-2xl border px-5 py-4 text-sm font-medium",
              storageStatus.startsWith('Connected')
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-800"
            )}>
              Storage health: {storageStatus}
            </div>
          )}
          {integrity && (
            <div className={cn(
              "rounded-2xl border px-5 py-4 text-sm font-medium",
              integrity.valid
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-800"
            )}>
              Chain {integrity.valid ? 'verified' : 'integrity failure'} · {integrity.checked_events ?? 0} records checked
              {!integrity.valid && ` · First broken event: ${integrity.broken_event_id || 'not identified'}`}
            </div>
          )}
          {integrityError && (
            <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 text-sm font-medium text-rose-800">
              Chain verification failed: {integrityError}
            </div>
          )}
        </div>
      )}

      <section aria-label="Loaded audit record summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: 'Records loaded', count: logs.length, hint: 'Latest server result', icon: Activity, tone: 'text-primary' },
          { label: 'Recorded failures', count: failedCount, hint: 'Failure outcome/action', icon: AlertTriangle, tone: 'text-rose-600' },
          { label: 'Review / unknown', count: reviewCount, hint: 'Not confirmed successful', icon: Clock3, tone: 'text-amber-600' },
          { label: 'Sensitive actions', count: sensitiveCount, hint: `${legacyCount} have no event hash`, icon: Shield, tone: 'text-violet-600' }
        ].map(card => {
          const Icon = card.icon;
          return (
            <div key={card.label} className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">{card.label}</span>
                <Icon className={cn("h-4 w-4", card.tone)} />
              </div>
              <p className="mt-3 text-3xl font-black tracking-tight text-foreground">{card.count}</p>
              <p className="mt-1 text-[10px] font-medium text-slate-400">{card.hint} · loaded records only</p>
            </div>
          );
        })}
      </section>

      <section aria-label="Search and filter audit records" className="space-y-4">
        <div className="relative">
          <Input
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') void fetchLogs(searchQuery);
            }}
            placeholder="Search actor, action, resource, receipt, request ID, IP, or recorded details..."
            className="h-14 rounded-2xl border-slate-100 bg-white pl-12 pr-36 text-sm font-medium shadow-sm"
          />
          <Search className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-300" />
          <Button
            onClick={() => void fetchLogs(searchQuery)}
            disabled={loading}
            className="absolute right-2 top-1/2 h-10 -translate-y-1/2 rounded-xl px-5 text-[10px] font-black uppercase tracking-widest"
          >
            Search records
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-[10px] font-black uppercase tracking-widest text-slate-400">Risk view</span>
          {riskFilters.map(filter => (
            <Button
              key={filter.value}
              type="button"
              variant="outline"
              aria-pressed={riskFilter === filter.value}
              onClick={() => setRiskFilter(filter.value)}
              className={cn(
                "h-9 rounded-xl px-3 text-[9px] font-black uppercase tracking-wider",
                riskFilter === filter.value
                  ? "border-primary bg-primary text-white hover:bg-primary/90"
                  : "border-slate-200 bg-white text-slate-600"
              )}
            >
              {filter.label}
            </Button>
          ))}
          <label className="flex h-9 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-[9px] font-black uppercase tracking-wider text-slate-500">
            Outcome
            <select
              value={outcomeFilter}
              onChange={event => setOutcomeFilter(event.target.value)}
              className="max-w-40 bg-transparent text-[10px] font-bold text-foreground outline-none"
            >
              <option value="all">All outcomes</option>
              <option value="not-recorded">Not recorded</option>
              {outcomeOptions.map(outcome => <option key={outcome} value={outcome}>{outcome}</option>)}
            </select>
          </label>
          <span className="ml-auto text-[10px] font-medium text-slate-400">
            Server returns up to 200 matching records; summary counts use the loaded set.
          </span>
        </div>
      </section>

      <div className="bg-white rounded-[3rem] border border-slate-100 shadow-sm overflow-hidden">
          <div className="p-8 border-b border-slate-50 flex items-center justify-between">
              <div className="flex items-center gap-3">
                  <Activity className="h-6 w-6 text-primary" />
                  <h2 className="text-2xl font-black text-foreground uppercase tracking-tighter">Activity Stream</h2>
              </div>
              <span className="text-[10px] font-black uppercase text-slate-400 bg-slate-50 px-3 py-1.5 rounded-full border border-slate-100">{filteredLogs.length} shown · {logs.length} loaded</span>
          </div>

          {loading ? (
              <div className="p-32 text-center flex flex-col items-center gap-4">
                  <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
                  <p className="text-[10px] font-black uppercase text-slate-300 tracking-widest">Retrieving Logs...</p>
              </div>
          ) : filteredLogs.length === 0 ? (
              <div className="p-32 text-center flex flex-col items-center gap-6">
                  <div className="h-20 w-20 rounded-full bg-slate-50 flex items-center justify-center text-slate-100"><ShieldCheck className="h-10 w-10" /></div>
                  <div className="space-y-2">
                      <p className="text-lg font-black text-slate-300 uppercase tracking-tight italic">
                        {searchQuery ? 'No matching activity found.' : 'No activity recorded yet.'}
                      </p>
                      <p className="text-[8px] font-bold text-slate-400 uppercase tracking-widest">
                        {searchQuery ? 'Try a different order ID, staff email, or action.' : 'If you have performed actions, check your Uplink Status.'}
                      </p>
                  </div>
              </div>
          ) : (
              <>
              <div className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[980px] text-left">
                      <thead>
                          <tr className="bg-slate-50 text-slate-400 font-black uppercase text-[9px] tracking-[0.2em]">
                              <th className="whitespace-nowrap px-6 py-6">Admin</th>
                              <th className="whitespace-nowrap px-6 py-6">Action</th>
                              <th className="whitespace-nowrap px-6 py-6">Classification</th>
                              <th className="px-6 py-6">Details</th>
                              <th className="whitespace-nowrap px-6 py-6 text-right">Time</th>
                          </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-50">
                          {filteredLogs.map(log => {
                            const risk = classifyAuditRisk(log);
                            return (
                              <tr
                                key={log.id}
                                role="button"
                                tabIndex={0}
                                aria-pressed={selectedLog?.id === log.id}
                                onClick={() => void showRelatedEvents(log)}
                                onKeyDown={event => {
                                  if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault();
                                    void showRelatedEvents(log);
                                  }
                                }}
                                className={cn(
                                  "group cursor-pointer transition-colors hover:bg-slate-50/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary",
                                  selectedLog?.id === log.id && "bg-primary/5"
                                )}
                              >
                                  <td className="whitespace-nowrap px-6 py-8">
                                      <div className="flex items-center gap-4">
                                          <div className="h-10 w-10 rounded-xl bg-primary flex items-center justify-center text-white font-black text-[10px] shadow-lg shadow-primary/20 transition-transform group-hover:scale-110">
                                              {(log?.actor_label?.substring(0, 2) || log?.staff_email?.substring(0, 2) || 'AD').toUpperCase()}
                                          </div>
                                          <div>
                                              <span className="font-black text-foreground uppercase text-[11px] block whitespace-nowrap">{log.actor_label || log.staff_email || log.actor_type || 'System'}</span>
                                              <span className="text-[8px] font-bold text-slate-400 uppercase tracking-widest mt-1.5 block whitespace-nowrap">
                                                  {log.actor_type || 'staff'} · {log.ip_address || 'IP not recorded'} &bull; {log.device_info || 'Device not recorded'}
                                              </span>
                                          </div>
                                      </div>
                                  </td>
                                  <td className="whitespace-nowrap px-6 py-8">
                                      <span className="text-[10px] font-black text-primary uppercase bg-primary/5 px-4 py-2 rounded-xl border border-primary/10 whitespace-nowrap shadow-sm">
                                          {(log?.action || 'ACTIVITY').replace(/_/g, ' ')}
                                      </span>
                                      <span className="mt-2 block text-[9px] font-bold uppercase tracking-wider text-slate-400">
                                          {log.actor_role || 'role not recorded'} · {log.outcome || 'Outcome not recorded'}
                                      </span>
                                  </td>
                                  <td className="whitespace-nowrap px-6 py-8">
                                      <span className={cn("inline-flex rounded-full border px-3 py-1.5 text-[9px] font-black uppercase tracking-wider", riskStyles[risk])}>
                                          {riskLabels[risk]}
                                      </span>
                                  </td>
                                  <td className="px-6 py-8 min-w-[300px]">
                                      <div className="max-w-md break-words">
                                          <DetailRenderer log={log} />
                                          {log.resource_id && (
                                            <p className="mt-2 text-[10px] font-bold uppercase text-slate-500">
                                              {log.resource_type || 'Resource'} #{log.resource_id}
                                            </p>
                                          )}
                                          {(log.old_value !== null && log.old_value !== undefined
                                            || log.new_value !== null && log.new_value !== undefined) && (
                                            <p className="mt-1 break-words text-[10px] text-slate-500">
                                              Before: {JSON.stringify(log.old_value)} → After: {JSON.stringify(log.new_value)}
                                            </p>
                                          )}
                                          <p className="mt-1 font-mono text-[8px] uppercase tracking-wider text-emerald-600">
                                            {log.event_hash ? `Hash chained · ${log.event_hash.slice(0, 12)}${log.chain_position != null ? ` · #${log.chain_position}` : ''}` : 'Hash not recorded'}
                                          </p>
                                      </div>
                                  </td>
                                  <td className="whitespace-nowrap px-6 py-8 text-right">
                                      <p className="text-xs font-black text-foreground uppercase tracking-tighter">{log.created_at ? new Date(log.created_at).toLocaleTimeString() : 'Time not recorded'}</p>
                                      <p className="text-[9px] font-bold text-slate-400 uppercase">{log.created_at ? new Date(log.created_at).toLocaleDateString() : ''}</p>
                                  </td>
                              </tr>
                            );
                          })}
                      </tbody>
                  </table>
              </div>
              <div className="space-y-3 p-4 md:hidden">
                  {filteredLogs.map(log => {
                    const risk = classifyAuditRisk(log);
                    return (
                      <article
                        key={log.id}
                        role="button"
                        tabIndex={0}
                        aria-pressed={selectedLog?.id === log.id}
                        onClick={() => void showRelatedEvents(log)}
                        onKeyDown={event => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            void showRelatedEvents(log);
                          }
                        }}
                        className={cn(
                          "min-w-0 cursor-pointer rounded-2xl border bg-white p-4 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                          selectedLog?.id === log.id ? "border-primary/40 bg-primary/5" : "border-slate-100"
                        )}
                      >
                          <div className="flex min-w-0 items-start justify-between gap-3">
                              <div className="flex min-w-0 items-center gap-3">
                                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-[10px] font-black text-white">
                                      {(log.actor_label?.substring(0, 2) || log.staff_email?.substring(0, 2) || 'AD').toUpperCase()}
                                  </div>
                                  <p className="min-w-0 break-words text-xs font-black text-foreground">{log.actor_label || log.staff_email || log.actor_type || 'System'}</p>
                              </div>
                              <time className="shrink-0 text-right text-[10px] font-bold leading-relaxed text-slate-400">
                                  {log.created_at ? new Date(log.created_at).toLocaleString() : 'N/A'}
                              </time>
                          </div>
                          <p className="mt-3 inline-flex max-w-full rounded-lg border border-primary/10 bg-primary/5 px-3 py-1.5 text-[10px] font-black uppercase text-primary">
                              {(log.action || 'ACTIVITY').replace(/_/g, ' ')}
                          </p>
                          <p className="mt-1 text-[9px] font-bold uppercase text-slate-400">
                              {log.actor_type || log.actor_role || 'staff'} · {log.outcome || 'Outcome not recorded'}
                              {log.resource_id ? ` · ${log.resource_type || 'resource'} #${log.resource_id}` : ''}
                          </p>
                          <span className={cn("mt-2 inline-flex rounded-full border px-2.5 py-1 text-[8px] font-black uppercase tracking-wider", riskStyles[risk])}>
                            {riskLabels[risk]}
                          </span>
                          <div className="mt-3 min-w-0 break-words">
                              <DetailRenderer log={log} />
                              {(log.old_value !== null && log.old_value !== undefined
                                || log.new_value !== null && log.new_value !== undefined) && (
                                <p className="mt-2 break-words text-[10px] text-slate-500">
                                  Before: {JSON.stringify(log.old_value)} → After: {JSON.stringify(log.new_value)}
                                </p>
                              )}
                          </div>
                          <p className="mt-2 font-mono text-[8px] uppercase tracking-wider text-emerald-600">
                            {log.event_hash ? `Hash chained · ${log.event_hash.slice(0, 12)}${log.chain_position != null ? ` · #${log.chain_position}` : ''}` : 'Hash not recorded'}
                          </p>
                          <p className="mt-3 break-words text-[9px] font-medium text-slate-400">
                              {log.ip_address || 'IP not recorded'} · {log.device_info || 'Device not recorded'}
                          </p>
                      </article>
                    );
                  })}
              </div>
              </>
          )}
      </div>
      {selectedLog && selectedRisk && (
        <section aria-labelledby="audit-event-detail-title" className="overflow-hidden rounded-[2rem] border border-slate-100 bg-white shadow-sm">
          <header className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 p-6 sm:p-8">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-primary">Selected event · {selectedLog.id}</p>
              <h2 id="audit-event-detail-title" className="mt-2 text-2xl font-black uppercase tracking-tight text-foreground">
                {(selectedLog.action || 'Unspecified event').replace(/_/g, ' ')}
              </h2>
              <span className={cn("mt-3 inline-flex rounded-full border px-3 py-1.5 text-[9px] font-black uppercase tracking-wider", riskStyles[selectedRisk])}>
                {riskLabels[selectedRisk]} · outcome {selectedLog.outcome || 'not recorded'}
              </span>
            </div>
            <Button type="button" variant="outline" onClick={() => {
              timelineRequest.current?.abort();
              timelineRequest.current = null;
              setTimelineLoading(false);
              setSelectedLog(null);
            }} className="h-10 rounded-xl">
              <X className="mr-2 h-4 w-4" /> Close details
            </Button>
          </header>

          <div className="grid gap-8 p-6 sm:p-8 xl:grid-cols-[minmax(0,1.2fr)_minmax(320px,0.8fr)]">
            <div className="min-w-0 space-y-6">
              <div className="grid gap-3 sm:grid-cols-2">
                {selectedMetadata.map(([label, value]) => (
                  <div key={label} className="min-w-0 rounded-xl bg-slate-50 p-4">
                    <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">{label}</p>
                    <p className="mt-2 break-all text-xs font-semibold text-foreground">{value}</p>
                  </div>
                ))}
              </div>

              <section className="space-y-3">
                <h3 className="text-xs font-black uppercase tracking-widest text-slate-500">Recorded event details</h3>
                <DetailRenderer log={selectedLog} />
                <pre className="max-h-72 overflow-auto rounded-xl border border-slate-100 bg-slate-50 p-4 text-[11px] leading-relaxed text-slate-700">
                  {JSON.stringify(selectedLog.details ?? null, null, 2)}
                </pre>
              </section>

              <div className="grid gap-4 sm:grid-cols-2">
                {selectedValues.map(([label, value]) => (
                  <section key={label} className="min-w-0 space-y-2">
                    <h3 className="text-xs font-black uppercase tracking-widest text-slate-500">{label} value</h3>
                    <pre className="max-h-56 overflow-auto break-all rounded-xl border border-slate-100 bg-slate-50 p-4 text-[11px] leading-relaxed text-slate-700">
                      {value === null || value === undefined ? 'Not recorded' : JSON.stringify(value, null, 2)}
                    </pre>
                  </section>
                ))}
              </div>

              <section className="space-y-3">
                <h3 className="text-xs font-black uppercase tracking-widest text-slate-500">Integrity metadata</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-slate-100 p-4">
                    <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Chain position</p>
                    <p className="mt-2 text-xs font-semibold text-foreground">{selectedLog.chain_position ?? 'Not recorded'}</p>
                  </div>
                  <div className="rounded-xl border border-slate-100 p-4">
                    <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Device</p>
                    <p className="mt-2 break-words text-xs font-semibold text-foreground">{selectedLog.device_info || 'Not recorded'}</p>
                  </div>
                </div>
                <div className="space-y-2 rounded-xl border border-slate-100 p-4">
                  <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Previous hash</p>
                  <code className="block break-all text-[10px] text-slate-700">{selectedLog.previous_hash || 'Not recorded'}</code>
                  <p className="pt-2 text-[9px] font-black uppercase tracking-widest text-slate-400">Event hash</p>
                  <code className="block break-all text-[10px] text-slate-700">{selectedLog.event_hash || 'Not recorded'}</code>
                </div>
              </section>
            </div>

            <aside className="min-w-0">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-primary" />
                <h3 className="text-xs font-black uppercase tracking-widest text-slate-600">Related event timeline</h3>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
                Events are linked by the recorded resource, correlation ID, or request ID. Only recorded events are shown.
              </p>
              {timelineLoading ? (
                <div className="py-8 text-center text-xs font-semibold text-slate-400">Loading related records…</div>
              ) : timelineError ? (
                <p role="status" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-800">{timelineError}</p>
              ) : timeline.length === 0 ? (
                <p className="mt-4 rounded-xl bg-slate-50 p-4 text-xs text-slate-500">No related records were returned for the identifiers on this event.</p>
              ) : (
                <ol className="mt-5 space-y-0">
                  {timeline.map((event, index) => {
                    const elapsed = elapsedSincePreviousEvent(event, timeline[index - 1]);
                    return (
                      <li key={event.id} className="relative border-l border-slate-200 pb-5 pl-5 last:border-l-transparent last:pb-0">
                        <span className={cn(
                          "absolute -left-[5px] top-1 h-2.5 w-2.5 rounded-full border-2 border-white",
                          event.id === selectedLog.id ? "bg-primary" : "bg-slate-300"
                        )} />
                        <button
                          type="button"
                          onClick={() => setSelectedLog(event)}
                          className="w-full rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        >
                          <span className="text-[9px] font-bold uppercase text-slate-400">
                            {event.created_at ? new Date(event.created_at).toLocaleString() : 'Time not recorded'}
                          </span>
                          <span className="mt-1 block text-xs font-black uppercase text-foreground">
                            {(event.action || 'Unspecified event').replace(/_/g, ' ')}
                          </span>
                          <span className="mt-1 block text-[10px] text-slate-500">
                            {event.actor_label || event.staff_email || event.actor_type || 'Actor not recorded'}
                            {' · '}{event.outcome || 'Outcome not recorded'}
                          </span>
                          {elapsed && <span className="mt-1 block text-[9px] font-semibold text-amber-600">+{elapsed} since previous order event</span>}
                        </button>
                      </li>
                    );
                  })}
                </ol>
              )}
            </aside>
          </div>
        </section>
      )}
    </div>
  );
}
