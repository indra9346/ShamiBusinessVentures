/*
 * Where an admin export goes first (14 Dec 2026): while the admin panel is open, downloadCSV hands the table to the
 * export dialog (filters, template, format) instead of saving it at once. Customer and partner pages have no dialog,
 * so their downloads save straight away as before.
 */
import type { Cell } from "./export-template";

/** note: what the list's own filters were, shown in the dialog and the XLSX's "About this file" (15 Dec 2026). */
export type ExportRequest = { filename: string; headers: string[]; rows: Cell[][]; note?: string | undefined };
type Host = (request: ExportRequest) => void;

let host: Host | null = null;

/** The admin layout's export dialog registers here while it is on screen. Returns the unregister function. */
export function registerExportHost(next: Host) {
  host = next;
  return () => { if (host === next) host = null; };
}

/** True when the table went to the export dialog (the dialog downloads it later). */
export function sendToExportHost(request: ExportRequest): boolean {
  if (!host) return false;
  host(request);
  return true;
}
