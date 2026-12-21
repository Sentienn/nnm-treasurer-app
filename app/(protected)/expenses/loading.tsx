export default function ExpensesLoading() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Memuat halaman pengeluaran RAB">
      {/* Page Header */}
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 shrink-0 rounded-xl bg-indigo-100" />
        <div className="space-y-2 flex-1">
          <div className="h-6 w-80 max-w-full rounded-lg bg-slate-200" />
          <div className="h-4 w-96 max-w-full rounded bg-slate-200/80" />
        </div>
      </div>

      {/* RAB Summary Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="h-4 w-32 rounded bg-slate-200" />
              <div className="h-5 w-16 rounded-full bg-slate-200" />
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-100" />
            <div className="flex justify-between">
              <div className="h-3.5 w-24 rounded bg-slate-200" />
              <div className="h-3.5 w-24 rounded bg-slate-200" />
            </div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="h-10 w-96 max-w-full rounded-xl bg-slate-200" />

      {/* Main Content Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="h-5 w-60 rounded bg-slate-200" />
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2"
            >
              <div className="flex items-center justify-between">
                <div className="h-4 w-52 rounded bg-slate-200" />
                <div className="h-6 w-24 rounded-full bg-slate-200" />
              </div>
              <div className="h-3.5 w-72 max-w-full rounded bg-slate-100" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
