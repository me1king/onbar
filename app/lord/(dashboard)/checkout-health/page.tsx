import { Activity } from 'lucide-react';
import ConnectionDiagnostics from '@/components/admin/ConnectionDiagnostics';

export default function CheckoutHealthPage() {
  return (
    <main className="min-h-screen space-y-8 bg-slate-50 p-4 text-left sm:p-6 lg:p-8">
      <header className="border-b border-slate-200 pb-6">
        <div className="mb-2 flex items-center gap-2 text-primary">
          <Activity size={17} aria-hidden="true" />
          <span className="text-[10px] font-black uppercase tracking-[0.25em]">Live checkout status</span>
        </div>
        <h1 className="text-3xl font-black uppercase tracking-tight text-slate-900">Checkout &amp; payment health</h1>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">
          See whether customers can create orders, which provider handles new payments, what is blocking checkout, and the latest verified online payment.
        </p>
      </header>
      <ConnectionDiagnostics />
    </main>
  );
}
