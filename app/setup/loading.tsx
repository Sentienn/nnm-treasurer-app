export default function SetupLoading() {
  return (
    <main
      className="flex min-h-screen flex-col items-center justify-center bg-akiba-canvas px-4 py-10 animate-pulse"
      aria-busy="true"
      aria-label="Memuat halaman inisialisasi"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border-2 border-[#181a63]/15 bg-white shadow-sm">
        <div className="h-2 w-full bg-slate-200" />
        <div className="p-6 sm:p-8 space-y-5">
          <div className="flex flex-col items-center space-y-2.5">
            <div className="h-12 w-12 rounded-2xl bg-slate-200" />
            <div className="h-4 w-44 rounded-full bg-slate-100" />
            <div className="h-6 w-48 rounded-lg bg-slate-200" />
            <div className="h-4 w-64 rounded bg-slate-100" />
          </div>
          <div className="space-y-3">
            <div className="h-10 w-full rounded-xl bg-slate-100" />
            <div className="h-10 w-full rounded-xl bg-slate-100" />
            <div className="h-10 w-full rounded-xl bg-slate-100" />
            <div className="h-11 w-full rounded-xl bg-slate-200" />
          </div>
        </div>
      </div>
    </main>
  );
}
