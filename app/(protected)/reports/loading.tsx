export default function ReportsLoading() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Memuat laporan keuangan">
      {/* Page Header */}
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 shrink-0 rounded-xl bg-slate-200" />
        <div className="space-y-2 flex-1">
          <div className="h-6 w-72 max-w-full rounded-lg bg-slate-200" />
          <div className="h-4 w-96 max-w-full rounded bg-slate-200/80" />
          <div className="h-3 w-56 rounded bg-slate-100" />
        </div>
      </div>

      {/* Action Bar */}
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="h-4 w-80 max-w-full rounded bg-slate-200" />
        <div className="h-9 w-36 rounded-xl bg-slate-200" />
      </div>

      {/* 3 Main Balance Separation Cards */}
      <div className="space-y-3">
        <div className="space-y-1.5">
          <div className="h-5 w-64 rounded bg-slate-200" />
          <div className="h-3.5 w-80 max-w-full rounded bg-slate-200/80" />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="h-5 w-28 rounded-full bg-slate-200" />
                <div className="h-9 w-9 rounded-xl bg-slate-100" />
              </div>
              <div className="h-4 w-44 rounded bg-slate-200" />
              <div className="h-8 w-48 rounded bg-slate-200" />
              <div className="h-3 w-full rounded bg-slate-100" />
            </div>
          ))}
        </div>
      </div>

      {/* Chronological Cashflow Table Skeleton */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1.5">
            <div className="h-5 w-72 max-w-full rounded bg-slate-200" />
            <div className="h-3.5 w-56 rounded bg-slate-100" />
          </div>
          <div className="flex gap-2">
            <div className="h-9 w-28 rounded-xl bg-slate-200" />
            <div className="h-9 w-28 rounded-xl bg-slate-200" />
          </div>
        </div>

        {/* Filter Bar Skeleton */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
          <div className="h-9 rounded-xl bg-slate-100" />
          <div className="h-9 rounded-xl bg-slate-100" />
          <div className="h-9 rounded-xl bg-slate-100" />
          <div className="h-9 rounded-xl bg-slate-100" />
        </div>

        {/* Table Rows */}
        <div className="space-y-2.5">
          <div className="h-9 w-full rounded-lg bg-slate-100" />
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="h-11 w-full rounded-lg bg-slate-100/70" />
          ))}
        </div>
      </div>
    </div>
  );
}
