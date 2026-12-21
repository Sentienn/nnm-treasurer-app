"use client";

import { useMemo, useState } from "react";
import { Download, Upload, X } from "lucide-react";
import { bulkImportMembersAction } from "@/lib/actions/members";
import { downloadCsvFile } from "@/lib/csv";
import type { ActionResult, DivisionRow, MemberRow } from "@/lib/types";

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

interface BulkImportPanelProps {
  members: MemberRow[];
  activeDivisions: DivisionRow[];
  onClose: () => void;
  onResult: (res: ActionResult<unknown> | null) => void;
}

export function BulkImportPanel({
  members,
  activeDivisions,
  onClose,
  onResult,
}: BulkImportPanelProps) {
  const [importText, setImportText] = useState("");
  const [importDefaultDivisionId, setImportDefaultDivisionId] = useState<string>("");
  const [isImporting, setIsImporting] = useState(false);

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
    onResult(null);
    const text = await file.text();
    setImportText(text);
    e.target.value = "";
  }

  async function handleRunBulkImport() {
    if (validImportRows.length === 0) return;
    onResult(null);
    setIsImporting(true);
    try {
      const payload = validImportRows.map((r) => ({
        fullName: r.fullName,
        nim: r.nim,
        divisionId: r.divisionId!,
      }));
      const res = await bulkImportMembersAction(payload);
      onResult(res);
      if (res.success) {
        setImportText("");
        onClose();
      }
    } finally {
      setIsImporting(false);
    }
  }

  return (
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
          onClick={onClose}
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
  );
}
