'use client';

import { useEffect, useState } from 'react';
import { Download, Loader2, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

type EvidenceSource<T> = {
  availability: 'available' | 'unavailable';
  reason?: string;
  records: T[];
};

interface EvidencePack {
  generatedAt: string;
  windowStart: string;
  order: { id: number; status: string; createdAt: string };
  patternSignals: {
    windowDays: number;
    interpretation: string;
    customer: PatternCount;
    riderLinkedOrders: PatternCount;
  };
  evidence: {
    complaints: EvidenceSource<{
      id: string;
      order_item_id: number | null;
      category: string;
      description: string;
      created_at: string;
    }>;
    issueCases: EvidenceSource<{
      complaint_id: string;
      status: string;
      assigned_to: string;
      resolution_note: string | null;
      updated_at: string;
      resolved_at: string | null;
    }>;
    issueTimeline: EvidenceSource<{
      id: number;
      complaint_id: string;
      actor: string;
      event_type: string;
      from_status: string | null;
      to_status: string;
      message: string | null;
      created_at: string;
    }>;
    fulfillmentEvents: EvidenceSource<Record<string, unknown>>;
    incidents: EvidenceSource<{
      id: string;
      incident_code: string;
      category: string;
      description: string;
      status: string;
      severity: string;
      resolution_note: string | null;
      created_at: string;
    }>;
    incidentTimeline: EvidenceSource<Record<string, unknown>>;
    idCheck: { status: string; checkedAt: string | null; note: string };
    photos: { status: string; note: string };
    chat: { status: string; note: string };
    findings: { status: string; note: string };
  };
}

interface PatternCount {
  reportCount: number | null;
  orderCount: number | null;
  coverage: 'complete' | 'partial' | 'unavailable';
  repeatFlag: boolean | null;
}

function formatPattern(label: string, count: PatternCount, subject: string) {
  const reportCount = count.reportCount === null ? 'Unavailable' : count.coverage === 'partial'
    ? `At least ${count.reportCount}` : String(count.reportCount);
  const orderCount = count.orderCount === null ? 'unavailable' : count.coverage === 'partial'
    ? `at least ${count.orderCount}` : String(count.orderCount);
  const flag = count.repeatFlag === true
    ? 'Repeated pattern signal (2+ distinct orders)'
    : count.repeatFlag === false
      ? 'No repeat signal across 2+ orders in the recorded window'
      : 'Pattern status unavailable or history incomplete';
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4" key={label}>
      <p className="text-[10px] font-black uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-sm font-bold text-slate-900">{reportCount} reports · {orderCount} distinct orders</p>
      <p className="mt-1 text-xs text-slate-600">{subject}</p>
      <p className="mt-2 text-xs font-semibold text-amber-800">{flag}</p>
    </div>
  );
}

function unavailableText(source: { availability: string; reason?: string }) {
  return source.availability === 'unavailable'
    ? source.reason || 'Unavailable; no conclusion can be drawn.'
    : null;
}

export default function OrderEvidencePack({ orderId }: { orderId: number }) {
  const [pack, setPack] = useState<EvidencePack | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setPack(null);
    void fetch(`/api/admin/traceability/evidence?orderId=${encodeURIComponent(orderId)}`, { cache: 'no-store' })
      .then(async response => {
        const payload = await response.json() as EvidencePack & { error?: string };
        if (!response.ok) throw new Error(payload.error || 'Evidence could not be loaded.');
        if (active) setPack(payload);
      })
      .catch(loadError => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Evidence could not be loaded.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [orderId]);

  const download = () => {
    if (!pack) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `order-${orderId}-evidence.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Card className="space-y-4 rounded-2xl border border-slate-200 p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-black uppercase tracking-wide text-primary">Admin evidence</p>
          <h2 className="mt-1 text-xl font-black text-slate-900">Order #{orderId} dispute evidence pack</h2>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-600">
            Recorded system entries only. Counts describe complaints linked to records; they do not establish fault or justify customer or rider penalties.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={download} disabled={!pack} className="rounded-xl">
          <Download size={15} className="mr-2" /> Download JSON
        </Button>
      </div>

      {loading && <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Loading recorded evidence…</p>}
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}

      {pack && (
        <>
          <section aria-label="Descriptive repeat complaint counts" className="grid gap-3 md:grid-cols-2">
            {formatPattern(
              'Customer complaint history · last 90 days',
              pack.patternSignals.customer,
              'Counts are linked to the account that filed reports; no customer identifier is shown.'
            )}
            {formatPattern(
              'Rider-associated complaint history · last 90 days',
              pack.patternSignals.riderLinkedOrders,
              'Counts are complaints on orders assigned to the same rider, not findings about the rider.'
            )}
          </section>
          <p className="rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-900">{pack.patternSignals.interpretation}</p>

          <section aria-label="Order evidence" className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 p-4">
              <h3 className="text-xs font-black uppercase text-slate-700">ID-check record</h3>
              <p className="mt-2 text-sm font-semibold text-slate-900">
                {pack.evidence.idCheck.status === 'timestamp_recorded' && pack.evidence.idCheck.checkedAt
                  ? `Timestamp recorded: ${new Date(pack.evidence.idCheck.checkedAt).toLocaleString()}`
                  : pack.evidence.idCheck.status === 'no_timestamp_recorded'
                    ? 'No timestamp recorded'
                    : 'Unavailable'}
              </p>
              <p className="mt-1 text-xs text-slate-600">{pack.evidence.idCheck.note}</p>
            </div>
            <div className="rounded-xl border border-slate-200 p-4">
              <h3 className="text-xs font-black uppercase text-slate-700">Unavailable evidence</h3>
              <p className="mt-2 text-xs text-slate-600">Photos: {pack.evidence.photos.note}</p>
              <p className="mt-1 text-xs text-slate-600">Chat: {pack.evidence.chat.note}</p>
            </div>
          </section>

          <section aria-label="Customer complaints" className="space-y-2">
            <h3 className="text-xs font-black uppercase tracking-wide text-slate-700">Customer complaint records</h3>
            {unavailableText(pack.evidence.complaints)
              ? <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{unavailableText(pack.evidence.complaints)}</p>
              : pack.evidence.complaints.records.length
                ? pack.evidence.complaints.records.map(complaint => {
                  const issueCase = pack.evidence.issueCases.records.find(entry => entry.complaint_id === complaint.id);
                  const events = pack.evidence.issueTimeline.records.filter(entry => entry.complaint_id === complaint.id);
                  return (
                    <article key={complaint.id} className="rounded-xl border border-slate-200 p-4">
                      <p className="font-bold text-slate-900">{complaint.category.replaceAll('_', ' ')} · {complaint.order_item_id ? `Item #${complaint.order_item_id}` : 'Entire order'}</p>
                      <p className="mt-1 text-xs text-slate-500">Report {complaint.id} · {new Date(complaint.created_at).toLocaleString()}</p>
                      <p className="mt-3 whitespace-pre-wrap text-sm text-slate-700">{complaint.description}</p>
                      <p className="mt-3 text-xs font-semibold text-slate-700">
                        Case status: {issueCase?.status || unavailableText(pack.evidence.issueCases) || 'No case status record'}
                      </p>
                      {events.length > 0 && (
                        <ol className="mt-2 space-y-2 border-l border-slate-200 pl-3">
                          {events.map(event => (
                            <li key={event.id} className="text-xs text-slate-600">
                              <strong>{event.event_type.replaceAll('_', ' ')}</strong> · {event.from_status || 'new'} → {event.to_status} · {new Date(event.created_at).toLocaleString()}
                              {event.message && <p className="mt-1 whitespace-pre-wrap">{event.message}</p>}
                            </li>
                          ))}
                        </ol>
                      )}
                      {events.length === 0 && <p className="mt-2 text-xs text-slate-500">{unavailableText(pack.evidence.issueTimeline) || 'No issue timeline event is recorded.'}</p>}
                    </article>
                  );
                })
                : <p className="rounded-lg border border-slate-200 p-3 text-sm text-slate-600">No complaint records are linked to this order.</p>}
          </section>

          <section className="grid gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-slate-200 p-4">
              <h3 className="text-xs font-black uppercase text-slate-700">Fulfillment events</h3>
              {unavailableText(pack.evidence.fulfillmentEvents)
                ? <p className="mt-2 text-xs text-amber-800">{unavailableText(pack.evidence.fulfillmentEvents)}</p>
                : pack.evidence.fulfillmentEvents.records.length
                  ? <ul className="mt-2 space-y-2">{pack.evidence.fulfillmentEvents.records.map((event, index) => (
                    <li key={index} className="text-xs text-slate-600">{JSON.stringify(event)}</li>
                  ))}</ul>
                  : <p className="mt-2 text-xs text-slate-500">No fulfillment events recorded.</p>}
            </div>
            <div className="rounded-xl border border-slate-200 p-4">
              <h3 className="text-xs font-black uppercase text-slate-700">Incident records</h3>
              {unavailableText(pack.evidence.incidents)
                ? <p className="mt-2 text-xs text-amber-800">{unavailableText(pack.evidence.incidents)}</p>
                : pack.evidence.incidents.records.length
                  ? <ul className="mt-2 space-y-2">{pack.evidence.incidents.records.map(incident => (
                    <li key={incident.id} className="text-xs text-slate-600">
                      <strong>{incident.incident_code} · {incident.category.replaceAll('_', ' ')}</strong> · {incident.status} · {incident.severity}
                      <p className="mt-1 whitespace-pre-wrap">{incident.description}</p>
                      {incident.resolution_note && <p className="mt-1">Resolution note: {incident.resolution_note}</p>}
                    </li>
                  ))}</ul>
                  : <p className="mt-2 text-xs text-slate-500">No incident records linked to this order.</p>}
            </div>
          </section>

          <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-950">
            <ShieldAlert size={16} className="mt-0.5 shrink-0" />
            {pack.evidence.findings.note}
          </p>
          <p className="text-[10px] text-slate-400">Pack generated {new Date(pack.generatedAt).toLocaleString()} · Counts use records from {new Date(pack.windowStart).toLocaleString()} onward.</p>
        </>
      )}
    </Card>
  );
}
