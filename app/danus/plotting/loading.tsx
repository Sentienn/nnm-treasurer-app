export default function PublicDanusPlottingLoading() {
  return (
    <div
      className="min-h-screen bg-slate-50 animate-pulse"
      aria-busy="true"
      aria-label="Memuat halaman plotting jadwal Danus"
    >
      {/* Header */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-amber-100" />
            <div className="space-y-1.5">
              <div className="h-5 w-52 rounded bg-slate-200" />
              <div className="h-3.5 w-64 max-w-full rounded bg-slate-100" />
            </div>
          </div>
          <div className="h-8 w-28 rounded-xl bg-slate-100" />
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6 space-y-6">
        {/* 5 Day Quota Cards */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <div className="h-4 w-16 rounded bg-amber-100" />
                <div className="h-5 w-14 rounded-full bg-slate-100" />
              </div>
              <div className="h-4 w-28 rounded bg-slate-200" />
              <div className="h-3 w-24 rounded bg-slate-100" />
            </div>
          ))}
        </div>

        {/* Form Card */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="h-5 w-56 rounded bg-slate-200" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-11 rounded-xl bg-slate-100" />
            ))}
          </div>
          <div className="h-10 w-44 rounded-xl bg-slate-200" />
        </div>

        {/* Directory Card */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
          <div className="h-5 w-48 rounded bg-slate-200" />
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-11 w-full rounded-xl bg-slate-100/80" />
          ))}
        </div>
      </main>
    </div>
  );
}
