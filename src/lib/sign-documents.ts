/*
 * Online signatures from channel partners and staff (3 Dec 2026; owner: "Integrate this for getting signatures from
 * channel partners and staff online", with a SignuDoc ad). Head office sends a document from Admin > Documents to sign;
 * the partner or employee reads it in their own panel, draws their signature with a finger and signs; head office sees
 * who signed what and when and downloads the signed PDF with its certificate. The rules live in the database
 * (20261203180000_online_signatures.sql); this file holds what the pages share. No app imports, so the tests load it.
 */
import { istDateTime } from "./delivery-notes.ts";

export type SignerKind = "partner" | "staff";
export type SignStatus = "sent" | "signed" | "declined" | "cancelled";
export type SignKind = "partner_agreement" | "appointment_letter" | "handover_sheet" | "code_of_conduct" | "other";

export type SignDocument = {
  id: string;
  doc_no: string;
  kind: string;
  title: string;
  body: string;
  attachment_path: string | null;
  attachment_name: string | null;
  attachment_sha256: string | null;
  content_sha256: string;
  signer_kind: string;
  partner_id: string | null;
  employee_id: string | null;
  signer_name: string;
  signer_role: string;
  godown_name: string;
  due_on: string | null;
  status: string;
  sent_by_name: string;
  sent_ip: string;
  created_at: string;
  first_viewed_at: string | null;
  signed_at: string | null;
  signed_name: string | null;
  signature_png: string | null;
  signed_ip: string | null;
  signed_user_agent: string | null;
  consent_text: string | null;
  declined_at: string | null;
  decline_reason: string | null;
  cancelled_at: string | null;
  cancelled_by_name: string | null;
  cancel_reason: string | null;
};
export type SignEvent = { id: number; document_id: string; event: string; at: string; actor_name: string; ip: string; user_agent: string; note: string };

/** The columns every page reads (all of them: the signer reads only their own documents). */
export const SIGN_DOCUMENT_COLUMNS =
  "id,doc_no,kind,title,body,attachment_path,attachment_name,attachment_sha256,content_sha256,signer_kind,partner_id,employee_id,signer_name,signer_role,godown_name,due_on,status,sent_by_name,sent_ip,created_at,first_viewed_at,signed_at,signed_name,signature_png,signed_ip,signed_user_agent,consent_text,declined_at,decline_reason,cancelled_at,cancelled_by_name,cancel_reason";
export const SIGN_EVENT_COLUMNS = "id,document_id,event,at,actor_name,ip,user_agent,note";

/** The words the signer agrees to, kept with the signature exactly as shown. */
export const CONSENT_TEXT =
  "I have read this document and I agree to sign it electronically. I understand that my drawn signature, my typed name, the date and time, my IP address and my device are recorded with it, and that it counts as my signature on paper.";

export const SIGN_FILE_BUCKET = "sign-documents";
export const SIGN_FILE_TYPES = ["application/pdf", "image/jpeg", "image/png"];
export const SIGN_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const SIGN_BODY_MAX = 30000;

export const SIGN_KINDS: { value: SignKind; label: string }[] = [
  { value: "partner_agreement", label: "Channel partner agreement" },
  { value: "appointment_letter", label: "Staff appointment letter" },
  { value: "handover_sheet", label: "Stock handover sheet" },
  { value: "code_of_conduct", label: "Code of conduct" },
  { value: "other", label: "Other document" },
];
export const signKindLabel = (kind: string) => SIGN_KINDS.find((item) => item.value === kind)?.label ?? "Document";

export const STATUS_WORDS: Record<SignStatus, { label: string; tone: "amber" | "green" | "red" | "grey" }> = {
  sent: { label: "Waiting for signature", tone: "amber" },
  signed: { label: "Signed", tone: "green" },
  declined: { label: "Declined", tone: "red" },
  cancelled: { label: "Cancelled", tone: "grey" },
};
export const statusWords = (status: string) => STATUS_WORDS[status as SignStatus] ?? { label: status, tone: "grey" as const };

const EVENT_WORDS: Record<string, string> = {
  sent: "Sent by head office",
  viewed: "Opened by the signer",
  attachment_opened: "Attached file opened by the signer",
  reminded: "Reminder sent",
  signed: "Signed",
  declined: "Declined",
  cancelled: "Cancelled by head office",
};
export const eventWords = (event: string) => EVENT_WORDS[event] ?? event;

// ---------------------------------------------------------------- templates

/** The values filled into a template for one person. */
export type TemplateValues = { name: string; godown: string; role: string; joined_on: string; date: string; sender: string };
export const TEMPLATE_FIELDS: (keyof TemplateValues)[] = ["name", "godown", "role", "joined_on", "date", "sender"];

export type SignTemplate = { kind: SignKind; title: string; body: string; for: SignerKind | "both" };

/**
 * Ready texts head office edits before sending. {{name}}, {{godown}}, {{role}}, {{joined_on}}, {{date}} and {{sender}}
 * are filled for each person; a blank (____) must be filled in, or sending is refused.
 */
export const SIGN_TEMPLATES: SignTemplate[] = [
  {
    kind: "partner_agreement",
    for: "partner",
    title: "Channel partner agreement - {{godown}}",
    body: [
      "This agreement is made on {{date}} between Shami Business Ventures Private Limited, which runs Grain Bazar (the Company), and {{name}} (the Partner), who runs the {{godown}} as a channel partner.",
      "",
      "1. Role. The Partner runs the godown: receives and stores the Company's stock, hands orders to customers only against the Grain Bazar delivery QR, and keeps the godown clean, safe and open at the agreed hours.",
      "2. Stock. All stock in the godown belongs to the Company until it is delivered and paid for. The Partner answers for shortages and damage found in stock counts, other than handling loss agreed by head office.",
      "3. Money. Customers pay only into the Company's accounts, as the Grain Bazar app allows. The Partner does not collect cash for the Company unless head office allows it in writing, and records every collection in the app the same day.",
      "4. Earnings. The Partner earns the commission or monthly profit share set for the godown in the Grain Bazar partner panel. Head office may change it with notice. It is settled monthly, after the month's statement is approved.",
      "5. Security deposit: Rs ____, refunded when this agreement ends, after stock and money are reconciled.",
      "6. Customers. The Partner keeps customer details confidential and uses them only to serve Grain Bazar orders.",
      "7. Ending. Either side may end this agreement with 30 days' written notice. The Company may end it at once for fraud, misuse of money or stock, or a serious breach. When it ends, the Partner hands over all stock, records and keys after a joint stock count.",
      "8. This agreement is governed by the laws of India.",
    ].join("\n"),
  },
  {
    kind: "appointment_letter",
    for: "staff",
    title: "Appointment letter - {{name}}",
    body: [
      "Date: {{date}}",
      "",
      "Dear {{name}},",
      "",
      "We are pleased to appoint you as {{role}} at the {{godown}} of Grain Bazar (Shami Business Ventures Private Limited), from {{joined_on}}.",
      "",
      "1. Salary: Rs ____ a month, paid monthly.",
      "2. Working hours and the weekly off are those set for the godown in the Grain Bazar staff app. You mark your attendance in the app at the godown.",
      "3. Probation is 3 months. After that, either side may end the employment with 30 days' notice or a month's salary instead of notice.",
      "4. You will handle the Company's stock and customer orders honestly, hand over goods only against the delivery QR, keep customer details confidential, and follow the godown in-charge and head office.",
      "5. Leave is asked for and approved in the staff app.",
      "",
      "Please sign to accept this appointment.",
      "",
      "For Shami Business Ventures Private Limited",
      "{{sender}}",
    ].join("\n"),
  },
  {
    kind: "handover_sheet",
    for: "both",
    title: "Stock handover - {{godown}} - {{date}}",
    body: [
      "I, {{name}} ({{role}}, {{godown}}), confirm that on {{date}} I took charge of the stock of the {{godown}} listed below, counted together with head office.",
      "",
      "Stock as counted:",
      "____",
      "",
      "Any shortage found later is to be explained by the person who held the stock at that time.",
    ].join("\n"),
  },
  {
    kind: "code_of_conduct",
    for: "both",
    title: "Code of conduct and confidentiality",
    body: [
      "I, {{name}} ({{role}}, {{godown}}), will follow these rules while working with Grain Bazar:",
      "",
      "1. I handle stock and money honestly and record every sale, payment and stock movement in the Grain Bazar app the same day.",
      "2. I hand goods over only against the delivery QR on the customer's invoice.",
      "3. I report any shortage, damage or mistake to head office the same day.",
      "4. I keep customers' names, numbers and addresses private and never use them for anything else.",
      "5. I do not take cash or gifts from customers or suppliers for myself.",
      "6. I treat customers and colleagues with respect, and I do not come to the godown under the influence of alcohol.",
      "7. I follow the godown's safety rules.",
      "",
      "I understand that breaking these rules may end my work with Grain Bazar.",
    ].join("\n"),
  },
  { kind: "other", for: "both", title: "", body: "" },
];
const BLANK_TEMPLATE: SignTemplate = { kind: "other", for: "both", title: "", body: "" };
export const templateFor = (kind: string): SignTemplate => SIGN_TEMPLATES.find((item) => item.kind === kind) ?? BLANK_TEMPLATE;

/** Fills {{name}} and the other fields; anything else in double braces is left as it is (and stops the send). */
export function fillTemplate(text: string, values: Partial<TemplateValues>): string {
  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (whole, key: string) => {
    const value = (values as Record<string, string | undefined>)[key];
    return value && value.trim() ? value.trim() : whole;
  });
}

/** 3 December 2026: the date as a letter writes it, in India. */
export function letterDate(at: Date | string | number = Date.now()): string {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(at));
}

/** Why this document can't be sent as it is, or null. The same checks as the database, said first. */
export function documentProblem(input: { title: string; body: string; hasFile: boolean }): string | null {
  const title = input.title.replace(/\s+/g, " ").trim();
  const body = input.body.trim();
  if (title.length < 3 || title.length > 120) return "Give the document a title (3 to 120 letters)";
  if (body.length > SIGN_BODY_MAX) return "The text is too long: keep it under 30,000 letters, or attach it as a PDF";
  if (/_{4,}/.test(body) || /_{4,}/.test(title)) return "Fill in the blanks (____) before sending";
  const unfilled = `${title}\n${body}`.match(/\{\{\s*[a-z_]+\s*\}\}/);
  if (unfilled) return `${unfilled[0]} could not be filled in: write it in yourself`;
  if (body.length < 20 && !input.hasFile) return "Write the document, or attach it as a PDF or photo";
  return null;
}

// ---------------------------------------------------------------- the attached file

/** Why this file can't be attached, or null. */
export function signFileProblem(file: { type: string; size: number }): string | null {
  if (!SIGN_FILE_TYPES.includes(file.type)) return "Attach a PDF, JPG or PNG file";
  if (file.size === 0) return "This file is empty";
  if (file.size > SIGN_FILE_MAX_BYTES) return "Attach a file under 10 MB";
  return null;
}

/** The file's name made safe for storage: letters, digits, dot, dash and underscore, keeping its extension. */
export function safeFileName(name: string): string {
  const cleaned = name.normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  const dot = cleaned.lastIndexOf(".");
  const ext = dot > 0 ? cleaned.slice(dot).slice(0, 6) : "";
  const stem = (dot > 0 ? cleaned.slice(0, dot) : cleaned).slice(0, 70).replace(/[-.]+$/, "") || "document";
  return `${stem}${ext}`;
}

/** Where an attached file is stored: a fresh folder each time, so a new upload never replaces a signed file. */
export function signFileObject(name: string, folder: string = crypto.randomUUID()): string {
  return `${folder.replace(/[^A-Za-z0-9_-]/g, "")}/${safeFileName(name)}`;
}

// ---------------------------------------------------------------- fingerprints

/** What is fingerprinted: the title, the text and the attached file's own fingerprint (as the database joins them). */
export const fingerprintSource = (title: string, body: string, fileSha256: string | null | undefined) =>
  `${title}\n\n${body}\n\nAttachment: ${fileSha256 ?? ""}`;

/** SHA-256 as 64 lower-case hex digits, by the browser's (or Node's) Web Crypto. */
export async function sha256Hex(data: string | ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data instanceof Uint8Array ? data : new Uint8Array(data);
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Does the document on this screen match what head office sent (its stored fingerprint)? */
export async function fingerprintMatches(doc: Pick<SignDocument, "title" | "body" | "attachment_sha256" | "content_sha256">): Promise<boolean> {
  return (await sha256Hex(fingerprintSource(doc.title, doc.body, doc.attachment_sha256))) === doc.content_sha256;
}

// ---------------------------------------------------------------- the drawn signature

export type Stroke = { x: number; y: number }[];

/**
 * Is this enough of a signature: at least a few strokes' worth of points, spread over some width and height (in CSS
 * pixels), not a tap or a dot.
 */
export function signatureLooksDrawn(strokes: Stroke[]): boolean {
  const points = strokes.flat();
  if (points.length < 12) return false;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return Math.max(...xs) - Math.min(...xs) >= 40 && Math.max(...ys) - Math.min(...ys) >= 12;
}

// ---------------------------------------------------------------- lists and links

/** Waiting ones first (the soonest sign-by date, then the oldest), then the rest, newest first. */
export function sortForSigner<T extends Pick<SignDocument, "status" | "created_at" | "due_on">>(docs: T[]): T[] {
  const waiting = docs.filter((doc) => doc.status === "sent")
    .sort((a, b) => (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999") || a.created_at.localeCompare(b.created_at));
  const rest = docs.filter((doc) => doc.status !== "sent").sort((a, b) => b.created_at.localeCompare(a.created_at));
  return [...waiting, ...rest];
}

export function countByStatus(docs: Pick<SignDocument, "status">[]): Record<SignStatus, number> {
  const counts: Record<SignStatus, number> = { sent: 0, signed: 0, declined: 0, cancelled: 0 };
  for (const doc of docs) if (doc.status in counts) counts[doc.status as SignStatus] += 1;
  return counts;
}

/** Past its sign-by date and still unsigned. `today` is the Indian date, yyyy-mm-dd. */
export const isOverdue = (doc: Pick<SignDocument, "status" | "due_on">, today: string) => doc.status === "sent" && Boolean(doc.due_on) && (doc.due_on as string) < today;

/** The page where the signer opens this document. */
export const signLink = (origin: string, kind: string, id: string) =>
  `${origin.replace(/\/+$/, "")}/${kind === "staff" ? "staff" : "partner"}/documents?open=${encodeURIComponent(id)}`;

/** The WhatsApp message head office sends with the link (from their own WhatsApp). */
export function signRequestMessage(doc: Pick<SignDocument, "signer_name" | "title" | "doc_no" | "signer_kind" | "due_on">, link: string): string {
  const login = doc.signer_kind === "staff" ? "staff login (mobile number and password)" : "partner login";
  const by = doc.due_on ? ` by ${letterDate(`${doc.due_on}T12:00:00+05:30`)}` : "";
  return `Namaskara ${doc.signer_name}, please read and sign "${doc.title}" (${doc.doc_no}) from Grain Bazar head office${by}: ${link}\nSign in with your Grain Bazar ${login}, read it, and sign with your finger.`;
}

/** A wa.me link to this mobile (Indian 10-digit numbers get 91), or to any chat when there is no number. */
export function whatsappLink(phone: string | null | undefined, text: string): string {
  let digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return `https://wa.me/${digits.length >= 11 ? digits : ""}?text=${encodeURIComponent(text)}`;
}

/** "Chrome on Android": enough of the browser's description for a person to recognise their phone. */
export function shortDevice(userAgent: string | null | undefined): string {
  const ua = String(userAgent ?? "");
  if (!ua.trim()) return "";
  const os = /Android/i.test(ua) ? "Android" : /iPhone/i.test(ua) ? "iPhone" : /iPad/i.test(ua) ? "iPad" : /Windows/i.test(ua) ? "Windows"
    : /Mac OS X|Macintosh/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : "";
  const browser = /EdgA?\//.test(ua) ? "Edge" : /SamsungBrowser/i.test(ua) ? "Samsung Internet" : /OPR\/|Opera/.test(ua) ? "Opera"
    : /Firefox|FxiOS/.test(ua) ? "Firefox" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  if (browser && os) return `${browser} on ${os}`;
  return browser || os || ua.slice(0, 60);
}

export const whenIst = (at: string | null | undefined) => (at ? istDateTime(at) : "");

/** "SIGN-000001_Channel-partner-agreement-Challakere_signed.pdf" */
export function signPdfFileName(doc: Pick<SignDocument, "doc_no" | "title" | "status">): string {
  const slug = doc.title.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "document";
  const state = doc.status === "signed" ? "signed" : doc.status === "sent" ? "not-signed" : doc.status;
  return `${doc.doc_no}_${slug}_${state}.pdf`;
}
