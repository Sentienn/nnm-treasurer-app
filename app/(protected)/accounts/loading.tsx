export default function AccountsLoading() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Memuat master akun kas">
      {/* Page Header */}
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 shrink-0 rounded-xl bg-indigo-100" />
        <div className="space-y-2 flex-1">
          <div className="h-6 w-52 max-w-full rounded-lg bg-slate-200" />
          <div className="h-4 w-96 max-w-full rounded bg-slate-200/80" />
        </div>
      </div>

      {/* Wallet Group Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="h-5 w-28 rounded-full bg-slate-200" />
              <div className="h-4 w-16 rounded bg-slate-100" />
            </div>
            <div className="h-7 w-40 rounded bg-slate-200" />
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="h-10 w-full rounded-xl bg-slate-100/80" />
              <div className="h-10 w-full rounded-xl bg-slate-100/80" />
            </div>
          </div>
        ))}
      </div>

      {/* Form & List */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="h-5 w-48 rounded bg-slate-200" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-10 rounded-xl bg-slate-100" />
          ))}
        </div>
      </div>
    </div>
  );
}
