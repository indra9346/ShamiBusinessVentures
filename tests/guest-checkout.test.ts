import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GUEST_GST_NOTE, GUEST_ORDERS_NOTE, GUEST_SIGN_OUT_CONFIRM, cleanIndianMobile, guestProblem, orderQrLink } from "../src/lib/guest-checkout.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("a guest's mobile: 10 digits starting 6-9, typed any common way", () => {
  assert.equal(cleanIndianMobile("9876543210"), "9876543210");
  assert.equal(cleanIndianMobile("+91 98765 43210"), "9876543210");
  assert.equal(cleanIndianMobile("09876543210"), "9876543210");
  assert.equal(cleanIndianMobile("98765-43210"), "9876543210");
  assert.equal(cleanIndianMobile("5876543210"), null, "Indian mobiles start 6-9");
  assert.equal(cleanIndianMobile("12345"), null);
  assert.equal(cleanIndianMobile(""), null);
});

test("a guest's details: plain reasons, or null", () => {
  assert.equal(guestProblem("", "9876543210"), "Enter your name");
  assert.equal(guestProblem(" R ", "9876543210"), "Enter your name");
  assert.equal(guestProblem("12345", "9876543210"), "Enter your name in letters");
  assert.equal(guestProblem("x".repeat(81), "9876543210"), "The name is too long");
  assert.equal(guestProblem("Ravi Kumar", "123"), "Enter a 10-digit mobile number");
  assert.equal(guestProblem("ರವಿ", "9876543210"), null, "a Kannada name is fine");
  assert.equal(guestProblem("Ravi Kumar", "+91 98765 43210"), null);
});

test("a product's scan-to-order QR opens its page on the live site", () => {
  assert.equal(orderQrLink("https://grainbazar.com/", "ZI-3579709000003476243"), "https://grainbazar.com/product/ZI-3579709000003476243");
  assert.equal(orderQrLink("https://grainbazar.com", "A B"), "https://grainbazar.com/product/A%20B");
});

test("the screens and the database follow the rules (source checks)", () => {
  const checkout = read("src/routes/checkout.tsx");
  assert.ok(!/navigate\(\{ to: "\/login", search: \{ next: "\/checkout"/.test(checkout), "no automatic jump to the login page");
  assert.match(checkout, /<GuestOrLogin productId=\{productId\} \/>/);
  assert.match(checkout, /!addressOutside && user\.guest && \(/, "a guest gets the GST note");
  assert.match(checkout, /!addressOutside && !user\.guest && \(\(\) => \{/, "and no GST bill tick");
  assert.match(read("src/routes/login.tsx"), /user\?\.role !== "customer" \|\| user\.guest\) return;/, "a guest who opens the login page is not sent back");
  const store = read("src/lib/store.tsx");
  assert.match(store, /signInAnonymously\(\{ options: \{ data: \{ full_name: cleanName, phone: mobile \} \} \}\)/);
  assert.match(store, /const guest = authUser\.is_anonymous === true;/);
  assert.match(read("src/components/panel/PanelLayout.tsx"), /user\?\.guest && !window\.confirm\(t\(GUEST_SIGN_OUT_CONFIRM\)\)/);
  assert.match(read("src/routes/account.orders.tsx"), /\{user\?\.guest && \(/);
  assert.match(read("src/routes/admin.products.$id.tsx"), /<OrderQrPanel productId=\{product\.id\} productName=\{product\.name\} \/>/);
  const sql = read("supabase/migrations/20261207170000_guest_orders_no_gst_bill.sql");
  assert.match(sql, /auth\.jwt\(\) ->> 'is_anonymous'/);
  assert.match(sql, /CREATE TRIGGER orders_refuse_guest_gst_bill/);
});

test("Kannada for every new line", async () => {
  const { kn } = await import("../src/lib/i18n-kn.ts");
  for (const word of [GUEST_GST_NOTE, GUEST_ORDERS_NOTE, GUEST_SIGN_OUT_CONFIRM, "Order without login", "Continue without login", "Log in for a GST bill",
    "Need a GST bill, or have an account?", "Enter a 10-digit mobile number", "Enter your name in letters", "Scan to order", "Download QR (PNG)",
    "A GST bill needs a login. Log in or create an account with your mobile number, or order without a GST bill."]) {
    assert.ok(kn[word], word);
  }
});
