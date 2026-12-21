export default function SettlementsLoading() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Memuat halaman setoran">
      {/* Page Header */}
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 shrink-0 rounded-xl bg-amber-100" />
        <div className="space-y-2 flex-1">
          <div className="h-6 w-72 max-w-full rounded-lg bg-slate-200" />
          <div className="h-4 w-96 max-w-full rounded bg-slate-200/80" />
        </div>
      </div>

      {/* Info Banner */}
      <div className="h-16 w-full rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" />

      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-2.5"
          >
            <div className="h-3.5 w-28 rounded bg-slate-200" />
            <div className="h-7 w-36 rounded bg-slate-200" />
            <div className="h-3 w-44 rounded bg-slate-100" />
          </div>
        ))}
      </div>

      {/* Batch List Skeleton */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <div className="h-5 w-48 rounded bg-slate-200" />
          <div className="h-8 w-28 rounded-xl bg-slate-100" />
        </div>
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="h-4 w-48 rounded bg-slate-200" />
              <div className="h-5 w-24 rounded-full bg-slate-200" />
            </div>
            <div className="h-3.5 w-64 max-w-full rounded bg-slate-100" />
          </div>
        ))}
      </div>
    </div>
  );
}
