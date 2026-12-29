export interface CsvColumnDef<T> {
  key: string;
  label: string;
  getValue: (row: T) => string | number | boolean | null | undefined;
}

export interface ImportReport<T> {
  rows: T[];
  skipped: number;
  errors: string[];
}

function escapeCsvCell(val: unknown): string {
  const str = val === null || val === undefined ? '' : String(val);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r;]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function downloadCsv<T>(
  filename: string,
  columns: CsvColumnDef<T>[],
  rows: T[],
  delimiter: ',' | ';' = ','
): void {
  const header = columns.map((c) => escapeCsvCell(c.label)).join(delimiter);
  const body = rows.map((row) =>
    columns.map((c) => escapeCsvCell(c.getValue(row))).join(delimiter)
  );
  const content = '\uFEFF' + [header, ...body].join('\r\n');
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.json') ? filename : `${filename}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function detectDelimiter(headerLine: string): ',' | ';' {
  const commas = (headerLine.match(/,/g) || []).length;
  const semis = (headerLine.match(/;/g) || []).length;
  return semis > commas ? ';' : ',';
}

function splitCsvLine(line: string, delimiter: ',' | ';'): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function parseCsvRecords(rawText: string): Array<Record<string, string>> {
  const clean = rawText.replace(/^\uFEFF/, '').trim();
  if (!clean) return [];
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const delimiter = detectDelimiter(lines[0]);
  const headers = splitCsvLine(lines[0], delimiter).map((h) =>
    h.toLowerCase().replace(/\s+/g, '_').trim()
  );

  const records: Array<Record<string, string>> = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i], delimiter);
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) rec[h] = cells[idx] ?? '';
    });
    records.push(rec);
  }
  return records;
}

export function parseNumber(raw: string | undefined, fallback = 0): number {
  if (!raw) return fallback;
  const cleaned = raw.replace(/rp/gi, '').replace(/\s+/g, '').replace(',', '.').trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

export function parseBoolean(raw: string | undefined, fallback = false): boolean {
  if (!raw) return fallback;
  const v = raw.trim().toLowerCase();
  if (['1', 'true', 'ya', 'yes', 'aktif', 'on'].includes(v)) return true;
  if (['0', 'false', 'tidak', 'no', 'nonaktif', 'off'].includes(v)) return false;
  return fallback;
}

export function pickField(rec: Record<string, string>, keys: string[]): string {
  for (const k of keys) {
    const val = rec[k.toLowerCase()];
    if (val !== undefined && val.trim() !== '') return val.trim();
  }
  return '';
}

export function upsertByKeys<T extends { id: string }>(
  existing: T[],
  incoming: T[],
  matchers: Array<(row: T) => string | undefined>
): { merged: T[]; added: number; updated: number } {
  const result = [...existing];
  let added = 0;
  let updated = 0;

  for (const row of incoming) {
    const foundIdx = result.findIndex((ex) =>
      matchers.some((getKey) => {
        const a = getKey(ex);
        const b = getKey(row);
        return Boolean(a && b && a.toLowerCase() === b.toLowerCase());
      })
    );

    if (foundIdx >= 0) {
      result[foundIdx] = { ...result[foundIdx], ...row, id: result[foundIdx].id };
      updated += 1;
    } else {
      result.unshift(row);
      added += 1;
    }
  }

  return { merged: result, added, updated };
}
