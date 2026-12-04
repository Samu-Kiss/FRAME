// Spreadsheet apps evaluate cells that start with these characters as
// formulas (CSV/formula injection, e.g. `=HYPERLINK(...)`). Prefixing a
// single quote makes Excel/Sheets/LibreOffice treat the cell as text.
const FORMULA_TRIGGER = /^[=+\-@\t\r]/

function escapeCell(value: unknown): string {
  let s = value == null ? "" : String(value)
  // Real numbers (e.g. -2) stay numeric; only text can smuggle a formula.
  if (typeof value !== "number" && FORMULA_TRIGGER.test(s)) s = `'${s}`
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map(escapeCell).join(",")]
  for (const row of rows) lines.push(row.map(escapeCell).join(","))
  return lines.join("\r\n") + "\r\n"
}
