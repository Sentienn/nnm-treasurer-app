export default function MembersLoading() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Memuat halaman anggota">
      {/* Page Header */}
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 shrink-0 rounded-xl bg-indigo-100" />
        <div className="space-y-2 flex-1">
          <div className="h-6 w-64 max-w-full rounded-lg bg-slate-200" />
          <div className="h-4 w-96 max-w-full rounded bg-slate-200/80" />
        </div>
      </div>

      {/* Summary & Action Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="h-6 w-20 rounded-full bg-slate-200" />
          <div className="h-6 w-20 rounded-full bg-emerald-100" />
          <div className="h-6 w-20 rounded-full bg-amber-100" />
        </div>
        <div className="flex gap-2">
          <div className="h-9 w-28 rounded-xl bg-slate-200" />
          <div className="h-9 w-36 rounded-xl bg-slate-200" />
        </div>
      </div>

      {/* Search & Filters */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="h-10 rounded-xl bg-white border border-slate-200" />
        <div className="h-10 rounded-xl bg-white border border-slate-200" />
        <div className="h-10 rounded-xl bg-white border border-slate-200" />
      </div>

      {/* Member Cards */}
      <div className="space-y-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-2.5"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <div className="h-4 w-40 rounded bg-slate-200" />
                <div className="h-5 w-20 rounded bg-slate-100" />
                <div className="h-5 w-14 rounded-full bg-emerald-100" />
              </div>
              <div className="h-8 w-24 rounded-lg bg-slate-100" />
            </div>
            <div className="h-3.5 w-44 rounded bg-slate-100" />
          </div>
        ))}
      </div>
    </div>
  );
}
