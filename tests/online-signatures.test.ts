import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as jspdf from "jspdf";
import {
  CONSENT_TEXT, SIGN_TEMPLATES, countByStatus, documentProblem, fillTemplate, fingerprintMatches, fingerprintSource, isOverdue, safeFileName,
  sha256Hex, shortDevice, signFileObject, signFileProblem, signLink, signPdfFileName, signRequestMessage, signatureLooksDrawn, sortForSigner,
  templateFor, whatsappLink, type SignDocument, type SignEvent,
} from "../src/lib/sign-documents.ts";
import { buildSignedPdf } from "../src/lib/sign-document-pdf.ts";

// 3 Dec 2026, the owner (with a SignuDoc ad): "Integrate this for getting signatures from channel partners and staff online".

const strip = (text: string) => text.replace(/\r/g, "");
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function doc(over: Partial<SignDocument> = {}): SignDocument {
  const base: SignDocument = {
    id: "d1", doc_no: "SIGN-000001", kind: "partner_agreement", title: "Channel partner agreement - Challakere Godown",
    body: "This agreement is made on 3 December 2026.\n\n1. Role. The Partner runs the godown.", attachment_path: null, attachment_name: null,
    attachment_sha256: null, content_sha256: "", signer_kind: "partner", partner_id: "p1", employee_id: null, signer_name: "Ramesh Partner",
    signer_role: "Channel partner", godown_name: "Challakere Godown", due_on: "2026-12-10", status: "sent", sent_by_name: "Head Office Admin",
    sent_ip: "49.37.10.20", created_at: "2026-12-03T10:00:00Z", first_viewed_at: null, signed_at: null, signed_name: null, signature_png: null,
    signed_ip: null, signed_user_agent: null, consent_text: null, declined_at: null, decline_reason: null, cancelled_at: null, cancelled_by_name: null,
    cancel_reason: null,
  };
  const merged = { ...base, ...over };
  if (!over.content_sha256) merged.content_sha256 = createHash("sha256").update(fingerprintSource(merged.title, merged.body, merged.attachment_sha256)).digest("hex");
  return merged;
}

test("the page's fingerprint is the database's: title, text and the file's fingerprint, as UTF-8", async () => {
  // Same joining as private.sign_content_sha256 in the migration.
  const sql = strip(readFileSync("supabase/migrations/20261203180000_online_signatures.sql", "utf8"));
  assert.match(sql, /_title \|\| E'\\n\\n' \|\| _body \|\| E'\\n\\nAttachment: ' \|\| coalesce\(_attachment_sha256, ''\)/);
  assert.equal(fingerprintSource("T", "B", null), "T\n\nB\n\nAttachment: ");
  const kannada = doc({ body: "ನಾನು ಒಪ್ಪುತ್ತೇನೆ - I agree" });
  assert.equal(await sha256Hex(fingerprintSource(kannada.title, kannada.body, null)), kannada.content_sha256);
  assert.equal(await fingerprintMatches(kannada), true);
  assert.equal(await fingerprintMatches({ ...kannada, body: `${kannada.body}.` }), false, "one letter changed is caught");
  const withFile = doc({ attachment_path: "ab/x.pdf", attachment_sha256: "a".repeat(64) });
  assert.equal(await fingerprintMatches(withFile), true);
  assert.equal(await fingerprintMatches({ ...withFile, attachment_sha256: "b".repeat(64) }), false, "another file is caught");
  assert.equal(await sha256Hex(new TextEncoder().encode("pdf bytes")), createHash("sha256").update("pdf bytes").digest("hex"));
});

test("templates: every field is filled for the person, blanks stop the send until head office fills them", () => {
  const values = { name: "Suresh", godown: "Hubli Godown", role: "Loader", joined_on: "1 November 2026", date: "3 December 2026", sender: "Sandesh" };
  for (const template of SIGN_TEMPLATES.filter((item) => item.kind !== "other")) {
    const title = fillTemplate(template.title, values);
    const body = fillTemplate(template.body, values);
    assert.doesNotMatch(`${title}${body}`, /\{\{/, `${template.kind}: all fields filled`);
    const problem = documentProblem({ title, body, hasFile: false });
    if (/_{4}/.test(body)) assert.match(problem ?? "", /blanks/, `${template.kind}: blanks must be filled`);
    else assert.equal(problem, null, `${template.kind} can go as it is`);
    assert.equal(documentProblem({ title, body: body.replace(/_{4,}/g, "25,000"), hasFile: false }), null, `${template.kind} once filled`);
  }
  assert.equal(templateFor("nope").kind, "other");
  assert.equal(fillTemplate("Dear {{name}} of {{ godown }}", { name: "Ravi" }), "Dear Ravi of {{ godown }}", "a missing value stays visible");
  assert.match(documentProblem({ title: "Letter", body: "Dear {{ godown }} team, welcome aboard all of you.", hasFile: false }) ?? "", /could not be filled/);
  assert.match(documentProblem({ title: "Hi", body: "x".repeat(40), hasFile: false }) ?? "", /title/);
  assert.match(documentProblem({ title: "Letter", body: "short", hasFile: false }) ?? "", /Write the document/);
  assert.equal(documentProblem({ title: "Rent agreement", body: "", hasFile: true }), null, "a file alone is enough");
  assert.match(documentProblem({ title: "Letter", body: "x".repeat(30001), hasFile: false }) ?? "", /too long/);
});

test("the attached file: PDF, JPG or PNG under 10 MB, stored under a fresh folder with a safe name", () => {
  assert.equal(signFileProblem({ type: "application/pdf", size: 1000 }), null);
  assert.match(signFileProblem({ type: "application/msword", size: 1000 }) ?? "", /PDF, JPG or PNG/);
  assert.match(signFileProblem({ type: "image/png", size: 0 }) ?? "", /empty/);
  assert.match(signFileProblem({ type: "image/jpeg", size: 11 * 1024 * 1024 }) ?? "", /10 MB/);
  assert.equal(safeFileName("Partner Agreement (final) ಒಪ್ಪಂದ.pdf"), "Partner-Agreement-final.pdf");
  assert.equal(safeFileName("../../etc/passwd"), "etc-passwd");
  const path = signFileObject("Count sheet 3 Dec.PDF", "1234-abcd");
  assert.equal(path, "1234-abcd/Count-sheet-3-Dec.PDF");
  assert.match(path, /^[A-Za-z0-9_-]+\/[A-Za-z0-9._-]+$/, "the database accepts this path");
  assert.match(signFileObject("a.pdf"), /^[0-9a-f-]{36}\/a\.pdf$/);
});

test("a tap or a dot is not a signature", () => {
  const line = (n: number, dx: number, dy: number) => Array.from({ length: n }, (_, i) => ({ x: 10 + i * dx, y: 50 + i * dy }));
  assert.equal(signatureLooksDrawn([]), false);
  assert.equal(signatureLooksDrawn([line(3, 1, 0)]), false, "a tap");
  assert.equal(signatureLooksDrawn([line(30, 0.5, 0)]), false, "a short flat stroke");
  assert.equal(signatureLooksDrawn([line(20, 4, 1), line(10, 3, -1)]), true);
});

test("lists: waiting first by sign-by date, counts, overdue, links and WhatsApp text", () => {
  const docs = [
    doc({ id: "a", status: "signed", created_at: "2026-12-01T00:00:00Z" }),
    doc({ id: "b", status: "sent", due_on: null, created_at: "2026-11-30T00:00:00Z" }),
    doc({ id: "c", status: "sent", due_on: "2026-12-05", created_at: "2026-12-02T00:00:00Z" }),
    doc({ id: "d", status: "declined", created_at: "2026-12-02T00:00:00Z" }),
  ];
  assert.deepEqual(sortForSigner(docs).map((item) => item.id), ["c", "b", "d", "a"]);
  assert.deepEqual(countByStatus(docs), { sent: 2, signed: 1, declined: 1, cancelled: 0 });
  assert.equal(isOverdue(doc({ due_on: "2026-12-02" }), "2026-12-03"), true);
  assert.equal(isOverdue(doc({ due_on: "2026-12-03" }), "2026-12-03"), false);
  assert.equal(isOverdue(doc({ due_on: "2026-12-02", status: "signed" }), "2026-12-03"), false);
  assert.equal(signLink("https://grainbazar.com/", "staff", "x y"), "https://grainbazar.com/staff/documents?open=x%20y");
  assert.equal(signLink("https://grainbazar.com", "partner", "d1"), "https://grainbazar.com/partner/documents?open=d1");
  const message = signRequestMessage(doc(), "https://grainbazar.com/partner/documents?open=d1");
  assert.match(message, /Namaskara Ramesh Partner/);
  assert.match(message, /by 10 December 2026/);
  assert.match(message, /partner login/);
  assert.match(whatsappLink("98765 43210", "hi there"), /^https:\/\/wa\.me\/919876543210\?text=hi%20there$/);
  assert.match(whatsappLink("+91 98765 43210", "x"), /wa\.me\/919876543210\?/);
  assert.match(whatsappLink("", "x"), /^https:\/\/wa\.me\/\?text=x$/, "no number: WhatsApp asks whom to send to");
});

test("the device is said in words a person knows", () => {
  assert.equal(shortDevice("Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"), "Chrome on Android");
  assert.equal(shortDevice("Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36"), "Samsung Internet on Android");
  assert.equal(shortDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1"), "Safari on iPhone");
  assert.equal(shortDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0"), "Edge on Windows");
  assert.equal(shortDevice(""), "");
});

/** The text a PDF shows, from its (uncompressed) content streams. */
function pdfText(pdf: jspdf.jsPDF): string {
  return pdf.output().replace(/\\\(/g, "(").replace(/\\\)/g, ")");
}

function build(input: SignDocument, events: SignEvent[] = []) {
  return buildSignedPdf(
    { doc: input, events, company: { name: "Shami Business Ventures Private Limited", address: "179, 5th Main Rd, Bengaluru 560040", phone: "+91 90000 00000", gstin: "29AAACS1234A1Z1" }, origin: "https://grainbazar.com" },
    { jspdf: { ...jspdf, jsPDF: class extends jspdf.jsPDF { constructor(options: jspdf.jsPDFOptions) { super({ ...options, compress: false }); } } } as typeof jspdf, logo: null, textImage: null },
  );
}

test("the signed PDF: the text, the signature, who and when, and the certificate with the whole trail", () => {
  const events: SignEvent[] = [
    { id: 1, document_id: "d1", event: "sent", at: "2026-12-03T10:00:00Z", actor_name: "Head Office Admin", ip: "49.37.10.20", user_agent: "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0", note: "To Ramesh Partner (Channel partner, Challakere Godown)" },
    { id: 2, document_id: "d1", event: "viewed", at: "2026-12-03T11:00:00Z", actor_name: "Ramesh Partner", ip: "106.51.1.2", user_agent: "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile", note: "" },
    { id: 3, document_id: "d1", event: "signed", at: "2026-12-03T11:02:00Z", actor_name: "Ramesh Partner", ip: "106.51.1.2", user_agent: "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile", note: 'Signed as "Ramesh Partner"' },
  ];
  const signed = doc({
    status: "signed", signed_at: "2026-12-03T11:02:00Z", signed_name: "Ramesh Partner", signature_png: PNG, signed_ip: "106.51.1.2",
    signed_user_agent: "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile", consent_text: CONSENT_TEXT, first_viewed_at: "2026-12-03T11:00:00Z",
  });
  const { pdf, fileName } = build(signed, events);
  assert.equal(fileName, "SIGN-000001_Channel-partner-agreement-Challakere-Godown_signed.pdf");
  assert.equal(signPdfFileName({ ...signed, status: "sent" }), "SIGN-000001_Channel-partner-agreement-Challakere-Godown_not-signed.pdf");
  assert.equal(pdf.getNumberOfPages(), 2, "the document, then the certificate");
  const text = pdfText(pdf);
  for (const expected of [
    "Channel partner agreement - Challakere Godown", "1. Role. The Partner runs the godown.", "Signed electronically", "03 Dec 2026, 04:32:00 PM IST",
    "106.51.1.2", "Chrome on Android", "Signature certificate", "Audit trail", "Opened by the signer", "Sent by head office", signed.content_sha256,
    "Page 1 of 2", "Page 2 of 2", "Shami Business Ventures Private Limited",
  ]) assert.ok(text.includes(expected), `the PDF shows "${expected}"`);
  assert.ok(!text.includes("NOT SIGNED"));
  assert.match(text, /\/Subtype \/Image/, "the drawn signature is in it");
});

test("an unsigned, declined or cancelled document says so on every page", () => {
  const waiting = pdfText(build(doc()).pdf);
  assert.ok(waiting.includes("NOT SIGNED"));
  assert.ok(waiting.includes("WAITING FOR SIGNATURE"));
  const declined = pdfText(build(doc({ status: "declined", declined_at: "2026-12-03T12:00:00Z", decline_reason: "Deposit amount is wrong" })).pdf);
  assert.ok(declined.includes("DECLINED"));
  assert.ok(declined.includes("Deposit amount is wrong"));
  const cancelled = pdfText(build(doc({ status: "cancelled", cancelled_at: "2026-12-03T12:00:00Z", cancelled_by_name: "Sandesh", cancel_reason: "Wrong godown" })).pdf);
  assert.ok(cancelled.includes("CANCELLED"));
  assert.ok(cancelled.includes("Wrong godown"));
});

test("a long document runs over pages, and a file's fingerprint is on the paper", () => {
  const long = doc({ body: Array.from({ length: 160 }, (_, i) => `${i + 1}. A clause of the agreement that runs long enough to wrap onto a second line of the page in the PDF.`).join("\n"),
    attachment_path: "ab/agreement.pdf", attachment_name: "agreement.pdf", attachment_sha256: "c".repeat(64) });
  const { pdf } = build(long, [{ id: 1, document_id: "d1", event: "attachment_opened", at: "2026-12-03T11:00:00Z", actor_name: "Ramesh Partner", ip: "", user_agent: "", note: "" }]);
  assert.ok(pdf.getNumberOfPages() >= 5);
  const text = pdfText(pdf);
  assert.ok(text.includes("160. A clause"), "nothing is cut off");
  assert.ok(text.includes(`SHA-256 fingerprint: ${"c".repeat(64)}`));
  assert.ok(text.includes("Opened by the signer on 03 Dec 2026"));
});

test("the database refuses what the pages refuse", () => {
  const sql = strip(readFileSync("supabase/migrations/20261203180000_online_signatures.sql", "utf8"));
  assert.match(sql, /Fill in the blanks \(____\) before sending/);
  assert.match(sql, /Open the attached file before signing/);
  assert.match(sql, /'\^\[A-Za-z0-9_-\]\+\/\[A-Za-z0-9\._-\]\+\$'/, "the stored path shape");
  assert.match(sql, /'application\/pdf', 'image\/jpeg', 'image\/png'/);
  assert.match(sql, /10485760/);
  assert.ok(CONSENT_TEXT.length >= 20, "long enough for the database's check");
});
