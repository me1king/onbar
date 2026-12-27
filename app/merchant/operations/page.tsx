'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { merchantSupabase } from '@/lib/merchantSupabaseClient';
import { calculateOutstandingContainers } from '@/lib/merchantContainerBalances';

type Location = { id: string; business_name: string; trading_name: string | null };
type Shift = {
  id: string;
  application_id: string;
  staff_name: string;
  staff_email: string;
  role_title: string;
  starts_at: string;
  ends_at: string;
  note: string | null;
};
type ContainerMovement = {
  id: string;
  application_id: string;
  container_type: string;
  movement_type: 'issued' | 'returned' | 'damaged' | 'written_off';
  quantity: number;
  counterparty: string;
  deposit_per_unit_ksh: number;
  reference: string | null;
  occurred_on: string;
};
type StaffTask = {
  id: string;
  application_id: string;
  title: string;
  task_group: 'opening' | 'closing' | 'shift_handover' | 'other';
  assigned_to: string | null;
  due_on: string | null;
  is_complete: boolean;
  completed_at: string | null;
  created_at: string;
};

const dateForInput = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const localToday = () => new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);

export default function MerchantOperationsPage() {
  const [token, setToken] = useState('');
  const [locations, setLocations] = useState<Location[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [containers, setContainers] = useState<ContainerMovement[]>([]);
  const [tasks, setTasks] = useState<StaffTask[]>([]);
  const [shiftForm, setShiftForm] = useState({
    staffName: '',
    staffEmail: '',
    roleTitle: 'Bar staff',
    startsAt: dateForInput(new Date(Date.now() + 60 * 60 * 1000)),
    endsAt: dateForInput(new Date(Date.now() + 9 * 60 * 60 * 1000)),
    note: ''
  });
  const [containerForm, setContainerForm] = useState({
    containerType: 'crate',
    movementType: 'issued',
    quantity: '',
    counterparty: '',
    depositPerUnitKsh: '0',
    occurredOn: localToday(),
    reference: ''
  });
  const [taskForm, setTaskForm] = useState({
    title: '',
    taskGroup: 'opening' as StaffTask['task_group'],
    assignedTo: '',
    dueOn: localToday()
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadOperations = useCallback(async (accessToken: string) => {
    const response = await fetch('/api/merchant/operations', {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store'
    });
    const result = await response.json() as {
      locations?: Location[];
      shifts?: Shift[];
      containers?: ContainerMovement[];
      tasks?: StaffTask[];
      error?: string;
    };
    if (!response.ok) throw new Error(result.error || 'Could not load merchant operations.');
    const nextLocations = result.locations || [];
    setLocations(nextLocations);
    setShifts(result.shifts || []);
    setContainers(result.containers || []);
    setTasks(result.tasks || []);
    setApplicationId(current => nextLocations.some(location => location.id === current)
      ? current
      : nextLocations[0]?.id || '');
  }, []);

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        if (!merchantSupabase) throw new Error('Merchant sign-in is not configured.');
        const { data: { session }, error: sessionError } = await merchantSupabase.auth.getSession();
        if (sessionError) throw sessionError;
        if (!session?.access_token) throw new Error('Sign in with the verified email on your approved merchant application.');
        if (active) setToken(session.access_token);
        await loadOperations(session.access_token);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load merchant operations.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, [loadOperations]);

  const visibleShifts = useMemo(() => shifts
    .filter(shift => !applicationId || shift.application_id === applicationId)
    .sort((left, right) => left.starts_at.localeCompare(right.starts_at)), [applicationId, shifts]);
  const visibleContainers = useMemo(() => containers
    .filter(movement => !applicationId || movement.application_id === applicationId), [applicationId, containers]);
  const visibleTasks = useMemo(() => tasks
    .filter(task => !applicationId || task.application_id === applicationId), [applicationId, tasks]);
  const containerBalances = useMemo(() => calculateOutstandingContainers(visibleContainers), [visibleContainers]);

  async function submit(action: string, payload: object) {
    if (!token || !applicationId) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/merchant/operations', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, applicationId, ...payload })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Could not save this record.');
      await loadOperations(token);
      setNotice(action === 'create-shift' ? 'Staff shift added.'
        : action === 'create-task' ? 'Staff task added.'
          : action === 'complete-task' ? 'Task marked complete.'
            : 'Container movement recorded.');
      if (action === 'create-shift') {
        setShiftForm(current => ({ ...current, staffName: '', staffEmail: '', note: '' }));
      } else if (action === 'create-task') {
        setTaskForm(current => ({ ...current, title: '', assignedTo: '' }));
      } else if (action === 'create-container-movement') {
        setContainerForm(current => ({ ...current, quantity: '', counterparty: '', reference: '' }));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save this record.');
    } finally {
      setSaving(false);
    }
  }

  function submitShift(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit('create-shift', shiftForm);
  }

  function submitContainer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit('create-container-movement', {
      ...containerForm,
      quantity: Number(containerForm.quantity),
      depositPerUnitKsh: Number(containerForm.depositPerUnitKsh)
    });
  }

  function submitTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit('create-task', taskForm);
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Merchant operations</p>
            <h1 className="mt-2 text-3xl font-black">Shifts & returnable stock</h1>
            <p className="mt-2 text-sm text-slate-600">Plan shifts, assign opening and handover tasks, and keep a dated ledger of returnable containers.</p>
          </div>
          <nav className="flex flex-wrap gap-2">
            <Link href="/merchant/business" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Business locations</Link>
            <Link href="/merchant/insights" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Daily closeout</Link>
            <Link href="/merchant/finance" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Cash-flow forecast</Link>
            <Link href="/merchant/expenses" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Expense ledger</Link>
            <Link href="/merchant/learning" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Learning guides</Link>
          </nav>
        </header>
        {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
        {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
        {loading ? <p className="rounded-2xl bg-white p-6 text-sm text-slate-500">Loading merchant operations…</p>
          : locations.length === 0 ? <p className="rounded-2xl bg-white p-8 text-slate-600">No approved business location is linked to this account.</p>
            : (
              <>
                <label className="grid max-w-xl gap-2 text-sm font-bold">
                  Business location
                  <select value={applicationId} onChange={event => setApplicationId(event.target.value)} className="h-11 rounded-lg border border-slate-300 bg-white px-3">
                    {locations.map(location => <option key={location.id} value={location.id}>{location.trading_name || location.business_name}</option>)}
                  </select>
                </label>

                <section className="grid gap-6 lg:grid-cols-2">
                  <form onSubmit={submitShift} className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-6">
                    <h2 className="text-lg font-black">Schedule a staff shift</h2>
                    <label className="grid gap-1 text-sm font-bold">Staff name
                      <input required maxLength={120} value={shiftForm.staffName} onChange={event => setShiftForm({ ...shiftForm, staffName: event.target.value })} className="h-10 rounded-lg border border-slate-300 px-3" />
                    </label>
                    <label className="grid gap-1 text-sm font-bold">Verified staff email
                      <input required type="email" maxLength={254} value={shiftForm.staffEmail} onChange={event => setShiftForm({ ...shiftForm, staffEmail: event.target.value })} className="h-10 rounded-lg border border-slate-300 px-3" />
                    </label>
                    <label className="grid gap-1 text-sm font-bold">Role
                      <input required maxLength={80} value={shiftForm.roleTitle} onChange={event => setShiftForm({ ...shiftForm, roleTitle: event.target.value })} className="h-10 rounded-lg border border-slate-300 px-3" />
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="grid gap-1 text-sm font-bold">Starts
                        <input required type="datetime-local" value={shiftForm.startsAt} onChange={event => setShiftForm({ ...shiftForm, startsAt: event.target.value })} className="h-10 rounded-lg border border-slate-300 px-2" />
                      </label>
                      <label className="grid gap-1 text-sm font-bold">Ends
                        <input required type="datetime-local" value={shiftForm.endsAt} onChange={event => setShiftForm({ ...shiftForm, endsAt: event.target.value })} className="h-10 rounded-lg border border-slate-300 px-2" />
                      </label>
                    </div>
                    <label className="grid gap-1 text-sm font-bold">Shift note (optional)
                      <input maxLength={240} value={shiftForm.note} onChange={event => setShiftForm({ ...shiftForm, note: event.target.value })} className="h-10 rounded-lg border border-slate-300 px-3" />
                    </label>
                    <button disabled={saving} className="h-11 rounded-lg bg-emerald-700 px-5 font-bold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Add shift'}</button>
                  </form>

                  <form onSubmit={submitContainer} className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-6">
                    <h2 className="text-lg font-black">Record crate or bottle movement</h2>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="grid gap-1 text-sm font-bold">Container
                        <select value={containerForm.containerType} onChange={event => setContainerForm({ ...containerForm, containerType: event.target.value })} className="h-10 rounded-lg border border-slate-300 px-2">
                          <option value="crate">Crate</option><option value="bottle">Bottle</option><option value="keg">Keg</option><option value="other">Other</option>
                        </select>
                      </label>
                      <label className="grid gap-1 text-sm font-bold">Movement
                        <select value={containerForm.movementType} onChange={event => setContainerForm({ ...containerForm, movementType: event.target.value })} className="h-10 rounded-lg border border-slate-300 px-2">
                          <option value="issued">Issued / out</option><option value="returned">Returned / in</option><option value="damaged">Damaged</option><option value="written_off">Written off</option>
                        </select>
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="grid gap-1 text-sm font-bold">Quantity
                        <input required type="number" min="1" max="100000" step="1" value={containerForm.quantity} onChange={event => setContainerForm({ ...containerForm, quantity: event.target.value })} className="h-10 rounded-lg border border-slate-300 px-3" />
                      </label>
                      <label className="grid gap-1 text-sm font-bold">Deposit per unit (KES)
                        <input required type="number" min="0" max="1000000" step="0.01" value={containerForm.depositPerUnitKsh} onChange={event => setContainerForm({ ...containerForm, depositPerUnitKsh: event.target.value })} className="h-10 rounded-lg border border-slate-300 px-3" />
                      </label>
                    </div>
                    <label className="grid gap-1 text-sm font-bold">Supplier or customer
                      <input required maxLength={160} value={containerForm.counterparty} onChange={event => setContainerForm({ ...containerForm, counterparty: event.target.value })} className="h-10 rounded-lg border border-slate-300 px-3" />
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="grid gap-1 text-sm font-bold">Date
                        <input required type="date" value={containerForm.occurredOn} onChange={event => setContainerForm({ ...containerForm, occurredOn: event.target.value })} className="h-10 rounded-lg border border-slate-300 px-3" />
                      </label>
                      <label className="grid gap-1 text-sm font-bold">Reference (optional)
                        <input maxLength={120} value={containerForm.reference} onChange={event => setContainerForm({ ...containerForm, reference: event.target.value })} className="h-10 rounded-lg border border-slate-300 px-3" />
                      </label>
                    </div>
                    <button disabled={saving} className="h-11 rounded-lg bg-slate-900 px-5 font-bold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Record movement'}</button>
                  </form>
                </section>

                <section className="grid gap-6 lg:grid-cols-[0.8fr_1.2fr]">
                  <form onSubmit={submitTask} className="grid content-start gap-4 rounded-2xl border border-slate-200 bg-white p-6">
                    <div>
                      <h2 className="text-lg font-black">Add a shift task</h2>
                      <p className="mt-1 text-sm text-slate-600">Create an opening, closing, or handover check and assign it to a staff member.</p>
                    </div>
                    <label className="grid gap-1 text-sm font-bold">Task
                      <input required minLength={2} maxLength={160} value={taskForm.title} onChange={event => setTaskForm({ ...taskForm, title: event.target.value })} placeholder="e.g. Count the till and note variance" className="h-10 rounded-lg border border-slate-300 px-3" />
                    </label>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="grid gap-1 text-sm font-bold">Checklist
                        <select value={taskForm.taskGroup} onChange={event => setTaskForm({ ...taskForm, taskGroup: event.target.value as StaffTask['task_group'] })} className="h-10 rounded-lg border border-slate-300 px-2">
                          <option value="opening">Opening</option>
                          <option value="closing">Closing</option>
                          <option value="shift_handover">Shift handover</option>
                          <option value="other">Other</option>
                        </select>
                      </label>
                      <label className="grid gap-1 text-sm font-bold">Due date
                        <input type="date" value={taskForm.dueOn} onChange={event => setTaskForm({ ...taskForm, dueOn: event.target.value })} className="h-10 rounded-lg border border-slate-300 px-2" />
                      </label>
                    </div>
                    <label className="grid gap-1 text-sm font-bold">Assign to (optional)
                      <input maxLength={120} value={taskForm.assignedTo} onChange={event => setTaskForm({ ...taskForm, assignedTo: event.target.value })} placeholder="Staff name" className="h-10 rounded-lg border border-slate-300 px-3" />
                    </label>
                    <button disabled={saving} className="h-11 rounded-lg bg-emerald-700 px-5 font-bold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Add task'}</button>
                  </form>

                  <div className="rounded-2xl border border-slate-200 bg-white p-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-lg font-black">Shift checklist</h2>
                        <p className="mt-1 text-sm text-slate-600">Completion time and the verified account are recorded for follow-up.</p>
                      </div>
                      <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold">{visibleTasks.filter(task => !task.is_complete).length} open</span>
                    </div>
                    <div className="mt-4 divide-y divide-slate-100">
                      {visibleTasks.slice(0, 100).map(task => (
                        <article key={task.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                          <div>
                            <p className={`font-bold ${task.is_complete ? 'text-slate-500 line-through' : 'text-slate-900'}`}>{task.title}</p>
                            <p className="mt-1 text-xs capitalize text-slate-500">{task.task_group.replace('_', ' ')}{task.assigned_to ? ` · ${task.assigned_to}` : ''}{task.due_on ? ` · Due ${task.due_on}` : ''}</p>
                            {task.is_complete && task.completed_at && <p className="mt-1 text-xs text-emerald-700">Completed {new Date(task.completed_at).toLocaleString()}</p>}
                          </div>
                          {!task.is_complete && (
                            <button type="button" disabled={saving} onClick={() => void submit('complete-task', { taskId: task.id })} className="rounded-lg border border-emerald-200 px-3 py-2 text-xs font-bold text-emerald-800 disabled:opacity-50">
                              Mark complete
                            </button>
                          )}
                        </article>
                      ))}
                      {!visibleTasks.length && <p className="py-4 text-sm text-slate-500">No shift tasks yet. Add a checklist item for this location.</p>}
                    </div>
                  </div>
                </section>

                <section className="grid gap-6 lg:grid-cols-2">
                  <div className="rounded-2xl border border-slate-200 bg-white p-6">
                    <h2 className="text-lg font-black">Upcoming shifts</h2>
                    <div className="mt-4 divide-y divide-slate-100">
                      {visibleShifts.filter(shift => new Date(shift.ends_at) >= new Date()).slice(0, 100).map(shift => (
                        <article key={shift.id} className="py-3">
                          <p className="font-bold">{shift.staff_name} · {shift.role_title}</p>
                          <p className="text-xs text-slate-500">{new Date(shift.starts_at).toLocaleString()} – {new Date(shift.ends_at).toLocaleTimeString()}</p>
                          {shift.note && <p className="mt-1 text-xs text-slate-600">{shift.note}</p>}
                        </article>
                      ))}
                      {!visibleShifts.some(shift => new Date(shift.ends_at) >= new Date()) && <p className="py-3 text-sm text-slate-500">No upcoming shifts scheduled.</p>}
                    </div>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-white p-6">
                    <h2 className="text-lg font-black">Containers out</h2>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {containerBalances.map(([type, count]) => <span key={type} className="rounded-full bg-amber-50 px-3 py-1 text-sm font-bold capitalize">{type}: {count}</span>)}
                      {!containerBalances.length && <span className="text-sm text-slate-500">No container movements yet.</span>}
                    </div>
                    <div className="mt-4 divide-y divide-slate-100">
                      {visibleContainers.slice(0, 30).map(movement => (
                        <article key={movement.id} className="flex justify-between gap-4 py-3 text-sm">
                          <div>
                            <p className="font-bold capitalize">{movement.movement_type.replace('_', ' ')} {movement.quantity} {movement.container_type}(s)</p>
                            <p className="text-xs text-slate-500">{movement.occurred_on} · {movement.counterparty}{movement.reference ? ` · ${movement.reference}` : ''}</p>
                          </div>
                          <span className="shrink-0 text-xs text-slate-500">KES {Number(movement.deposit_per_unit_ksh).toLocaleString('en-KE')} / unit</span>
                        </article>
                      ))}
                    </div>
                    <p className="mt-3 text-xs text-slate-500">Damage and write-off movements are recorded, but do not reduce the “out” balance automatically. Reconcile those against supplier agreements.</p>
                  </div>
                </section>
              </>
            )}
      </div>
    </main>
  );
}
