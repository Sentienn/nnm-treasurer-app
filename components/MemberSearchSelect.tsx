"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import type { MemberRow } from "@/lib/types";

interface MemberSearchSelectProps {
  members: MemberRow[];
  value: string;
  onChange: (memberId: string) => void;
  name?: string;
  required?: boolean;
  placeholder?: string;
}

export function MemberSearchSelect({
  members,
  value,
  onChange,
  name,
  required,
  placeholder = "Ketik nama atau NIM anggota...",
}: MemberSearchSelectProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const selectedMember = useMemo(
    () => members.find((m) => m.id === value) ?? null,
    [members, value]
  );

  const filteredMembers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return members;
    return members.filter((m) => {
      const nameMatch = m.full_name.toLowerCase().includes(q);
      const nimMatch = m.nim.toLowerCase().includes(q);
      const divMatch = (m.division?.name ?? "").toLowerCase().includes(q);
      return nameMatch || nimMatch || divMatch;
    });
  }, [members, query]);

  const safeHighlightIndex =
    filteredMembers.length > 0
      ? Math.min(highlightedIndex, filteredMembers.length - 1)
      : -1;

  useEffect(() => {
    if (!isOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setQuery("");
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [isOpen]);

  function selectMember(memberId: string) {
    onChange(memberId);
    setIsOpen(false);
    setQuery("");
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      setHighlightedIndex((prev) =>
        filteredMembers.length === 0 ? 0 : (prev + 1) % filteredMembers.length
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      setHighlightedIndex((prev) =>
        filteredMembers.length === 0
          ? 0
          : (prev - 1 + filteredMembers.length) % filteredMembers.length
      );
    } else if (e.key === "Enter" && isOpen) {
      e.preventDefault();
      if (safeHighlightIndex >= 0 && filteredMembers[safeHighlightIndex]) {
        selectMember(filteredMembers[safeHighlightIndex].id);
      }
    } else if (e.key === "Escape") {
      setIsOpen(false);
      setQuery("");
    }
  }

  const displayLabel = selectedMember
    ? `${selectedMember.full_name} (${selectedMember.nim}) — ${selectedMember.division?.name ?? "-"}`
    : "";

  return (
    <div ref={containerRef} className="relative">
      {name && <input type="hidden" name={name} value={value} required={required} />}

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-autocomplete="list"
          disabled={members.length === 0}
          value={isOpen ? query : displayLabel}
          placeholder={members.length === 0 ? "Belum ada anggota aktif" : placeholder}
          onFocus={() => {
            setIsOpen(true);
            setQuery("");
            setHighlightedIndex(0);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlightedIndex(0);
            if (!isOpen) setIsOpen(true);
          }}
          onKeyDown={handleKeyDown}
          className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-9 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
        />

        {isOpen && query ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label="Hapus pencarian anggota"
            onClick={() => {
              setQuery("");
              setHighlightedIndex(0);
              inputRef.current?.focus();
            }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            tabIndex={-1}
            disabled={members.length === 0}
            aria-label="Buka daftar anggota"
            onClick={() => {
              if (isOpen) {
                setIsOpen(false);
                setQuery("");
              } else {
                setIsOpen(true);
                setQuery("");
                setHighlightedIndex(0);
                inputRef.current?.focus();
              }
            }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-700"
          >
            <ChevronDown
              className={`h-4 w-4 transition-transform ${isOpen ? "rotate-180" : ""}`}
            />
          </button>
        )}
      </div>

      {isOpen && members.length > 0 && (
        <div
          role="listbox"
          className="absolute z-30 mt-1.5 max-h-60 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
        >
          <div className="sticky top-0 flex items-center justify-between border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500">
            <span>
              {query.trim()
                ? `${filteredMembers.length} cocok dari ${members.length} anggota`
                : `${members.length} anggota aktif (ketik nama/NIM)`}
            </span>
          </div>

          {filteredMembers.length === 0 ? (
            <div className="px-3 py-4 text-center text-xs text-slate-500">
              Tidak ditemukan anggota dengan kata kunci &ldquo;{query}&rdquo;.
            </div>
          ) : (
            filteredMembers.map((m, idx) => {
              const isSelected = m.id === value;
              const isHighlighted = idx === safeHighlightIndex;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onMouseDown={(e) => {
                    // Prevent input blur before selection registers
                    e.preventDefault();
                    selectMember(m.id);
                  }}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition ${
                    isHighlighted
                      ? "bg-indigo-50 text-indigo-950"
                      : isSelected
                        ? "bg-slate-50 text-slate-900"
                        : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900">{m.full_name}</p>
                    <p className="truncate text-[11px] text-slate-500">
                      <span className="font-mono">{m.nim}</span> · {m.division?.name ?? "-"}
                    </p>
                  </div>
                  {isSelected && <Check className="h-4 w-4 shrink-0 text-indigo-600" />}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
