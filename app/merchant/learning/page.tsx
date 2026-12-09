import Link from 'next/link';

const guides = [
  {
    title: 'Protect stock and reduce waste',
    points: [
      'Count high-value products at opening and closing; record the person who counted.',
      'Use first-in, first-out for dated stock and record breakages before adjusting quantities.',
      'Set a reorder point for fast movers and compare the count with completed sales.'
    ]
  },
  {
    title: 'Price with your real costs',
    points: [
      'Include purchase cost, payment fees, delivery costs, discounts and taxes in the calculation.',
      'Review margins after supplier price changes instead of relying on the shelf price alone.',
      'Use a manager approval and an audit note for discounts or price overrides.'
    ]
  },
  {
    title: 'Keep service moving at peak time',
    points: [
      'Assign clear roles for orders, payments, stock and handover before the rush starts.',
      'Confirm the order and expected wait time early; tell customers promptly if it changes.',
      'Use a short handover checklist when orders move between the bar, kitchen and rider.'
    ]
  },
  {
    title: 'Make alcohol handovers responsible',
    points: [
      'Follow local licensing hours and location restrictions for every sale.',
      'Check valid identification at pickup or delivery and record the required result.',
      'Refuse a handover when age, identity or customer safety cannot be confirmed; contact a manager.'
    ]
  },
  {
    title: 'De-escalate customer incidents',
    points: [
      'Keep a calm voice, give people space and avoid arguing or physical confrontation.',
      'Offer a clear next step and involve a manager or security early if anyone feels unsafe.',
      'Record the incident factually and contact emergency services when there is immediate danger.'
    ]
  }
];

export default function MerchantLearningPage() {
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-950 sm:px-8">
      <div className="mx-auto max-w-5xl space-y-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">Merchant learning</p>
            <h1 className="mt-2 text-3xl font-black">Practical bar operations guides</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-600">Short operating checklists for stock, pricing, service and responsible alcohol handover.</p>
          </div>
          <Link href="/merchant/business" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold">Business locations</Link>
        </header>
        <section className="grid gap-5 md:grid-cols-2">
          {guides.map((guide, index) => (
            <article key={guide.title} className="rounded-2xl border border-slate-200 bg-white p-6">
              <p className="text-xs font-black uppercase tracking-widest text-emerald-700">Guide {index + 1}</p>
              <h2 className="mt-2 text-xl font-black">{guide.title}</h2>
              <ul className="mt-4 list-disc space-y-2 pl-5 text-sm leading-6 text-slate-700">
                {guide.points.map(point => <li key={point}>{point}</li>)}
              </ul>
            </article>
          ))}
        </section>
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          These guides are general operating tips, not legal advice or a substitute for local licensing requirements and staff training.
        </p>
      </div>
    </main>
  );
}
