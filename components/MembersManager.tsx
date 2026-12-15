"use client";

import { useActionState, useMemo, useState } from "react";
import {
  UserPlus,
  Upload,
  Download,
  Pencil,
  Percent,
  UserMinus,
  Search,
  CheckCircle2,
  AlertCircle,
  X,
  Scale,
} from "lucide-react";
import {
  createMemberAction,
  bulkImportMembersAction,
  updateMemberAction,
  createMemberWaiverAction,
  processMemberExitAction,
  adjustExitSettlementAction,
} from "@/lib/actions/members";
import { downloadCsvFile } from "@/lib/csv";
import { calculateExitPreview } from "@/lib/fees";
import { formatRupiah, formatWibDateTime } from "@/lib/format";
import type {
  ActionResult,
  DivisionRow,
  FeeSettingsConfig,
  FineAndSettlementRow,
  MemberPaymentRow,
  MemberRow,
  MemberWaiverRow,
  UserRole,
  WaiverFeeType,
} from "@/lib/types";

interface MembersManagerProps {
  userRole: UserRole;
  userDivisionName: string | null;
  members: MemberRow[];
  divisions: DivisionRow[];
  waivers: MemberWaiverRow[];
  payments: MemberPaymentRow[];
  fines: FineAndSettlementRow[];
  settings: FeeSettingsConfig;
}

const FEE_LABELS: Record<WaiverFeeType, string> = {
  KAS_PLENO: "Kas Pleno",
  KAS_DIVISI: "Kas Divisi",
  SERAGAM: "Seragam",
};

interface ParsedImportRow {
  lineNumber: number;
  fullName: string;
  nim: string;
  rawDivision: string;
  divisionId: string | null;
  divisionName: string | null;
  status: "VALID" | "EXISTING" | "DUPLICATE_IN_FILE" | "INVALID";
  error?: string;
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function detectDelimiter(sampleLine: string): string {
  if (sampleLine.includes("\t")) return "\t";
  const semicolons = (sampleLine.match(/;/g) ?? []).length;
  const commas = (sampleLine.match(/,/g) ?? []).length;
  return semicolons > commas ? ";" : ",";
}

const NIM_REGEX = /^[a-zA-Z0-9._-]+$/;

export function MembersManager({
  userRole,
  userDivisionName,
  members,
  divisions,
  waivers,
  payments,
  fines,
  settings,
}: MembersManagerProps) {
  const isInti = userRole === "INTI";

  // Filters
  const [search, setSearch] = useState("");
  const [divisionFilter, setDivisionFilter] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "EXITED">("ALL");

  // Modals / active panels (INTI only)
  const [showAddForm, setShowAddForm] = useState(false);
  const [showImportForm, setShowImportForm] = useState(false);
  const [importText, setImportText] = useState("");
  const [importDefaultDivisionId, setImportDefaultDivisionId] = useState<string>("");
  const [isImporting, setIsImporting] = useState(false);
  const [importState, setImportState] = useState<ActionResult<unknown> | null>(null);
  const [editingMember, setEditingMember] = useState<MemberRow | null>(null);
  const [waiverMember, setWaiverMember] = useState<MemberRow | null>(null);
  const [exitMember, setExitMember] = useState<MemberRow | null>(null);
  const [exitMonth, setExitMonth] = useState<number>(1);
  const [adjustingSettlement, setAdjustingSettlement] = useState<{
    member: MemberRow;
    settlement: FineAndSettlementRow;
  } | null>(null);
  const [adjustMode, setAdjustMode] = useState<"ADJUST" | "WRITE_OFF">("ADJUST");

  // Server Action states
  const [createState, createAction, isCreating] = useActionState(createMemberAction, null);
  const [updateState, updateAction, isUpdating] = useActionState(updateMemberAction, null);
  const [waiverState, waiverAction, isSavingWaiver] = useActionState(
    createMemberWaiverAction,
    null
  );
  const [exitState, exitAction, isProcessingExit] = useActionState(
    processMemberExitAction,
    null
  );
  const [adjustState, adjustAction, isAdjusting] = useActionState(
    adjustExitSettlementAction,
    null
  );

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((m) => {
      if (divisionFilter !== "ALL" && m.division_id !== divisionFilter) return false;
      if (statusFilter !== "ALL" && m.status !== statusFilter) return false;
      if (q) {
        const matchName = m.full_name.toLowerCase().includes(q);
        const matchNim = m.nim.toLowerCase().includes(q);
        const matchDiv = (m.division?.name ?? "").toLowerCase().includes(q);
        if (!matchName && !matchNim && !matchDiv) return false;
      }
      return true;
    });
  }, [members, divisionFilter, statusFilter, search]);

  const waiversByMember = useMemo(() => {
    const map = new Map<string, MemberWaiverRow[]>();
    for (const w of waivers) {
      const list = map.get(w.member_id) ?? [];
      list.push(w);
      map.set(w.member_id, list);
    }
    return map;
  }, [waivers]);

  const exitSettlementByMember = useMemo(() => {
    const map = new Map<string, FineAndSettlementRow>();
    for (const f of fines) {
      if (f.type === "EXIT_SETTLEMENT" && !map.has(f.member_id)) {
        map.set(f.member_id, f);
      }
    }
    return map;
  }, [fines]);

  const exitPreview = useMemo(() => {
    if (!exitMember) return null;
    const divObj = divisions.find((d) => d.id === exitMember.division_id);
    return calculateExitPreview({
      memberId: exitMember.id,
      exitMonth,
      settings,
      waivers,
      payments,
      fines,
      divisionKasNominal: divObj?.kas_divisi_nominal ?? settings.kasDivisiNominal,
    });
  }, [exitMember, exitMonth, settings, waivers, payments, fines, divisions]);

  const activeCount = members.filter((m) => m.status === "ACTIVE").length;
  const exitedCount = members.filter((m) => m.status === "EXITED").length;

  const activeDivisions = useMemo(
    () => divisions.filter((d) => d.is_active),
    [divisions]
  );

  const parsedImportRows = useMemo<ParsedImportRow[]>(() => {
    const cleaned = importText.replace(/^\uFEFF/, "").trim();
    if (!cleaned) return [];

    const rawLines = cleaned
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (rawLines.length === 0) return [];

    const delimiter = detectDelimiter(rawLines[0]);
    const divByName = new Map(activeDivisions.map((d) => [d.name.trim().toLowerCase(), d]));
    const defaultDiv =
      activeDivisions.find((d) => d.id === importDefaultDivisionId) ?? null;
    const existingNims = new Set(members.map((m) => m.nim.trim().toLowerCase()));
    const seenInFile = new Set<string>();

    const rows: ParsedImportRow[] = [];

    rawLines.forEach((line, idx) => {
      const cols = splitDelimitedLine(line, delimiter);
      const c0 = (cols[0] ?? "").trim();
      const c1 = (cols[1] ?? "").trim();
      const c2 = (cols[2] ?? "").trim();

      // Skip header row automatically
      if (
        idx === 0 &&
        (c0.toLowerCase().includes("nama") || c1.toLowerCase() === "nim")
      ) {
        return;
      }

      const matchedDiv = c2 ? divByName.get(c2.toLowerCase()) ?? null : defaultDiv;
      let status: ParsedImportRow["status"] = "VALID";
      let error: string | undefined;

      if (c0.length < 2 || c0.length > 120) {
        status = "INVALID";
        error = "Nama minimal 2 karakter";
      } else if (c1.length < 3 || c1.length > 40 || !NIM_REGEX.test(c1)) {
        status = "INVALID";
        error = "Format NIM tidak valid";
      } else if (!matchedDiv) {
        status = "INVALID";
        error = c2
          ? `Divisi "${c2}" tidak ditemukan/nonaktif`
          : "Divisi kosong (pilih Divisi Default)";
      } else if (existingNims.has(c1.toLowerCase())) {
        status = "EXISTING";
        error = "NIM sudah terdaftar";
      } else if (seenInFile.has(c1.toLowerCase())) {
        status = "DUPLICATE_IN_FILE";
        error = "NIM duplikat di daftar impor";
      } else {
        seenInFile.add(c1.toLowerCase());
      }

      rows.push({
        lineNumber: idx + 1,
        fullName: c0,
        nim: c1,
        rawDivision: c2,
        divisionId: matchedDiv?.id ?? null,
        divisionName: matchedDiv?.name ?? null,
        status,
        error,
      });
    });

    return rows;
  }, [importText, activeDivisions, importDefaultDivisionId, members]);

  const validImportRows = useMemo(
    () => parsedImportRows.filter((r) => r.status === "VALID" && r.divisionId),
    [parsedImportRows]
  );

  function handleDownloadTemplate() {
    const sampleDiv1 = activeDivisions[0]?.name ?? "Acara";
    const sampleDiv2 = activeDivisions[1]?.name ?? sampleDiv1;
    downloadCsvFile(
      "template-impor-anggota.csv",
      ["Nama Lengkap", "NIM", "Divisi"],
      [
        ["Budi Santoso", "230101001", sampleDiv1],
        ["Siti Rahmawati", "230101002", sampleDiv2],
      ]
    );
  }

  async function handleImportFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportState(null);
    const text = await file.text();
    setImportText(text);
    e.target.value = "";
  }

  async function handleRunBulkImport() {
    if (validImportRows.length === 0) return;
    setImportState(null);
    setIsImporting(true);
    try {
      const payload = validImportRows.map((r) => ({
        fullName: r.fullName,
        nim: r.nim,
        divisionId: r.divisionId!,
      }));
      const res = await bulkImportMembersAction(payload);
      setImportState(res);
      if (res.success) {
        setImportText("");
        setShowImportForm(false);
      }
    } finally {
      setIsImporting(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Feedback Banners */}
      {[createState, importState, updateState, waiverState, exitState, adjustState].map((st, idx) =>
        st ? (
          <div
            key={idx}
            className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-sm ${
              st.success
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-rose-200 bg-rose-50 text-rose-900"
            }`}
          >
            {st.success ? (
              <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-rose-600" />
            )}
            <span>{st.success ? st.message : st.error}</span>
          </div>
        ) : null
      )}

      {/* Summary & Action Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full bg-slate-100 px-3 py-1 font-semibold text-slate-700">
            Total: {members.length}
          </span>
          <span className="rounded-full bg-emerald-100 px-3 py-1 font-semibold text-emerald-800">
            Aktif: {activeCount}
          </span>
          <span className="rounded-full bg-amber-100 px-3 py-1 font-semibold text-amber-800">
            Keluar: {exitedCount}
          </span>
          {!isInti && userDivisionName && (
            <span className="rounded-full bg-indigo-50 px-3 py-1 font-medium text-indigo-700">
              Mode Lihat Saja · Divisi {userDivisionName}
            </span>
          )}
        </div>

        {isInti && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowImportForm((prev) => !prev);
                setShowAddForm(false);
              }}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
            >
              <Upload className="h-4 w-4" />
              {showImportForm ? "Tutup Impor" : "Impor Massal"}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowAddForm((prev) => !prev);
                setShowImportForm(false);
              }}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 transition cursor-pointer"
            >
              <UserPlus className="h-4 w-4" />
              {showAddForm ? "Tutup Form Tambah" : "Tambah Anggota"}
            </button>
          </div>
        )}
      </div>

      {/* Bulk Import Members Panel (INTI only) */}
      {isInti && showImportForm && (
        <div className="rounded-2xl border border-indigo-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Impor Anggota Massal (CSV / Tempel dari Excel)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Format kolom: <strong>Nama Lengkap, NIM, Divisi</strong> (pemisah koma, titik koma,
                atau Tab dari Excel/Google Sheets). Maksimal 500 anggota per impor.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowImportForm(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh Template CSV
            </button>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100">
              <Upload className="h-3.5 w-3.5" />
              Unggah File CSV / TXT
              <input
                type="file"
                accept=".csv,.txt,text/csv,text/plain"
                onChange={handleImportFileChange}
                className="hidden"
              />
            </label>

            <div className="flex items-center gap-2 ml-auto">
              <label className="text-xs font-semibold text-slate-600">
                Divisi Default (opsional):
              </label>
              <select
                value={importDefaultDivisionId}
                onChange={(e) => setImportDefaultDivisionId(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
              >
                <option value="">Ikuti kolom Divisi di data</option>
                {activeDivisions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Tempel Data dari Excel / CSV
            </label>
            <textarea
              rows={5}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={`Nama Lengkap,NIM,Divisi\nBudi Santoso,230101001,${activeDivisions[0]?.name ?? "Acara"}\nSiti Rahmawati,230101002,${activeDivisions[1]?.name ?? activeDivisions[0]?.name ?? "Humas"}`}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          {parsedImportRows.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 font-semibold text-emerald-800">
                    Siap Impor: {validImportRows.length}
                  </span>
                  <span className="rounded-full bg-amber-100 px-2.5 py-0.5 font-semibold text-amber-800">
                    Dilewati (Duplikat/Terdaftar):{" "}
                    {
                      parsedImportRows.filter(
                        (r) => r.status === "EXISTING" || r.status === "DUPLICATE_IN_FILE"
                      ).length
                    }
                  </span>
                  <span className="rounded-full bg-rose-100 px-2.5 py-0.5 font-semibold text-rose-800">
                    Tidak Valid: {parsedImportRows.filter((r) => r.status === "INVALID").length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setImportText("")}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800"
                >
                  Bersihkan
                </button>
              </div>

              <div className="max-h-56 overflow-auto rounded-xl border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500 sticky top-0">
                    <tr>
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">Nama Lengkap</th>
                      <th className="px-3 py-2">NIM</th>
                      <th className="px-3 py-2">Divisi</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {parsedImportRows.map((row) => (
                      <tr key={row.lineNumber}>
                        <td className="px-3 py-1.5 text-slate-400 font-mono">{row.lineNumber}</td>
                        <td className="px-3 py-1.5 font-medium text-slate-900">
                          {row.fullName || "-"}
                        </td>
                        <td className="px-3 py-1.5 font-mono text-slate-700">{row.nim || "-"}</td>
                        <td className="px-3 py-1.5 text-slate-700">
                          {row.divisionName ?? (row.rawDivision || "-")}
                        </td>
                        <td className="px-3 py-1.5">
                          {row.status === "VALID" ? (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                              Siap Impor
                            </span>
                          ) : row.status === "INVALID" ? (
                            <span className="text-[11px] font-medium text-rose-700">
                              {row.error}
                            </span>
                          ) : (
                            <span className="text-[11px] font-medium text-amber-700">
                              {row.error}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={isImporting || validImportRows.length === 0}
                  onClick={handleRunBulkImport}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 transition cursor-pointer"
                >
                  <Upload className="h-4 w-4" />
                  {isImporting
                    ? "Mengimpor..."
                    : `Impor ${validImportRows.length} Anggota Valid`}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Add Member Form (INTI only) */}
      {isInti && showAddForm && (
        <form
          action={createAction}
          className="rounded-2xl border border-indigo-200 bg-white p-5 shadow-sm space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900">Tambah Anggota Baru</h2>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nama Lengkap *
              </label>
              <input
                name="fullName"
                type="text"
                required
                placeholder="Contoh: Budi Santoso"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                NIM (Unik) *
              </label>
              <input
                name="nim"
                type="text"
                required
                placeholder="Contoh: 230101001"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Divisi *
              </label>
              <select
                name="divisionId"
                required
                defaultValue=""
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                <option value="" disabled>
                  Pilih Divisi
                </option>
                {divisions
                  .filter((d) => d.is_active)
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isCreating}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 transition"
            >
              {isCreating ? "Menyimpan..." : "Simpan Anggota"}
            </button>
          </div>
        </form>
      )}

      {/* Search & Filters */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama atau NIM..."
            className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
          />
        </div>

        {isInti && (
          <select
            value={divisionFilter}
            onChange={(e) => setDivisionFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
          >
            <option value="ALL">Semua Divisi</option>
            {divisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        )}

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as "ALL" | "ACTIVE" | "EXITED")}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
        >
          <option value="ALL">Semua Status</option>
          <option value="ACTIVE">Aktif (ACTIVE)</option>
          <option value="EXITED">Keluar (EXITED)</option>
        </select>
      </div>

      {/* Member Cards */}
      {filteredMembers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          Tidak ada data anggota yang sesuai dengan filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {filteredMembers.map((member) => {
            const memberWaivers = waiversByMember.get(member.id) ?? [];
            const exitSettlement = exitSettlementByMember.get(member.id);

            return (
              <div
                key={member.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{member.full_name}</h3>
                      <span className="font-mono text-xs text-slate-500 bg-slate-100 rounded-md px-2 py-0.5">
                        {member.nim}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          member.status === "ACTIVE"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {member.status}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Divisi: <span className="font-medium text-slate-700">{member.division?.name ?? "-"}</span>
                      {member.exited_at && (
                        <> · Keluar pada {formatWibDateTime(member.exited_at)}</>
                      )}
                    </p>
                  </div>

                  {isInti && member.status === "ACTIVE" && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingMember(member)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setWaiverMember(member)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                      >
                        <Percent className="h-3.5 w-3.5" />
                        Keringanan
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setExitMember(member);
                          setExitMonth(1);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
                      >
                        <UserMinus className="h-3.5 w-3.5" />
                        Proses Keluar
                      </button>
                    </div>
                  )}
                </div>

                {/* Active Waivers */}
                {memberWaivers.length > 0 && (
                  <div className="rounded-xl bg-indigo-50/70 border border-indigo-100 p-2.5 space-y-1">
                    <p className="text-[11px] font-semibold text-indigo-800">
                      Keringanan Iuran ({memberWaivers.length})
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {memberWaivers.map((w) => (
                        <span
                          key={w.id}
                          className="inline-flex items-center gap-1 rounded-lg bg-white border border-indigo-200 px-2 py-0.5 text-[11px] text-slate-700"
                          title={w.reason ?? undefined}
                        >
                          <span className="font-semibold text-indigo-700">
                            {FEE_LABELS[w.fee_type]}
                          </span>
                          <span>{formatRupiah(w.reduced_amount)}</span>
                          <span className="text-slate-400">
                            (mulai Bln {w.effective_from_month})
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Exit Settlement Badge & INTI Adjust/Write-Off */}
                {exitSettlement && (
                  <div className="rounded-xl bg-amber-50/80 border border-amber-200 p-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-amber-900">
                          Tagihan Exit Settlement
                        </span>
                        <span className="rounded-full bg-white border border-amber-300 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                          {exitSettlement.status}
                        </span>
                      </div>
                      <p className="text-xs text-amber-900/90 font-mono">
                        Tagihan: {formatRupiah(exitSettlement.adjusted_amount)} · Terbayar:{" "}
                        {formatRupiah(exitSettlement.paid_amount)} · Sisa:{" "}
                        <strong>
                          {formatRupiah(
                            Math.max(0, exitSettlement.adjusted_amount - exitSettlement.paid_amount)
                          )}
                        </strong>
                      </p>
                      {exitSettlement.notes && (
                        <p className="text-[11px] text-amber-800/80">{exitSettlement.notes}</p>
                      )}
                    </div>

                    {isInti &&
                      (exitSettlement.status === "UNPAID" ||
                        exitSettlement.status === "PARTIAL") && (
                        <button
                          type="button"
                          onClick={() => {
                            setAdjustMode("ADJUST");
                            setAdjustingSettlement({ member, settlement: exitSettlement });
                          }}
                          className="inline-flex items-center gap-1.5 self-start sm:self-center rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                        >
                          <Scale className="h-3.5 w-3.5" />
                          Sesuaikan / Write-off
                        </button>
                      )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal: Edit Member */}
      {isInti && editingMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            action={async (fd) => {
              await updateAction(fd);
              setEditingMember(null);
            }}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Edit Data Anggota</h3>
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input type="hidden" name="memberId" value={editingMember.id} />

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nama Lengkap *
                </label>
                <input
                  name="fullName"
                  type="text"
                  required
                  defaultValue={editingMember.full_name}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">NIM *</label>
                <input
                  name="nim"
                  type="text"
                  required
                  defaultValue={editingMember.nim}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Divisi *
                </label>
                <select
                  name="divisionId"
                  required
                  defaultValue={editingMember.division_id}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {divisions
                    .filter((d) => d.is_active)
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isUpdating}
                className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {isUpdating ? "Menyimpan..." : "Simpan Perubahan"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Add Waiver */}
      {isInti && waiverMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            action={async (fd) => {
              await waiverAction(fd);
              setWaiverMember(null);
            }}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Tetapkan Keringanan Iuran</h3>
                <p className="text-xs text-slate-500">
                  {waiverMember.full_name} ({waiverMember.nim})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWaiverMember(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input type="hidden" name="memberId" value={waiverMember.id} />

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Jenis Iuran *
                </label>
                <select
                  name="feeType"
                  required
                  defaultValue="KAS_PLENO"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="KAS_PLENO">
                    Kas Pleno (Normal: {formatRupiah(settings.kasPlenoNominal)})
                  </option>
                  <option value="KAS_DIVISI">
                    Kas Divisi (Normal: {formatRupiah(settings.kasDivisiNominal)})
                  </option>
                  <option value="SERAGAM">
                    Seragam (Normal: {formatRupiah(settings.seragamNominal)})
                  </option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Tarif Baru (Rp) *
                  </label>
                  <input
                    name="reducedAmount"
                    type="number"
                    min={0}
                    step={1}
                    required
                    placeholder="0"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Mulai Bulan *
                  </label>
                  <select
                    name="effectiveFromMonth"
                    required
                    defaultValue="1"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {Array.from({ length: settings.periodMonths }, (_, i) => i + 1).map((m) => (
                      <option key={m} value={m}>
                        Bulan {m}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Alasan Keringanan *
                </label>
                <textarea
                  name="reason"
                  rows={2}
                  required
                  placeholder="Contoh: Keringanan biaya disetujui rapat inti"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setWaiverMember(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isSavingWaiver}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {isSavingWaiver ? "Menyimpan..." : "Simpan Keringanan"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Process Member Exit (with Live Preview) */}
      {isInti && exitMember && exitPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            action={async (fd) => {
              await exitAction(fd);
              setExitMember(null);
            }}
            className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-rose-800">
                  Proses Anggota Keluar (Exit Settlement)
                </h3>
                <p className="text-xs text-slate-500">
                  {exitMember.full_name} ({exitMember.nim}) · {exitMember.division?.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExitMember(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input type="hidden" name="memberId" value={exitMember.id} />

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Bulan Efektif Keluar (dari periode {settings.periodMonths} bulan) *
              </label>
              <select
                name="exitMonth"
                value={exitMonth}
                onChange={(e) => setExitMonth(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                {Array.from({ length: settings.periodMonths }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>
                    Bulan {m}
                  </option>
                ))}
              </select>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
              <p className="font-bold text-slate-900">Pratinjau Rincian Tagihan Tunggal</p>
              <div className="flex justify-between">
                <span className="text-slate-600">
                  Tunggakan Kas Pleno (Bln 1–{exitPreview.exitMonth})
                </span>
                <span className="font-mono font-semibold text-slate-900">
                  {formatRupiah(exitPreview.kasPlenoArrears)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">
                  Tunggakan Kas Divisi (Bln 1–{exitPreview.exitMonth})
                </span>
                <span className="font-mono font-semibold text-slate-900">
                  {formatRupiah(exitPreview.kasDivisiArrears)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">
                  Percepatan Wajib Kas Pleno (
                  {exitPreview.exitMonth < exitPreview.periodMonths
                    ? `Bln ${exitPreview.exitMonth + 1}–${exitPreview.periodMonths}`
                    : "Tidak ada"}
                  )
                </span>
                <span className="font-mono font-semibold text-slate-900">
                  {formatRupiah(exitPreview.kasPlenoAccelerated)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Sisa Kekurangan Seragam</span>
                <span className="font-mono font-semibold text-slate-900">
                  {formatRupiah(exitPreview.seragamRemaining)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">
                  Denda / Piutang Lama Belum Lunas ({exitPreview.mergedFinesCount} item)
                </span>
                <span className="font-mono font-semibold text-slate-900">
                  {formatRupiah(exitPreview.unpaidFinesTotal)}
                </span>
              </div>
              <div className="border-t border-slate-200 pt-2 flex justify-between text-sm font-bold text-rose-700">
                <span>Total Tagihan EXIT_SETTLEMENT</span>
                <span className="font-mono">{formatRupiah(exitPreview.grandTotal)}</span>
              </div>
            </div>

            <p className="text-xs text-slate-500">
              Status anggota akan berubah menjadi <strong>EXITED</strong>, tagihan rutin baru
              dihentikan, dan denda lama yang masih terbuka akan digabung ke 1 tagihan tunggal ini.
            </p>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setExitMember(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isProcessingExit}
                className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {isProcessingExit ? "Memproses..." : "Konfirmasi Anggota Keluar"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Adjust / Write-Off Exit Settlement */}
      {isInti && adjustingSettlement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            action={async (fd) => {
              await adjustAction(fd);
              setAdjustingSettlement(null);
            }}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Penyesuaian / Write-Off Exit Settlement
                </h3>
                <p className="text-xs text-slate-500">
                  {adjustingSettlement.member.full_name} · Terbayar:{" "}
                  {formatRupiah(adjustingSettlement.settlement.paid_amount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustingSettlement(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <input
              type="hidden"
              name="settlementId"
              value={adjustingSettlement.settlement.id}
            />

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tindakan *
                </label>
                <select
                  name="mode"
                  value={adjustMode}
                  onChange={(e) => setAdjustMode(e.target.value as "ADJUST" | "WRITE_OFF")}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="ADJUST">Sesuaikan Nominal Tagihan</option>
                  <option value="WRITE_OFF">Write-Off (Hapus Sisa Tagihan)</option>
                </select>
              </div>

              {adjustMode === "ADJUST" && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Nominal Tagihan Baru (min.{" "}
                    {formatRupiah(adjustingSettlement.settlement.paid_amount)}) *
                  </label>
                  <input
                    name="adjustedAmount"
                    type="number"
                    min={adjustingSettlement.settlement.paid_amount}
                    step={1}
                    required
                    defaultValue={adjustingSettlement.settlement.adjusted_amount}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Alasan Penyesuaian / Write-Off *
                </label>
                <textarea
                  name="reason"
                  rows={2}
                  required
                  placeholder="Contoh: Keputusan rapat pengurus inti"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjustingSettlement(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isAdjusting}
                className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {isAdjusting ? "Menyimpan..." : "Simpan Keputusan"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
