#!/usr/bin/env node
// Smoke test of the live site right after a deploy (2 Dec 2026). Read-only: it only GETs public pages and their
// JavaScript files, and checks one API answers 401 without its key. No sign-in, nothing written.
//
//   node scripts/smoke-live.mjs                  (https://grainbazar.com)
//   SMOKE_URL=https://www.grainbazar.com node scripts/smoke-live.mjs
//
// Exit code 0 = every check passed. Right after a Hostinger redeploy the site can answer 504 for about a minute:
// the script retries each page a few times.
const BASE = (process.env.SMOKE_URL ?? "https://grainbazar.com").replace(/\/+$/, "");
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`); };

async function get(path, tries = 4) {
  let last;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      const started = Date.now();
      const response = await fetch(`${BASE}${path}`, { headers: { "User-Agent": "Mozilla/5.0 (GrainBazar smoke test)" }, redirect: "follow", signal: AbortSignal.timeout(60_000) });
      const body = await response.text();
      last = { status: response.status, body, ms: Date.now() - started };
      if (response.status < 500) return last;
    } catch (error) {
      last = { status: 0, body: String(error), ms: 0 };
    }
    await new Promise((resolve) => setTimeout(resolve, 15_000));
  }
  return last;
}

const chunksOf = (html) => [...new Set([...html.matchAll(/\/assets\/[A-Za-z0-9._-]+\.js/g)].map((m) => m[0]))];

// 1. Public pages and panel entry pages answer.
const pages = ["/", "/shop", "/cart", "/how-to-order", "/login", "/register", "/admin/login", "/partner/login", "/staff/login", "/admin/dashboard", "/admin/reports", "/admin/business-report", "/admin/godown-report", "/admin/partner-report", "/admin/orders", "/admin/batches", "/admin/documents", "/partner/documents", "/staff/documents", "/sitemap.xml"];
const html = {};
for (const path of pages) {
  const page = await get(path);
  html[path] = page.body;
  check(`GET ${path}`, page.status === 200, `${page.status}, ${page.ms} ms`);
}
check("home page carries the catalogue", /Grain Bazar/i.test(html["/"] ?? "") && (html["/"] ?? "").length > 20_000, `${(html["/"] ?? "").length} bytes`);

// 2. Every script the home and dashboard pages load is served.
const scripts = [...new Set([...chunksOf(html["/"] ?? ""), ...chunksOf(html["/admin/dashboard"] ?? "")])];
let missing = 0;
for (const script of scripts) {
  const response = await fetch(`${BASE}${script}`, { signal: AbortSignal.timeout(60_000) }).catch(() => null);
  if (!response || response.status !== 200) missing += 1;
}
check("page scripts load", scripts.length > 0 && missing === 0, `${scripts.length - missing}/${scripts.length}`);

// 3. The 2 Dec 2026 report fixes are in the live code (Hostinger builds its own file names, so look for words).
// Every script the site ships: the ones the pages name, and the ones the entry script loads later.
const allScripts = new Set(scripts);
const texts = new Map();
const textOf = async (name) => {
  if (!texts.has(name)) texts.set(name, await (await fetch(`${BASE}${name}`, { signal: AbortSignal.timeout(60_000) })).text().catch(() => ""));
  return texts.get(name);
};
for (const name of [...allScripts].filter((n) => /\/index-/.test(n)))
  for (const m of (await textOf(name)).matchAll(/assets\/[A-Za-z0-9._-]+\.js/g)) allScripts.add(`/${m[0]}`);
async function chunkHas(_pagePath, chunkPattern, words) {
  const names = [...allScripts].filter((name) => chunkPattern.test(name));
  for (const name of [...names, ...[...allScripts].filter((n) => !names.includes(n))]) {
    const text = await textOf(name);
    if (words.every((word) => text.includes(word))) return name;
  }
  return "";
}
const expectations = [
  ["/admin/dashboard", /admin\.dashboard/, ["Sales (Order Value)", "Recorded in this period"], "dashboard counts money on the day it was paid"],
  ["/admin/reports", /admin\.reports/, ["Product Sales (what each line sold for)", "Money received"], "reports: product sales as sold, money received"],
  ["/admin/godown-report", /admin\.godown-report/, ["To refund", "before profit share"], "godown report: batch cost, to refund, profit share label"],
  ["/admin/orders", /admin\.orders/, ["All except cancelled", " listed · "], "orders list: not-cancelled filter and total line"],
  ["/admin/business-report", /admin\.business-report/, ["Whole company from Zoho Books", "With balance due"], "business report (Zoho Books, all locations)"],
  // 3 Dec 2026: online signatures from partners and staff.
  ["/admin/documents", /admin\.documents/, ["Send a document to sign", "Send link on WhatsApp"], "documents to sign: head office page"],
  ["/partner/documents", /SignerDocuments|partner\.documents|staff\.documents/, ["I won't sign this", "Open the attached file first."], "documents to sign: partner and staff signing page"],
];
for (const [path, pattern, words, label] of expectations) {
  const found = await chunkHas(path, pattern, words);
  check(label, Boolean(found), found || "words not found in the page's own script");
}
const filterBar = await chunkHas("/admin/dashboard", /ReportFilterBar|admin\.dashboard|index/, ["Financial Year", "Last Month"]);
check("period filter offers Last Month and Financial Year", Boolean(filterBar), filterBar);

// 4. A protected API refuses without its key (the server is up and guarding it).
const bankAlert = await fetch(`${BASE}/api/payments/bank-alert`, { method: "POST", body: "{}", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(60_000) }).catch(() => null);
check("bank-alert API refuses without a key", bankAlert?.status === 401, String(bankAlert?.status ?? "no answer"));

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed on ${BASE}`);
process.exit(failed.length ? 1 : 0);
