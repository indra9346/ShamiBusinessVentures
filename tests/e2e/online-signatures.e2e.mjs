// End-to-end checks in a real browser (Playwright) of online signatures (3 Dec 2026): head office's Documents to Sign
// page on the static demo, and the partner and staff signing pages with the database answered by this test (nothing
// live is touched). Same set-up as tests/e2e/reports.e2e.mjs:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5331 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5331 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/online-signatures.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5331";
const SUPABASE = "http://127.0.0.1:9";
const home = process.env.PLAYWRIGHT_PATH;
if (!home) throw new Error("Set PLAYWRIGHT_PATH to a node_modules folder holding playwright-core");
const { chromium } = await import(pathToFileURL(join(home, "playwright-core", "index.mjs")).href);
const CONSENT = readFileSync("src/lib/sign-documents.ts", "utf8").replace(/\r/g, "").match(/export const CONSENT_TEXT =\n {2}"([^"]+)"/)[1];

let browser;
const pageErrors = [];
before(async () => {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await browser?.close();
  assert.deepEqual(pageErrors, [], "no script errors on any page");
});

const sha = (data) => createHash("sha256").update(data).digest("hex");
const fingerprint = (doc) => sha(`${doc.title}\n\n${doc.body}\n\nAttachment: ${doc.attachment_sha256 ?? ""}`);
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const PDF_BYTES = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");

function document(over) {
  const doc = {
    id: "11111111-1111-4111-8111-111111111111", doc_no: "SIGN-000007", kind: "partner_agreement", title: "Channel partner agreement - Challakere Godown",
    body: "This agreement is made on 3 December 2026 between Shami Business Ventures Private Limited and Ramesh Partner.\n\n1. Role. The Partner runs the godown.\n5. Security deposit: Rs 50,000.",
    attachment_path: null, attachment_name: null, attachment_sha256: null, content_sha256: "", signer_kind: "partner", partner_id: "p1", employee_id: null,
    signer_name: "Ramesh Partner", signer_role: "Channel partner", godown_name: "Challakere Godown", due_on: "2026-12-10", status: "sent", sent_by_name: "Head Office Admin",
    sent_ip: "49.37.10.20", created_at: "2026-12-03T10:00:00Z", first_viewed_at: null, signed_at: null, signed_name: null, signature_png: null, signed_ip: null,
    signed_user_agent: null, consent_text: null, declined_at: null, decline_reason: null, cancelled_at: null, cancelled_by_name: null, cancel_reason: null, ...over,
  };
  if (!over.content_sha256) doc.content_sha256 = fingerprint(doc);
  return doc;
}

/**
 * A page signed in as `userId`, with the database answered here: `tables` maps a table to its rows (or a function of
 * the request), `rpc` maps a function to its answer; every call is recorded in `calls`.
 */
async function signedInPage({ userId, tables, rpc = {}, files = {}, viewport = { width: 1280, height: 900 } }) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN", acceptDownloads: true });
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(`${page.url()}: ${error.message}`));
  const calls = [];
  await context.route(`${SUPABASE}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const body = request.postData() ? JSON.parse(request.postData()) : null;
    calls.push({ method: request.method(), path: url.pathname, query: url.search, body });
    const json = (value, status = 200, headers = {}) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", ...headers }, body: JSON.stringify(value) });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (url.pathname.startsWith("/storage/v1/object/")) {
      const name = Object.keys(files).find((key) => url.pathname.endsWith(`/sign-documents/${key}`));
      return name ? route.fulfill({ status: 200, contentType: "application/pdf", headers: { "access-control-allow-origin": "*" }, body: files[name] }) : json({ message: "not found" }, 404);
    }
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      const name = url.pathname.slice("/rest/v1/rpc/".length);
      const answer = typeof rpc[name] === "function" ? rpc[name](body) : rpc[name];
      return json(answer ?? null);
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      const rows = typeof tables[table] === "function" ? tables[table](url) : tables[table] ?? [];
      if (request.method() === "HEAD") {
        const count = table === "sign_documents" && url.search.includes("status=eq.sent") ? rows.filter((row) => row.status === "sent").length : rows.length;
        return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-range": `*/${count}`, "access-control-expose-headers": "content-range" } });
      }
      const accept = request.headers()["accept"] ?? "";
      return json(accept.includes("pgrst.object") ? rows[0] ?? null : rows);
    }
    return json({});
  });
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(({ userId, token }) => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({
      access_token: token, token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "test-refresh",
      user: { id: userId, aud: "authenticated", role: "authenticated", email: "signer@test.local", app_metadata: {}, user_metadata: {}, created_at: "2026-11-01T00:00:00Z" },
    }));
  }, { userId, token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: userId, role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}.sig` });
  return { page, calls };
}

/** Draws a signature-like scribble across the pad with the mouse. */
async function drawSignature(page) {
  const pad = page.getByTestId("signature-pad");
  await pad.scrollIntoViewIfNeeded();
  const box = await pad.boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 30, y);
  await page.mouse.down();
  for (let i = 1; i <= 24; i += 1) await page.mouse.move(box.x + 30 + i * 9, y + Math.sin(i / 2) * 25, { steps: 2 });
  await page.mouse.up();
  await page.mouse.move(box.x + 60, y + 30);
  await page.mouse.down();
  await page.mouse.move(box.x + 200, y + 34, { steps: 8 });
  await page.mouse.up();
}

/** A PDF downloaded by clicking `button`: its bytes. */
async function downloadPdf(page, button) {
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  const bytes = readFileSync(await download.path());
  return { name: download.suggestedFilename(), bytes };
}

test("a partner reads the agreement, opens the attached file, signs with a finger, and downloads the signed PDF", async () => {
  const file = Buffer.concat([PDF_BYTES, Buffer.from("% count sheet\n")]);
  let doc = document({ attachment_path: "f00d/count-sheet.pdf", attachment_name: "count-sheet.pdf", attachment_sha256: sha(file) });
  let signedWith = null;
  const { page, calls } = await signedInPage({
    userId: "u-partner",
    tables: {
      channel_partners: [{ id: "p1", name: "Ramesh Partner", branch_id: "BR-CLK", status: "active", signature_path: null }],
      branches: [{ name: "Challakere Godown" }],
      sign_documents: () => [doc],
      sign_document_events: () => (doc.status === "signed" ? [
        { id: 1, document_id: doc.id, event: "sent", at: "2026-12-03T10:00:00Z", actor_name: "Head Office Admin", ip: "49.37.10.20", user_agent: "", note: "" },
        { id: 2, document_id: doc.id, event: "attachment_opened", at: "2026-12-03T10:05:00Z", actor_name: "Ramesh Partner", ip: "106.51.1.2", user_agent: "", note: "" },
        { id: 3, document_id: doc.id, event: "signed", at: "2026-12-03T10:06:00Z", actor_name: "Ramesh Partner", ip: "106.51.1.2", user_agent: "", note: 'Signed as "Ramesh Partner"' },
      ] : []),
    },
    rpc: {
      partner_month_statement: null,
      sign_document: (body) => {
        signedWith = body;
        doc = { ...doc, status: "signed", signed_at: "2026-12-03T10:06:00Z", signed_name: body._signed_name, signature_png: body._signature_png, signed_ip: "106.51.1.2",
          signed_user_agent: "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile", consent_text: body._consent_text };
        return { status: "signed", signed_at: doc.signed_at };
      },
    },
    files: { "f00d/count-sheet.pdf": file },
  });

  // The dashboard says there is one to sign; the menu has the page.
  await page.goto(`${BASE}/partner`, { waitUntil: "networkidle" });
  await page.getByTestId("documents-to-sign-card").waitFor();
  assert.match(await page.getByTestId("documents-to-sign-card").innerText(), /1 document to sign/);
  await page.getByTestId("documents-to-sign-card").click();
  await page.waitForURL(/\/partner\/documents$/);
  await page.getByText("1 document to sign").waitFor();
  await page.getByRole("button", { name: /Channel partner agreement/ }).click();

  // Reading: the text as sent, then signing is held back until the file is opened, the name typed, the signature drawn and the box ticked.
  await page.getByTestId("sign-body").waitFor();
  assert.match(await page.getByTestId("sign-body").innerText(), /Security deposit: Rs 50,000/);
  const signButton = page.getByRole("button", { name: "Sign document" });
  assert.equal(await signButton.isDisabled(), true);
  await page.getByText("Open the attached file first.").waitFor();
  const [popup] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "Open attached file" }).click()]);
  await popup.close().catch(() => {});
  await page.getByText("Type your full name.").waitFor();
  assert.ok(calls.some((call) => call.path === "/rest/v1/rpc/sign_document_seen" && call.body?._what === "attachment"), "the file's opening is recorded");
  assert.ok(calls.some((call) => call.path === "/rest/v1/rpc/sign_document_seen" && call.body?._what === "document"), "the document's opening is recorded");
  await page.getByPlaceholder("Ramesh Partner").fill("  Ramesh   Partner ");
  await page.getByText("Draw your signature in the box.").waitFor();
  await drawSignature(page);
  await page.getByText("Signature drawn").waitFor();
  assert.equal(await signButton.isDisabled(), true, "not before the consent box");
  await page.getByText(CONSENT).click();
  assert.equal(await signButton.isDisabled(), false);
  await signButton.click();
  await page.getByText("Signed by Ramesh Partner").waitFor();

  // What reached the database: the fingerprint of what the screen showed, the drawn PNG, the typed name and the consent words.
  assert.equal(signedWith._content_sha256, document({ attachment_path: "f00d/count-sheet.pdf", attachment_name: "count-sheet.pdf", attachment_sha256: sha(file) }).content_sha256);
  assert.equal(signedWith._signed_name, "Ramesh Partner");
  assert.match(signedWith._signature_png, /^data:image\/png;base64,/);
  assert.ok(signedWith._signature_png.length > 1500 && signedWith._signature_png.length < 400000, `signature size ${signedWith._signature_png.length}`);
  assert.equal(signedWith._consent_text, CONSENT);

  const pdf = await downloadPdf(page, page.getByTestId("sign-pdf"));
  assert.equal(pdf.name, "SIGN-000007_Channel-partner-agreement-Challakere-Godown_signed.pdf");
  assert.equal(pdf.bytes.subarray(0, 5).toString(), "%PDF-");
  assert.ok(pdf.bytes.length > 8000, `PDF size ${pdf.bytes.length}`);
  await page.context().close();
});

test("on a phone, staff decline a document with a reason; a changed document can't be signed", async () => {
  const good = document({ id: "22222222-2222-4222-8222-222222222222", doc_no: "SIGN-000008", kind: "appointment_letter", title: "Appointment letter - Suresh Staff",
    body: "Dear Suresh Staff,\n\nWe are pleased to appoint you as Loader at the Challakere Godown.\n\n1. Salary: Rs 15,000 a month, paid monthly.",
    signer_kind: "staff", partner_id: null, employee_id: "e1", signer_name: "Suresh Staff", signer_role: "Loader", due_on: null });
  const changed = { ...document({ id: "33333333-3333-4333-8333-333333333333", doc_no: "SIGN-000009", kind: "code_of_conduct", title: "Code of conduct and confidentiality",
    body: "I will follow these rules.", signer_kind: "staff", partner_id: null, employee_id: "e1", signer_name: "Suresh Staff", signer_role: "Loader" }), body: "I will follow these rules. (edited)" };
  let declinedWith = null;
  let docs = [good, changed];
  const { page } = await signedInPage({
    userId: "u-staff",
    viewport: { width: 375, height: 812 },
    tables: {
      staff_employees: [{ name: "Suresh Staff", branch_id: "BR-CLK", status: "active" }],
      branches: [{ name: "Challakere Godown" }],
      sign_documents: () => docs,
      sign_document_events: [],
    },
    rpc: {
      decline_sign_document: (body) => {
        declinedWith = body;
        docs = docs.map((doc) => (doc.id === body._id ? { ...doc, status: "declined", declined_at: "2026-12-03T11:00:00Z", decline_reason: body._reason } : doc));
        return null;
      },
    },
  });

  // Straight from the WhatsApp link.
  await page.goto(`${BASE}/staff/documents?open=${good.id}`, { waitUntil: "networkidle" });
  await page.getByTestId("sign-body").waitFor();
  assert.match(await page.getByTestId("sign-body").innerText(), /appoint you as Loader/);
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(width <= 375, `no sideways scroll on a phone (page is ${width}px wide)`);
  await page.getByRole("button", { name: "I won't sign this" }).click();
  const send = page.getByRole("button", { name: "Send to head office" });
  assert.equal(await send.isDisabled(), true, "a reason is needed");
  await page.getByPlaceholder(/Tell head office why/).fill("Salary should be 18,000");
  await send.click();
  await page.getByText(/You declined on/).waitFor();
  assert.deepEqual(declinedWith, { _id: good.id, _reason: "Salary should be 18,000" });

  // A document whose text does not match its fingerprint is flagged and can't be signed.
  await page.getByRole("button", { name: "All documents" }).click();
  await page.getByRole("button", { name: /Code of conduct and confidentiality/ }).click();
  await page.getByText("This document does not match what head office sent.", { exact: false }).waitFor();
  await page.getByPlaceholder("Suresh Staff").fill("Suresh Staff");
  await drawSignature(page);
  await page.getByText(CONSENT).click();
  assert.equal(await page.getByRole("button", { name: "Sign document" }).isDisabled(), true);
  await page.context().close();
});

test("head office: who signed what and when, the signed PDF, and the send form's checks (static demo)", async () => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, timezoneId: "Asia/Kolkata", locale: "en-IN", acceptDownloads: true });
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(`${page.url()}: ${error.message}`));
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: { id: "A1", name: "Test Admin", email: "admin@test.local", role: "admin" } }));
  });
  await page.goto(`${BASE}/admin/documents`, { waitUntil: "networkidle" });
  await page.getByText("Waiting for signature", { exact: true }).first().waitFor();
  const card = async (label) => (await page.locator("button").filter({ has: page.getByText(label, { exact: true }) }).first().innerText()).split("\n").map((s) => s.trim()).filter(Boolean);
  assert.ok((await card("Waiting for signature")).includes("1"));
  assert.ok((await card("Signed")).includes("1"));
  // The menu has it, under Partners & Godowns.
  assert.ok(await page.getByRole("link", { name: "Documents to Sign" }).first().isVisible());

  // A signed document: signature, IP and device, the trail and the PDF.
  await page.getByRole("button", { name: /Channel partner agreement - Challakere Godown/ }).click();
  const detail = page.getByTestId("document-detail");
  await detail.waitFor();
  const text = await detail.innerText();
  for (const expected of ["Signed by Demo Partner", "IP 106.51.1.2", "Chrome on Android", "Sent by head office", "Opened"]) assert.ok(text.includes(expected), `shows "${expected}"`);
  const pdf = await downloadPdf(page, detail.getByTestId("sign-pdf"));
  assert.equal(pdf.name, "SIGN-000001_Channel-partner-agreement-Challakere-Godown_signed.pdf");
  assert.equal(pdf.bytes.subarray(0, 5).toString(), "%PDF-");

  // A waiting one offers WhatsApp with the signing link.
  await page.getByRole("button", { name: /Appointment letter - Demo Loader/ }).click();
  const whatsapp = page.getByRole("link", { name: "Send link on WhatsApp" });
  await whatsapp.waitFor();
  const href = decodeURIComponent(await whatsapp.getAttribute("href"));
  assert.match(href, /^https:\/\/wa\.me\/\?text=Namaskara Demo Loader/);
  assert.ok(href.includes(`${BASE}/staff/documents?open=demo-2`));

  // The send form: who signs, blanks, then a preview of the person's own text.
  await page.getByTestId("new-document").click();
  assert.equal(await page.getByTestId("send-problem").innerText(), "Choose who signs");
  await page.getByLabel("What is it").selectOption("appointment_letter");
  await page.getByRole("tab", { name: "Staff" }).waitFor();
  assert.equal(await page.getByRole("tab", { name: "Staff" }).getAttribute("aria-selected"), "true", "a staff letter goes to staff");
  await page.getByText("Demo Loader", { exact: true }).click();
  assert.match(await page.getByTestId("send-problem").innerText(), /Fill in the blanks/);
  const body = page.getByLabel("Text");
  await body.fill((await body.inputValue()).replace("____", "15,000"));
  await page.getByTestId("send-preview").waitFor();
  const preview = await page.getByTestId("send-preview").innerText();
  assert.match(preview, /Appointment letter - Demo Loader/);
  assert.match(preview, /Dear Demo Loader/);
  assert.match(preview, /as Loader at the Challakere Godown of Grain Bazar/);
  assert.match(preview, /from 1 November 2026/);
  assert.equal(await page.getByTestId("send-problem").count(), 0);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText("Demo only: nothing was sent.").waitFor();
  await context.close();
});
