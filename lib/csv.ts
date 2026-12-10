export type CsvCell = string | number | boolean | null | undefined;

function escapeCsvCell(value: CsvCell): string {
  if (value === null || value === undefined) {
    return "";
  }
  const str = String(value);
  const needsQuotes = /[",\r\n]/.test(str);
  const escaped = str.replace(/"/g, '""');
  return needsQuotes ? `"${escaped}"` : escaped;
}

/**
 * Builds a UTF-8 CSV string prefixed with BOM (\uFEFF) so Windows Excel
 * reads UTF-8 characters and columns cleanly without mojibake.
 */
export function buildCsvContent(headers: string[], rows: CsvCell[][]): string {
  const headerLine = headers.map((h) => escapeCsvCell(h)).join(",");
  const dataLines = rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(","));
  return "\uFEFF" + [headerLine, ...dataLines].join("\r\n");
}

/**
 * Triggers a client-side browser download of a UTF-8 BOM CSV file.
 */
export function downloadCsvFile(filename: string, headers: string[], rows: CsvCell[][]): void {
  const csv = buildCsvContent(headers, rows);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
