// Phone review 4 (client and reviewer, 29 Dec 2026): installs counted, spend = invoices, one number for price updates.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { invoicedSpend } from "../src/lib/invoice-visibility.ts";
import { appPlatform, installReportDue } from "../src/lib/pwa.ts";
import { kn } from "../src/lib/i18n-kn.ts";

const read = (file: string) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");

test("Total Spend is the invoices added up: not cancelled, expired, refunded or unpaid orders", () => {
  assert.equal(invoicedSpend([
    { orderStatus: "Delivered", payment: "Paid", amount: 1000.5 },
    { orderStatus: "Payment Confirmed", payment: "Paid", amount: 200 },
    { orderStatus: "Placed", payment: "Paid", amount: 1 },
    { orderStatus: "Cancelled", payment: "Paid", amount: 5000 },
    { orderStatus: "Cancelled", payment: "Pending", amount: 5000 },
    { orderStatus: "Payment Expired", payment: "Pending", amount: 5000 },
    { orderStatus: "Delivered", payment: "Refunded", amount: 5000 },
  ]), 1200.5);
  assert.match(read("src/routes/account.tsx"), /const totalSpend = invoicedSpend\(/);
  assert.match(read("src/lib/store.tsx"), /spend: invoicedSpend\(/);
});

test("installs: which phone, and when an open is worth telling again", () => {
  assert.equal(appPlatform("Mozilla/5.0 (Linux; Android 14; Pixel 7)", 5), "android");
  assert.equal(appPlatform("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", 5), "iphone");
  assert.equal(appPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5), "iphone", "an iPad");
  assert.equal(appPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0), "computer");
  assert.equal(appPlatform("Mozilla/5.0 (Windows NT 10.0)", 0), "computer");
  assert.equal(installReportDue(null, "2026-12-29|"), true);
  assert.equal(installReportDue("2026-12-29|", "2026-12-29|"), false);
  assert.equal(installReportDue("2026-12-29|", "2026-12-29|u1"), true, "they signed in");
  assert.equal(installReportDue("2026-12-29|u1", "2026-12-29|"), false, "they signed out");
  assert.equal(installReportDue("2026-12-28|u1", "2026-12-29|u1"), true);
});

test("the install window is small, over a dimmed page, with Install and Close, and waits for other windows", () => {
  const banner = read("src/components/site/PwaInstallBanner.tsx");
  assert.match(banner, /<DialogContent data-install-offer=""/);
  assert.match(banner, />Close<\/button>/);
  assert.match(banner, /reportAppInstall\("installed", userId\)/);
  assert.match(banner, /if \(openedAsApp\(\)\) void reportAppInstall\("opened", userId\)/);
  assert.match(banner, /document\.querySelector\('\[role="dialog"\]/);
});

test("phones: no cart in the top bar, the area card closes with a real button", () => {
  assert.match(read("src/components/site/SiteHeader.tsx"), /className="group relative hidden h-10 [^"]*sm:flex"/);
  assert.doesNotMatch(read("src/components/site/DeliveryLocationBar.tsx"), /Just browsing, hide this/);
  assert.match(read("src/components/site/NotInYourArea.tsx"), /Continue browsing/);
});

test("price updates: one number per account, remembered on the device for others", () => {
  const form = read("src/components/site/PriceAlertsSignup.tsx");
  assert.match(form, /if \(signedIn\) \{\n\s+await setMyPriceAlerts\(true, phone, godown\?\.id \?\? null, name\);/);
  assert.match(form, /rememberDevicePriceAlerts\(name, phone\)/);
  const sql = read("supabase/migrations/20261229120000_app_installs_and_my_price_alerts.sql");
  assert.match(sql, /DROP FUNCTION IF EXISTS public\.set_my_price_alerts\(boolean, text, text\);/);
  assert.match(sql, /REVOKE ALL ON public\.app_installs FROM PUBLIC, anon, authenticated;/);
});

test("Kannada", () => {
  for (const text of ["Install the Grain Bazar app", "Close", "Continue browsing", "Save changes", "Stop price updates", "App installs", "Filters", "Paid by"]) assert.ok(kn[text], text);
});
