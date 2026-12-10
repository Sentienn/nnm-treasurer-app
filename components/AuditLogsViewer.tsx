"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Search,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  User,
  Database,
} from "lucide-react";
import { formatWibDateTime } from "@/lib/format";
import type { AuditLogRow, UserRole } from "@/lib/types";

interface AuditLogsViewerProps {
  logs: AuditLogRow[];
  actors: Array<{ id: string; full_name: string; username: string; role: UserRole }>;
  tableOptions: string[];
  filters: {
    table: string;
    action: string;
    actor: string;
    from: string;
    to: string;
  };
  currentPage: number;
  totalPages: number;
  totalCount: number;
  pageSize: number;
}

function formatDiffValue(val: unknown): string {
  if (val === undefined) return "—";
  if (val === null) return "null";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

function getDiffKeys(
  oldData: Record<string, unknown> | null,
  newData: Record<string, unknown> | null
): string[] {
  const keys = new Set<string>();
  if (oldData) Object.keys(oldData).forEach((k) => keys.add(k));
  if (newData) Object.keys(newData).forEach((k) => keys.add(k));
  return Array.from(keys);
}

export function AuditLogsViewer({
  logs,
  actors,
  tableOptions,
  filters,
  currentPage,
  totalPages,
  totalCount,
  pageSize,
}: AuditLogsViewerProps) {
  const router = useRouter();
  const [table, setTable] = useState(filters.table);
  const [action, setAction] = useState(filters.action);
  const [actor, setActor] = useState(filters.actor);
  const [from, setFrom] = useState(filters.from);
  const [to, setTo] = useState(filters.to);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  function buildUrl(nextPage: number, override?: Partial<typeof filters>): string {
    const f = {
      table: override?.table ?? table,
      action: override?.action ?? action,
      actor: override?.actor ?? actor,
      from: override?.from ?? from,
      to: override?.to ?? to,
    };
    const qs = new URLSearchParams();
    if (f.table) qs.set("table", f.table);
    if (f.action.trim()) qs.set("action", f.action.trim());
    if (f.actor) qs.set("actor", f.actor);
    if (f.from) qs.set("from", f.from);
    if (f.to) qs.set("to", f.to);
    if (nextPage > 1) qs.set("page", String(nextPage));
    const str = qs.toString();
    return str ? `/audit-logs?${str}` : "/audit-logs";
  }

  function handleFilterSubmit(e: React.FormEvent) {
    e.preventDefault();
    router.push(buildUrl(1));
  }

  function handleReset() {
    setTable("");
    setAction("");
    setActor("");
    setFrom("");
    setTo("");
    router.push("/audit-logs");
  }

  function toggleExpand(id: string) {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  const startItem = totalCount === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const endItem = Math.min(totalCount, currentPage * pageSize);

  return (
    <div className="space-y-5">
      {/* Filter Form */}
      <form
        onSubmit={handleFilterSubmit}
        className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm space-y-4"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Tabel</label>
            <select
              value={table}
              onChange={(e) => setTable(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
            >
              <option value="">Semua Tabel</option>
              {tableOptions.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Aksi</label>
            <input
              type="text"
              value={action}
              onChange={(e) => setAction(e.target.value)}
              placeholder="Contoh: APPROVE, VOID, EXIT..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Pengurus</label>
            <select
              value={actor}
              onChange={(e) => setActor(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
            >
              <option value="">Semua Pengurus</option>
              {actors.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.full_name} (@{a.username} · {a.role})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Dari Tanggal (WIB)
            </label>
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Sampai Tanggal (WIB)
            </label>
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <p className="text-xs text-slate-500">
            Menampilkan <strong>{startItem}</strong>–<strong>{endItem}</strong> dari{" "}
            <strong>{totalCount}</strong> catatan audit.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Search className="h-3.5 w-3.5" />
              Terapkan Filter
            </button>
          </div>
        </div>
      </form>

      {/* Logs List */}
      {logs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          Tidak ditemukan catatan audit yang sesuai dengan filter saat ini.
        </div>
      ) : (
        <div className="space-y-3">
          {logs.map((log) => {
            const diffKeys = getDiffKeys(log.old_data, log.new_data);
            const isExpanded = Boolean(expandedIds[log.id]);

            return (
              <div
                key={log.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-800 font-mono">
                        {log.action}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 font-mono">
                        <Database className="h-3 w-3 text-slate-500" />
                        {log.table_name}
                      </span>
                      {log.record_id && (
                        <span className="font-mono text-[11px] text-slate-400">
                          ID: {log.record_id.slice(0, 8)}…
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <User className="h-3.5 w-3.5 text-slate-400" />
                        <strong>{log.actor?.full_name ?? "Sistem"}</strong>
                        {log.actor && (
                          <span className="font-mono text-[11px] text-slate-400">
                            (@{log.actor.username} · {log.actor.role})
                          </span>
                        )}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {formatWibDateTime(log.created_at)}
                      </span>
                    </div>

                    {log.reason && (
                      <p className="text-xs text-slate-700">
                        <span className="font-semibold text-slate-500">Alasan/Catatan:</span>{" "}
                        {log.reason}
                      </p>
                    )}
                  </div>

                  {diffKeys.length > 0 && (
                    <button
                      type="button"
                      onClick={() => toggleExpand(log.id)}
                      className="inline-flex items-center gap-1 self-start rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 shrink-0"
                    >
                      {isExpanded ? (
                        <>
                          <ChevronUp className="h-3.5 w-3.5" />
                          Tutup Diff ({diffKeys.length})
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3.5 w-3.5" />
                          Lihat Diff ({diffKeys.length})
                        </>
                      )}
                    </button>
                  )}
                </div>

                {/* Expandable Old vs New Data Diff Table */}
                {isExpanded && diffKeys.length > 0 && (
                  <div className="overflow-x-auto rounded-xl border border-slate-200 bg-slate-50/70">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-100/80 text-left text-[11px] font-semibold uppercase text-slate-500">
                        <tr>
                          <th className="px-3 py-2">Field</th>
                          <th className="px-3 py-2">old_data</th>
                          <th className="px-3 py-2">new_data</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 font-mono text-[11px]">
                        {diffKeys.map((key) => {
                          const oldVal = log.old_data ? log.old_data[key] : undefined;
                          const newVal = log.new_data ? log.new_data[key] : undefined;
                          const oldStr = formatDiffValue(oldVal);
                          const newStr = formatDiffValue(newVal);
                          const changed = oldStr !== newStr;

                          return (
                            <tr key={key} className={changed ? "bg-amber-50/40" : "bg-white"}>
                              <td className="whitespace-nowrap px-3 py-1.5 font-semibold text-slate-800">
                                {key}
                              </td>
                              <td className="px-3 py-1.5 text-rose-700 break-all">{oldStr}</td>
                              <td className="px-3 py-1.5 text-emerald-700 break-all">{newStr}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination Controls */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => router.push(buildUrl(currentPage - 1))}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" />
            Sebelumnya
          </button>

          <span className="text-xs font-medium text-slate-600">
            Halaman <strong>{currentPage}</strong> dari <strong>{totalPages}</strong>
          </span>

          <button
            type="button"
            disabled={currentPage >= totalPages}
            onClick={() => router.push(buildUrl(currentPage + 1))}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            Berikutnya
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
