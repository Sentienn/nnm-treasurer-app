export default function CashLoading() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Memuat halaman kas rutin">
      {/* Page Header */}
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 shrink-0 rounded-xl bg-emerald-100" />
        <div className="space-y-2 flex-1">
          <div className="h-6 w-64 max-w-full rounded-lg bg-slate-200" />
          <div className="h-4 w-96 max-w-full rounded bg-slate-200/80" />
        </div>
      </div>

      {/* Payment Form Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="h-5 w-72 max-w-full rounded bg-slate-200" />
          <div className="h-12 w-44 rounded-xl bg-slate-200" />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="space-y-1.5">
              <div className="h-3.5 w-24 rounded bg-slate-200" />
              <div className="h-10 w-full rounded-xl bg-slate-100" />
            </div>
          ))}
          <div className="sm:col-span-2 lg:col-span-3 space-y-1.5">
            <div className="h-3.5 w-32 rounded bg-slate-200" />
            <div className="h-10 w-full rounded-xl bg-slate-100" />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
          <div className="h-4 w-56 rounded bg-slate-200" />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {Array.from({ length: 7 }).map((_, i) => (
              <div key={i} className="h-16 rounded-xl border border-slate-200 bg-white" />
            ))}
          </div>
        </div>
      </div>

      {/* Tabs & Matrix Table Skeleton */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="h-10 w-80 max-w-full rounded-xl bg-slate-200" />
          <div className="flex gap-2">
            <div className="h-10 w-52 rounded-xl bg-slate-200" />
            <div className="h-10 w-36 rounded-xl bg-slate-200" />
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
          <div className="h-8 w-full rounded-lg bg-slate-100" />
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-11 w-full rounded-lg bg-slate-100/70" />
          ))}
        </div>
      </div>
    </div>
  );
}
