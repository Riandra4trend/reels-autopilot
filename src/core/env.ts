import fs from "node:fs";
import { paths } from "./paths";

const KEY = /^[A-Z][A-Z0-9_]*$/;

/** Nilai .env dengan kutip kalau perlu; kutip tunggal dulu karena dotenv tidak mengolah escape di dalamnya. */
function formatValue(value: string): string {
  if (/[\r\n]/.test(value)) throw new Error("Nilai .env tidak boleh berisi baris baru.");
  if (!/[\s#'"`\\]/.test(value)) return value;
  const quote = ["'", '"', "`"].find((mark) => !value.includes(mark));
  if (!quote) throw new Error("Nilai berisi semua jenis tanda kutip; isi langsung di file .env.");
  return `${quote}${value}${quote}`;
}

/**
 * Simpan KEY=nilai ke .env dan langsung pakai di proses ini. Baris KEY lama diganti, baris contoh "# KEY=" diaktifkan,
 * selain itu ditambahkan di akhir; baris lain tidak disentuh.
 */
export function setEnvValues(values: Record<string, string>, file: string = paths.env): void {
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text === "" ? [] : text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  const updates: Array<[string, string]> = [];
  for (const [key, raw] of Object.entries(values)) {
    if (!KEY.test(key)) throw new Error(`Nama variabel .env tidak valid: ${key}`);
    const value = raw.trim();
    const line = `${key}=${formatValue(value)}`;
    const active = lines.findIndex((entry) => new RegExp(`^\\s*${key}\\s*=`).test(entry));
    const index = active >= 0 ? active : lines.findIndex((entry) => new RegExp(`^\\s*#\\s*${key}\\s*=`).test(entry));
    if (index >= 0) lines[index] = line;
    else lines.push(line);
    updates.push([key, value]);
  }
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${lines.join(eol)}${eol}`, "utf8");
  fs.renameSync(tmp, file);
  for (const [key, value] of updates) process.env[key] = value;
}
