export default function DashboardLoading() {
  return (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Memuat dashboard">
      {/* Hero Banner Skeleton */}
      <div className="rounded-2xl border border-[#181a63]/15 bg-[#181a63]/10 p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <div className="h-5 w-28 rounded-full bg-[#181a63]/20" />
              <div className="h-4 w-32 rounded bg-[#181a63]/15" />
            </div>
            <div className="h-7 w-56 rounded-lg bg-[#181a63]/20" />
            <div className="h-4 w-72 max-w-full rounded bg-[#181a63]/15" />
          </div>
          <div className="h-9 w-44 rounded-xl bg-[#181a63]/15" />
        </div>
      </div>

      {/* Operational Task Cards Skeleton */}
      <div className="space-y-3">
        <div className="space-y-1.5">
          <div className="h-5 w-52 rounded bg-slate-200" />
          <div className="h-3.5 w-72 max-w-full rounded bg-slate-200/80" />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="h-3.5 w-28 rounded bg-slate-200" />
                <div className="h-4 w-4 rounded bg-slate-200" />
              </div>
              <div className="h-7 w-32 rounded bg-slate-200" />
              <div className="h-3 w-full rounded bg-slate-100" />
            </div>
          ))}
        </div>
      </div>

      {/* Wallet Cards Skeleton */}
      <div className="space-y-3">
        <div className="space-y-1.5">
          <div className="h-5 w-60 rounded bg-slate-200" />
          <div className="h-3.5 w-80 max-w-full rounded bg-slate-200/80" />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-2 flex-1">
                  <div className="h-5 w-24 rounded-full bg-slate-200" />
                  <div className="h-4 w-40 rounded bg-slate-200" />
                  <div className="h-3 w-full rounded bg-slate-100" />
                </div>
                <div className="h-10 w-10 rounded-xl bg-slate-200 shrink-0" />
              </div>
              <div className="border-t border-slate-100 pt-4 space-y-2">
                <div className="h-3 w-28 rounded bg-slate-200" />
                <div className="h-8 w-44 rounded bg-slate-200" />
              </div>
              <div className="border-t border-slate-100 pt-3 space-y-2">
                <div className="h-11 w-full rounded-lg bg-slate-100" />
                <div className="h-11 w-full rounded-lg bg-slate-100" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
