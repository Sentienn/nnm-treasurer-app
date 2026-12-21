export default function ExternalIncomeLoading() {
  return (
    <div
      className="space-y-6 animate-pulse"
      aria-busy="true"
      aria-label="Memuat pemasukan eksternal"
    >
      {/* Page Header */}
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 shrink-0 rounded-xl bg-emerald-100" />
        <div className="space-y-2 flex-1">
          <div className="h-6 w-60 max-w-full rounded-lg bg-slate-200" />
          <div className="h-4 w-96 max-w-full rounded bg-slate-200/80" />
        </div>
      </div>

      {/* Form Card Skeleton */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="h-5 w-52 rounded bg-slate-200" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="space-y-1.5">
              <div className="h-3.5 w-24 rounded bg-slate-200" />
              <div className="h-10 rounded-xl bg-slate-100" />
            </div>
          ))}
        </div>
      </div>

      {/* Income List Skeleton */}
      <div className="space-y-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="h-4 w-48 rounded bg-slate-200" />
              <div className="h-5 w-24 rounded-full bg-emerald-100" />
            </div>
            <div className="h-3.5 w-64 max-w-full rounded bg-slate-100" />
          </div>
        ))}
      </div>
    </div>
  );
}
