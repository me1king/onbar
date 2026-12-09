import Link from 'next/link';

const updates = [
  {
    audience: 'For merchants',
    title: 'Supplier ordering and delivery tracking',
    description: 'Create purchase requests, compare supplier quotes, record accepted orders, deliveries, and invoice references.'
  },
  {
    audience: 'For merchants',
    title: 'Events and customer groups',
    description: 'Promote bar events and reach customer groups only when customers have opted in to marketing updates.'
  },
  {
    audience: 'For merchants',
    title: 'Day-to-day business tools',
    description: 'Track operating expenses, staff shifts, stock costs, low-stock reminders, and returnable crates and bottles.'
  },
  {
    audience: 'For customers',
    title: 'Shared M-Pesa bills',
    description: 'A single order can be paid by several people through a shareable link. Each contribution is verified before the order is released.'
  }
];

export default function UpdatesPage() {
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-12 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-4xl">
        <Link href="/" className="text-sm font-bold text-emerald-800 underline underline-offset-4">Back to Online Bar</Link>
        <header className="mt-8 max-w-2xl">
          <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Product updates</p>
          <h1 className="mt-3 text-4xl font-black tracking-tight sm:text-5xl">What&apos;s new at Online Bar</h1>
          <p className="mt-4 text-base leading-7 text-slate-600">We are rolling out tools that make ordering easier for customers and everyday operations simpler for merchants.</p>
        </header>

        <section className="mt-8 grid gap-4 sm:grid-cols-2">
          {updates.map(update => (
            <article key={update.title} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <p className="text-[10px] font-black uppercase tracking-[0.16em] text-emerald-700">{update.audience}</p>
              <h2 className="mt-3 text-xl font-black">{update.title}</h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">{update.description}</p>
            </article>
          ))}
        </section>

        <aside className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm leading-6 text-amber-950">
          Availability depends on merchant setup and staged rollout. Shared M-Pesa bills require a configured Daraja account and database setup; split-payment refunds are not automated yet. Bookkeeping exports are not eTIMS-certified or tax submissions.
        </aside>
      </div>
    </main>
  );
}
