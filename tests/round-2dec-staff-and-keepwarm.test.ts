import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { keepWarmSockets, socketHost } from "../src/lib/keep-warm.ts";
import { leftOn, registerMark, summarisePeriod } from "../src/lib/attendance.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const DIR = "/usr/local/lsws/extapp-sock";

test("keep-awake: the site's own LiteSpeed sockets (bare and www), only those that exist", () => {
  const exists = new Set([`${DIR}/grainbazar.com:_.sock`, `${DIR}/www.grainbazar.com:_.sock`]);
  const found = keepWarmSockets({ SITE_URL: "https://grainbazar.com" }, (path) => exists.has(path));
  assert.deepEqual(found.map((s) => s.host), ["grainbazar.com", "www.grainbazar.com"]);
  assert.equal(found[0]!.path, `${DIR}/grainbazar.com:_.sock`);
  // A socket named in the environment (LiteSpeed's own) comes first; no file, no target.
  const named = keepWarmSockets({ SITE_URL: "https://grainbazar.com", LSNODE_SOCKET: `${DIR}/dimgrey-albatross-569783.hostingersite.com:_.sock` },
    (path) => path.includes("dimgrey") || path.endsWith("/grainbazar.com:_.sock"));
  assert.deepEqual(named.map((s) => s.host), ["dimgrey-albatross-569783.hostingersite.com", "grainbazar.com"]);
  assert.deepEqual(keepWarmSockets({ SITE_URL: "https://grainbazar.com" }, () => false), [], "nothing on disk: falls back to the address");
  assert.deepEqual(keepWarmSockets({ KEEP_WARM_URL: "off" }, () => true), [], "switched off");
  assert.equal(socketHost(`${DIR}/www.grainbazar.com:_.sock`), "www.grainbazar.com");
  assert.equal(socketHost("/tmp/other.sock"), null);
});

test("keep-awake is wired: socket first, the public address only as a fallback, logged once", () => {
  const src = read("src/lib/storefront-snapshot.functions.ts");
  assert.match(src, /keepWarmSockets\(process\.env,/);
  assert.match(src, /socketPath: target\.path, path: "\/robots\.txt"/);
  assert.match(src, /source: "keep-warm", event: "start", via: sockets\.length \? "socket" : "url"/);
});

test("staff who left: days after their leaving day are blank, not Absent", () => {
  const today = "2026-12-20";
  assert.equal(leftOn({ status: "inactive", updated_at: "2026-12-10T05:00:00Z" }), "2026-12-10");
  assert.equal(leftOn({ status: "inactive", updated_at: "2026-12-09T20:00:00Z" }), "2026-12-10", "01:30 IST on 10 Dec");
  assert.equal(leftOn({ status: "active", updated_at: "2026-12-10T05:00:00Z" }), "");
  assert.equal(registerMark("2026-12-09", undefined, [], today, { left: "2026-12-10" }), "A", "absent before leaving");
  assert.equal(registerMark("2026-12-11", undefined, [], today, { left: "2026-12-10" }), "", "blank after leaving");
  const dates = Array.from({ length: 20 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);
  const { summary } = summarisePeriod(dates, [], [], today, { left: "2026-12-10" });
  assert.equal(summary.absent, 10, "only 1-10 Dec count as absent, not the 10 days after");
});

test("staff access requests: login page form, admin panel, admin-only server functions", () => {
  const login = read("src/routes/staff.login.tsx");
  assert.match(login, /New staff\? Request access/);
  assert.match(login, /<StaffAccessRequestForm initialPhone=\{phone\} \/>/);
  const form = read("src/components/attendance/StaffAccessRequestForm.tsx");
  assert.match(form, /supabase\.rpc\("request_staff_access", \{ _name: name\.trim\(\), _phone: mobile, _branch_id: godown/);
  for (const reply of ["requested", "already_requested", "already_staff"]) assert.match(form, new RegExp(`${reply}: \\{ title:`));
  const manager = read("src/components/attendance/AttendanceManager.tsx");
  assert.match(manager, /\{viewer === "admin" && <StaffAccessRequests godowns=\{desk\.godowns\} onChanged=\{desk\.load\} \/>\}/);
  const server = read("src/lib/attendance.functions.ts");
  for (const name of ["approveStaffAccessRequest", "rejectStaffAccessRequest"]) {
    const body = server.slice(server.indexOf(`export const ${name}`), server.indexOf(`export const ${name}`) + 1500);
    assert.match(body, /await ensureAdmin\(context\.supabase, context\.userId\);/, `${name} is for admins only`);
    assert.match(body, /\.eq\("status", "pending"\)/, `${name} only decides an open request`);
  }
  assert.match(server, /const created = await createEmployee\(db, \{ branchId: data\.branchId, name: data\.name, phone: request\.phone/, "the mobile comes from the request, not the form");
  const sql = read("supabase/migrations/20261202160000_staff_access_requests.sql");
  assert.match(sql, /REVOKE ALL ON public\.staff_access_requests FROM PUBLIC, anon, authenticated;/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.request_staff_access\(text, text, text, text, text\) TO anon, authenticated, service_role;/);
  const kn = read("src/lib/i18n-kn.ts");
  assert.match(kn, /"New staff\? Request access": "/, "Kannada for godown staff");
});

test("Zoho sales order date is the Indian date the order was placed", () => {
  const src = read("src/lib/zoho-commerce.functions.ts");
  assert.match(src, /new Date\(Date\.parse\(String\(order\.created_at\)\) \+ 5\.5 \* 60 \* 60 \* 1000\)\.toISOString\(\)\.slice\(0, 10\)/);
  assert.ok(!src.includes("date: datePart(order.created_at, new Date().toISOString().slice(0, 10))"));
  const at = Date.parse("2026-11-30T19:15:00Z"); // 1 Dec, 00:45 IST
  assert.equal(new Date(at + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10), "2026-12-01");
});

test("godown filters and stock cards (source checks)", () => {
  const upi = read("src/routes/admin.upi-payments.tsx");
  assert.match(upi, /const submissions = allSubmissions\.filter\(\(s\) => inBranch\(s\.orderNo\)\);/);
  assert.match(upi, /hold\.status === AWAITING_PAYMENT && inBranch\(hold\.orderNo\)/);
  const manager = read("src/components/attendance/AttendanceManager.tsx");
  assert.equal((manager.match(/useState\(\(\) => headerGodown\(desk\)\)/g) ?? []).length, 2, "register and reports start on the header godown");
  const batches = read("src/routes/admin.batches.tsx");
  assert.match(batches, /\.filter\(\(row\) => \(row\.batch\.stage \?\? "received"\) === "received"\);/, "units on hand leave out pre-orders");
});

test("partner dashboard: only open checkouts count as waiting for payment; ended ones are shown apart", () => {
  const src = read("src/routes/partner.index.tsx");
  assert.match(src, /payments: rows\(payments\)\.filter\(\(row\) => row\["status"\] !== "Payment Expired"\)\.length,/);
  assert.match(src, /ended without payment/);
});
