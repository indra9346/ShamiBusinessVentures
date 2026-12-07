import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_PRICE_ALERT_SETTINGS, MAX_LINES, PRICE_SOURCE_LABEL, PRICE_STATUS_LABEL, RECIPIENT_LABEL, STOP_LINE, WHATSAPP_ENV,
  changeConcerns, cleanPriceAlertSettings, godownLabel, godownsOfChange, indianMobileOf, latestPerProduct, priceAlertMessage,
  priceAlertSettingsProblem, priceAlertSignupProblem, priceAlertSignupReply, priceMove, priceRecipients, priceTemplateValues,
  rupeeText, whatsappNumber, whatsappOutcome, whatsappShareLink, whatsappTemplateRequest,
  type PriceAlertSubscriber, type PriceChange, type PriceGodown, type PricePartner,
} from "../src/lib/price-alert-rules.ts";
import {
  DEFAULT_BURST_LIMIT, DEFAULT_PAUSE_TEXT, ORDERS_PER_CHECKOUT_CEILING, ORDER_CONTROL_LABEL, SAME_CHECKOUT_MS, blockActive,
  burstLimitProblem, burstLimitText, burstRetryAt, busyText, cleanOrderBurstLimit, cleanOrderPause, cleanOrderPermission, indiaDate,
  indiaTime, indiaToday, isOrderBlockedError, orderRefusalTitle, orderingStatus, pausedText, restrictProblem, untilEndOfDay,
} from "../src/lib/order-control-rules.ts";
import { kn } from "../src/lib/i18n-kn.ts";
import { loadKannada, translateText } from "../src/lib/i18n-core.ts";

// Owner, 5 Dec 2026 (WhatsApp): "If price update in app get notification on whatsapp" and "Need option to restrict
// orders customer wise and separate and in restrict in one go option"; then "one guy placed 6 orders in 3 mins".

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const MIGRATION = read("supabase/migrations/20261205120000_price_alerts_and_order_controls.sql");
// Test mobiles, made here so no literal number sits in the file.
const mobile = (n: number) => String(9_000_000_000 + n);

const GODOWNS: PriceGodown[] = [
  { id: "BR-CLK", name: "Grain Bazar Challakere Godown", city: "Challakere", hasPriceList: false },
  { id: "BR-HUB", name: "Grain Bazar Hubli Godown", city: "Hubli", hasPriceList: true },
  { id: "BR-OLD", name: "Old Godown", active: false, hasPriceList: false },
];
let nextId = 1;
const change = (over: Partial<PriceChange>): PriceChange => ({
  id: nextId++, productId: "P-1", productName: "Sona Masoori Rice 25 kg", branchId: null, oldPrice: 1450, newPrice: 1420,
  source: "admin", changedByName: "Admin", status: "new", handledByName: "", handledAt: null,
  changedAt: "2026-12-05T06:00:00.000Z", ...over,
});
const subscriber = (over: Partial<PriceAlertSubscriber>): PriceAlertSubscriber => ({
  id: `S-${nextId++}`, userId: null, name: "Ravi Kumar", phone: mobile(11), branchId: null, source: "website",
  consentAt: "2026-12-01T06:00:00.000Z", consentNote: "", active: true, stoppedAt: null, stoppedByName: "", stopReason: "",
  createdAt: "2026-12-01T06:00:00.000Z", ...over,
});

test("settings are cleaned and checked before automatic sending is switched on", () => {
  assert.deepEqual(cleanPriceAlertSettings(null), { ...DEFAULT_PRICE_ALERT_SETTINGS });
  const s = cleanPriceAlertSettings({ auto: "yes", templateName: " Grain-Bazar Price_Update ", templateLanguage: "en_US!", toPartners: false, since: "nonsense" });
  assert.equal(s.auto, false, "only a real true switches it on");
  assert.equal(s.templateName, "grainbazarprice_update");
  assert.equal(s.templateLanguage, "en_US");
  assert.equal(s.toPartners, false);
  assert.equal(s.toHeadOffice, true);
  assert.equal(s.since, "");

  const on = { ...DEFAULT_PRICE_ALERT_SETTINGS, auto: true, templateName: "grain_bazar_price_update" };
  assert.equal(priceAlertSettingsProblem({ ...DEFAULT_PRICE_ALERT_SETTINGS }, false), "", "off needs no keys");
  assert.match(priceAlertSettingsProblem(on, false), new RegExp(WHATSAPP_ENV.token));
  assert.equal(priceAlertSettingsProblem(on, true), "");
  assert.match(priceAlertSettingsProblem({ ...on, templateName: "" }, true), /template/);
  assert.match(priceAlertSettingsProblem({ ...on, toHeadOffice: false, toPartners: false, toCustomers: false }, true), /who gets/);
  assert.match(priceAlertSettingsProblem({ ...on, headOfficePhone: "12345" }, true), /head office/);
});

test("Indian mobiles are read the way people type them", () => {
  const m = mobile(42);
  for (const typed of [m, `+91 ${m.slice(0, 5)} ${m.slice(5)}`, `0${m}`, `91-${m}`]) assert.equal(indianMobileOf(typed), m, typed);
  assert.equal(indianMobileOf("12345"), "");
  assert.equal(indianMobileOf(`5${m.slice(1)}`), "", "Indian mobiles start 6-9");
  assert.equal(whatsappNumber(m), `91${m}`);
  assert.equal(whatsappNumber(""), "");
});

test("prices, moves and godowns read the way the owner says them", () => {
  assert.equal(rupeeText(1450), "₹1,450");
  assert.equal(rupeeText(98.04), "₹98.04");
  assert.deepEqual(priceMove({ oldPrice: 1450, newPrice: 1420 }), { direction: "down", diff: -30, percent: 2.1 });
  assert.equal(priceMove({ oldPrice: 100, newPrice: 110 }).direction, "up");

  const base = change({ branchId: null });
  assert.deepEqual(godownsOfChange(base, GODOWNS).map((g) => g.id), ["BR-CLK"], "catalogue price: godowns without a price list, active only");
  assert.deepEqual(godownsOfChange(change({ branchId: "BR-HUB" }), GODOWNS).map((g) => g.id), ["BR-HUB"]);
  assert.equal(godownLabel(GODOWNS.slice(0, 2)), "Challakere, Hubli");
  assert.equal(changeConcerns(base, "BR-CLK", GODOWNS), true);
  assert.equal(changeConcerns(base, "BR-HUB", GODOWNS), false, "Hubli has its own Zoho price list");
  assert.equal(changeConcerns(change({ branchId: "BR-HUB" }), "BR-HUB", GODOWNS), true);
  assert.equal(changeConcerns(base, null, GODOWNS), true, "unknown godown: every change");
});

test("the WhatsApp message lists each product once with old and new price, a link and how to stop", () => {
  const older = change({ productId: "P-1", newPrice: 1430, changedAt: "2026-12-05T05:00:00.000Z" });
  const newer = change({ productId: "P-1", newPrice: 1420, changedAt: "2026-12-05T06:00:00.000Z" });
  const dal = change({ productId: "P-2", productName: "Toor Dal 1 kg", branchId: "BR-HUB", oldPrice: 140, newPrice: 152.5 });
  assert.equal(latestPerProduct([older, newer, dal]).length, 2);

  const text = priceAlertMessage({ changes: [older, newer, dal], godowns: GODOWNS, siteUrl: "https://grainbazar.com/", now: new Date("2026-12-05T06:30:00.000Z"), greetingName: "Ravi Kumar" });
  const lines = text.split("\n");
  assert.equal(lines[0], "Hello Ravi,");
  assert.equal(lines[1], "*Grain Bazar price update* (5 Dec 2026)");
  assert.ok(text.includes("• Sona Masoori Rice 25 kg: ₹1,450 → *₹1,420* ▼ (Challakere)"), text);
  assert.ok(text.includes("• Toor Dal 1 kg: ₹140 → *₹152.50* ▲ (Hubli)"), text);
  assert.ok(text.includes("https://grainbazar.com/product/P-1"));
  assert.ok(!text.includes("*₹1,430*"), "the older change of the same product is replaced");
  assert.equal(lines.at(-1), STOP_LINE);

  const many = Array.from({ length: MAX_LINES + 4 }, (_, i) => change({ productId: `M-${i}`, productName: `Item ${String(i).padStart(2, "0")}` }));
  const long = priceAlertMessage({ changes: many, godowns: GODOWNS, siteUrl: "https://grainbazar.com", now: new Date() });
  assert.ok(long.includes("…and 4 more on the website."));
  assert.ok(long.includes("Order: https://grainbazar.com"));
  assert.ok(!long.includes("/product/"), "many products: one website link, not one per product");
  assert.equal(priceAlertMessage({ changes: [], godowns: GODOWNS, siteUrl: "x", now: new Date() }), "");
});

test("template values obey WhatsApp's rules: one line, no tabs, at most 1,024 letters", () => {
  const one = priceTemplateValues([change({ productId: "P 9", productName: "Rice\nnew\tcrop" })], GODOWNS, "https://grainbazar.com/");
  assert.equal(one[1], "https://grainbazar.com/product/P%209");
  assert.ok(!/[\n\t]| {4,}/.test(one[0]), one[0]);
  const many = Array.from({ length: 80 }, (_, i) => change({ productId: `Q-${i}`, productName: `Long product name number ${i} with extra words` }));
  const [text, link] = priceTemplateValues(many, GODOWNS, "https://grainbazar.com/");
  assert.ok(text.length <= 1024, String(text.length));
  assert.match(text, /; and \d+ more$/);
  assert.equal(link, "https://grainbazar.com");
});

test("wa.me links open a chat with the message, or WhatsApp's own list for groups", () => {
  const m = mobile(7);
  assert.equal(whatsappShareLink(m, "Hi & bye"), `https://wa.me/91${m}?text=Hi%20%26%20bye`);
  assert.equal(whatsappShareLink(null, "Hi"), "https://wa.me/?text=Hi");
  assert.equal(whatsappShareLink("123", "Hi"), "", "no link to a broken number");
});

test("recipients: head office first, partners and customers of the godown concerned, one message per mobile", () => {
  const clk = change({ productId: "P-1", branchId: null });
  const hub = change({ productId: "P-2", branchId: "BR-HUB" });
  const partners: PricePartner[] = [
    { id: "CP-1", name: "Ramesh (Challakere partner)", phone: mobile(21), branchId: "BR-CLK" },
    { id: "CP-2", name: "Hubli partner", phone: mobile(22), branchId: "BR-HUB" },
  ];
  const subscribers = [
    subscriber({ name: "Lakshmi Stores", phone: mobile(31), branchId: "BR-HUB" }),
    subscriber({ name: "Mohan Traders", phone: mobile(32), active: false }),
    subscriber({ name: "Same as partner", phone: `+91 ${mobile(21)}`, branchId: "BR-CLK" }),
    subscriber({ name: "Anywhere", phone: mobile(33), branchId: null }),
  ];
  const all = priceRecipients({ changes: [clk], godowns: GODOWNS, subscribers, partners, headOfficePhone: mobile(1), settings: DEFAULT_PRICE_ALERT_SETTINGS });
  assert.deepEqual(all.map((r) => `${r.kind}:${r.name}`), ["head_office:Head office", "partner:Ramesh (Challakere partner)", "customer:Anywhere"],
    "Hubli people get nothing about a Challakere price; a stopped customer and a repeated number are left out");
  const both = priceRecipients({ changes: [clk, hub], godowns: GODOWNS, subscribers, partners, headOfficePhone: mobile(1), settings: DEFAULT_PRICE_ALERT_SETTINGS });
  assert.equal(both.find((r) => r.name === "Lakshmi Stores")?.changes.length, 1);
  assert.equal(both.find((r) => r.kind === "head_office")?.changes.length, 2);
  const onlyCustomers = priceRecipients({ changes: [clk], godowns: GODOWNS, subscribers, partners, headOfficePhone: mobile(1), settings: { toHeadOffice: false, toPartners: false, toCustomers: true } });
  assert.deepEqual(onlyCustomers.map((r) => r.name), ["Same as partner", "Anywhere"]);
});

test("the Cloud API request carries the template and the key only in the header; answers never echo it", () => {
  const key = ["test", "token", String(Date.now())].join("-");
  const { url, init } = whatsappTemplateRequest({ token: key, phoneNumberId: "1234567890", to: mobile(5), templateName: "grain_bazar_price_update", language: "en", values: ["a", "b"] });
  assert.equal(url, "https://graph.facebook.com/v21.0/1234567890/messages");
  assert.equal(init.headers.authorization, `Bearer ${key}`);
  assert.ok(!init.body.includes(key));
  const body = JSON.parse(init.body);
  assert.equal(body.to, `91${mobile(5)}`);
  assert.equal(body.template.name, "grain_bazar_price_update");
  assert.deepEqual(body.template.components[0].parameters, [{ type: "text", text: "a" }, { type: "text", text: "b" }]);

  assert.deepEqual(whatsappOutcome(200, { messages: [{ id: "wamid.1" }] }), { ok: true, id: "wamid.1" });
  const refused = whatsappOutcome(400, { error: { code: 132001, message: "Template name does not exist" } });
  assert.equal(refused.ok, false);
  assert.ok(!refused.ok && refused.reason === "WhatsApp refused (HTTP 400, code 132001): Template name does not exist");
});

test("the shopper's sign-up form says what is missing and how it went", () => {
  assert.equal(priceAlertSignupProblem({ name: " ", phone: mobile(1), consent: true }), "Enter your name");
  assert.equal(priceAlertSignupProblem({ name: "Ravi", phone: "12", consent: true }), "Enter a valid 10-digit mobile number");
  assert.equal(priceAlertSignupProblem({ name: "Ravi", phone: mobile(1), consent: false }), "Tick the box so we may send you price messages on WhatsApp");
  assert.equal(priceAlertSignupProblem({ name: "Ravi", phone: mobile(1), consent: true }), null);
  assert.match(priceAlertSignupReply("already_subscribed"), /already/);
  assert.match(priceAlertSignupReply("subscribed"), /^Done\./);
});

test("order restrictions: last day in India, checks before saving, and the badge", () => {
  assert.equal(untilEndOfDay("2026-12-15"), "2026-12-15T18:29:59.999Z", "end of 15 Dec in India");
  assert.equal(untilEndOfDay(""), "");
  assert.equal(untilEndOfDay("15/12/2026"), "");
  assert.equal(indiaToday(Date.parse("2026-12-05T19:00:00.000Z")), "2026-12-06", "00:30 on 6 Dec in India");
  assert.equal(indiaDate("2026-12-15T18:29:59.999Z"), "15 Dec 2026");

  const now = Date.parse("2026-12-05T06:00:00.000Z");
  assert.equal(restrictProblem({ count: 0, reason: "late payments", untilDay: "" }, now), "Choose at least one customer");
  assert.equal(restrictProblem({ count: 2001, reason: "late payments", untilDay: "" }, now), "Choose at most 2,000 customers at a time");
  assert.match(String(restrictProblem({ count: 1, reason: " a ", untilDay: "" }, now)), /reason/);
  assert.equal(restrictProblem({ count: 1, reason: "x".repeat(301), untilDay: "" }, now), "Keep the reason under 300 letters");
  assert.equal(restrictProblem({ count: 1, reason: "late payments", untilDay: "2026-12-04" }, now), "The last day must be today or later");
  assert.equal(restrictProblem({ count: 1, reason: "late payments", untilDay: "2026-12-05" }, now), null, "today is allowed");
  assert.equal(restrictProblem({ count: 3, reason: "late payments", untilDay: "" }, now), null);

  assert.equal(blockActive({ until: null }, now), true);
  assert.equal(blockActive({ until: "2026-12-05T05:00:00.000Z" }, now), false, "past its last day it ends by itself");
  assert.deepEqual(orderingStatus(undefined, now), { restricted: false, label: "Can order" });
  assert.deepEqual(orderingStatus({ until: null }, now), { restricted: true, label: "Restricted" });
  assert.deepEqual(orderingStatus({ until: "2026-12-15T18:29:59.999Z" }, now), { restricted: true, label: "Restricted until 15 Dec 2026" });
  assert.deepEqual(ORDER_CONTROL_LABEL, { restricted: "Restricted", allowed: "Allowed again", paused: "Store paused", resumed: "Store resumed", limit: "Order limit changed", daily_limit: "Daily limit" });
});

test("the pause and permission answers are read safely, and the refusal is recognised", () => {
  assert.deepEqual(cleanOrderPause(undefined), { paused: false, message: "", since: null, byName: "" });
  assert.equal(cleanOrderPause({ paused: "true" }).paused, false);
  assert.equal(cleanOrderPermission(null).allowed, true, "no answer: never block a shopper by mistake");
  assert.deepEqual(cleanOrderPermission({ allowed: false, paused: true, message: "  x  ", until: "bad" }), { allowed: false, paused: true, busy: false, message: "x", until: null });
  assert.equal(cleanOrderPermission({ allowed: false, busy: true, message: "wait" }).busy, true);
  assert.equal(pausedText(""), `New orders are paused for now. ${DEFAULT_PAUSE_TEXT} You can still look around.`);
  assert.equal(pausedText(" Back on Monday. "), "New orders are paused for now. Back on Monday. You can still look around.");
  assert.equal(isOrderBlockedError({ message: "anything", hint: "order_blocked" }), true);
  assert.equal(isOrderBlockedError({ message: pausedText("") }), true);
  assert.equal(isOrderBlockedError({ message: "Ordering is on hold for your account. You can still look around." }), true);
  assert.equal(isOrderBlockedError({ message: busyText(Date.UTC(2026, 11, 5, 12, 0), "") }), true);
  assert.equal(isOrderBlockedError({ message: "Only 2 left" }), false);
  assert.equal(orderRefusalTitle({ paused: true, busy: false }), "Orders are paused");
  assert.equal(orderRefusalTitle({ paused: false, busy: true }), "Please wait a few minutes");
  assert.equal(orderRefusalTitle({ paused: false, busy: false }), "Ordering is on hold");
  assert.equal(isOrderBlockedError(null), false);
});

test("too many orders in a few minutes: checkouts are counted, and the customer is told when to try again", () => {
  // The admin's setting, read safely.
  assert.deepEqual(cleanOrderBurstLimit(undefined), DEFAULT_BURST_LIMIT);
  assert.deepEqual([DEFAULT_BURST_LIMIT.orders, DEFAULT_BURST_LIMIT.minutes], [3, 10], "ships at 3 in 10 minutes");
  assert.equal(cleanOrderBurstLimit({ orders: 0, minutes: 10 }).orders, 0, "0 is off, not missing");
  assert.equal(cleanOrderBurstLimit({ orders: 50, minutes: "5" }).orders, 3);
  assert.equal(cleanOrderBurstLimit({ orders: 50, minutes: "5" }).minutes, 10);
  assert.equal(burstLimitProblem(3, 10), null);
  assert.equal(burstLimitProblem(0, 10), null);
  assert.match(burstLimitProblem(21, 10) ?? "", /0 \(off\) to 20/);
  assert.match(burstLimitProblem(1.5, 10) ?? "", /0 \(off\) to 20/);
  assert.match(burstLimitProblem(2, 0) ?? "", /1 to 120/);
  assert.equal(burstLimitText({ orders: 3, minutes: 10 }), "3 per 10 min");
  assert.equal(burstLimitText({ orders: 0, minutes: 10 }), "Off");

  const now = Date.UTC(2026, 11, 5, 12, 0, 0); // 5:30 pm in India
  const min = 60_000;
  const limit = { orders: 3, minutes: 10 };
  assert.equal(burstRetryAt([], limit, false, now, true), null);
  assert.equal(burstRetryAt([now - 9 * min, now - 5 * min], limit, false, now, true), null, "two checkouts: a third may go");
  assert.equal(burstRetryAt([now - 9 * min, now - 5 * min, now - min], limit, false, now, true), now + min, "three: open again when the first is 10 minutes old");
  assert.equal(burstRetryAt([now - 11 * min, now - 5 * min, now - min], limit, false, now, true), null, "older orders do not count");
  assert.equal(burstRetryAt([now - 5 * min], { orders: 0, minutes: 10 }, false, now, true), null, "off");
  // Partner points on: orders seconds apart are one checkout; the next point of a checkout under way goes through.
  const two = { orders: 2, minutes: 10 };
  assert.equal(burstRetryAt([now - 5 * min, now - 5 * min + 5_000, now - min, now - min + 3_000], limit, true, now, false), null, "four orders, two checkouts");
  assert.equal(burstRetryAt([now - 5 * min, now - 5 * min + 5_000, now - min, now - min + 3_000], two, true, now, false), now + 5 * min + 5_000, "opens when the whole first checkout is 10 minutes old");
  assert.equal(burstRetryAt([now - 5 * min, now - 10_000], two, true, now, true), null, "the next point of the checkout under way");
  assert.notEqual(burstRetryAt([now - 5 * min, now - 10_000], two, true, now, false), null, "but a new checkout waits");
  assert.notEqual(burstRetryAt([now - 5 * min, now - 10_000], two, false, now, true), null, "partner points off: every order is a checkout");
  // Never more than 4 orders per allowed checkout, even one after another seconds apart.
  const chain = [now - 35_000, now - 25_000, now - 15_000, now - 5_000];
  assert.equal(burstRetryAt(chain.slice(0, 3), { orders: 1, minutes: 10 }, true, now, true), null);
  assert.equal(burstRetryAt(chain, { orders: 1, minutes: 10 }, true, now, true), now - 5_000 + 10 * min, "when the whole checkout has left");
  assert.equal(SAME_CHECKOUT_MS, 20_000); assert.equal(ORDERS_PER_CHECKOUT_CEILING, 4);

  // Times in India, rounded up to the minute, and the same words as the database.
  assert.equal(indiaTime(now + min), "5:31 pm");
  assert.equal(indiaTime(now + 1_000), "5:31 pm", "rounded up");
  assert.equal(indiaTime(Date.UTC(2026, 11, 5, 18, 30)), "12:00 am");
  assert.equal(indiaTime(Date.UTC(2026, 11, 5, 6, 30)), "12:00 pm");
  const office = mobile(99);
  assert.equal(busyText(now + min, office), `Too many orders in a few minutes. Please try again after 5:31 pm. To pay for an order already placed, open My Orders. For help, call Grain Bazar on ${office}.`);
  assert.ok(busyText(now + min, " ").endsWith("For help, call Grain Bazar."));
  assert.ok(MIGRATION.includes("'Too many orders in a few minutes. Please try again after '"));
  assert.ok(MIGRATION.includes("'. To pay for an order already placed, open My Orders. For help, call Grain Bazar'"));
  assert.ok(MIGRATION.includes("to_char(date_trunc('minute', retry + interval '59.999999 seconds') AT TIME ZONE 'Asia/Kolkata', 'FMHH12:MI am')"));
  assert.ok(MIGRATION.includes("times[i] - times[i - 1] <= interval '20 seconds'"));
  assert.ok(MIGRATION.includes("total < max_checkouts * 4"));
  assert.ok(MIGRATION.includes("o.parent_order_no IS NULL"), "orders split off later do not count");
  assert.ok(MIGRATION.includes(`'{"orders": 3, "minutes": 10, "byName": "", "updatedAt": null}'::jsonb, false`), "for admins only");
  assert.ok(MIGRATION.includes("refusal := private.order_refusal(NEW.user_id, true);"));
  assert.ok(MIGRATION.includes("_orders || ' per ' || _minutes || ' min'"), "the log keeps the cap the way the site writes it");
  assert.match(MIGRATION, /'busy', coalesce\(refusal LIKE 'Too many orders in a few minutes\.%', false\)/);
});

test("the database refuses orders itself and uses the same words as the site", () => {
  assert.match(MIGRATION, /CREATE TRIGGER orders_block_restricted_customers BEFORE INSERT ON public\.orders/);
  assert.match(MIGRATION, /HINT = 'order_blocked'/);
  assert.ok(MIGRATION.includes("'New orders are paused for now. ' || coalesce(nullif(btrim(pause->>'message'), ''), 'Please try again later.') || ' You can still look around.'"));
  assert.equal(DEFAULT_PAUSE_TEXT, "Please try again later.");
  assert.ok(MIGRATION.includes("'Ordering is on hold for your account'"));
  assert.ok(MIGRATION.includes("'. You can still look around. Please call Grain Bazar'"));
  // Price triggers must never stop a price from being saved.
  assert.equal((MIGRATION.match(/EXCEPTION WHEN OTHERS THEN/g) ?? []).length >= 2, true);
  assert.match(MIGRATION, /AFTER UPDATE OF payload ON public\.catalog_products/);
  assert.match(MIGRATION, /AFTER UPDATE OF price, listed ON public\.branch_prices/);
  // Adds only: nothing dropped but its own triggers and policies.
  for (const line of MIGRATION.split("\n").filter((l) => /^\s*DROP /.test(l))) assert.match(line, /^DROP (TRIGGER|POLICY) IF EXISTS/, line);
  assert.doesNotMatch(MIGRATION, /DELETE FROM public\.(orders|catalog_products|branch_prices)/);
  // Admin and signed-in functions are closed to visitors; tables are read through RLS by admins only.
  for (const fn of ["my_price_alerts", "set_my_price_alerts", "admin_add_price_alert_subscriber", "admin_set_price_alert_subscriber", "admin_log_price_alert_share", "admin_set_price_change_status", "admin_restrict_ordering", "admin_allow_ordering", "admin_set_order_pause", "admin_set_order_burst_limit"]) {
    assert.match(MIGRATION, new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon;`), fn);
  }
  for (const table of ["price_changes", "price_alert_subscribers", "price_alert_messages", "customer_order_blocks", "order_control_log"]) {
    assert.match(MIGRATION, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY;\\nREVOKE ALL ON public\\.${table} FROM PUBLIC, anon, authenticated;`), table);
  }
  for (const fn of ["order_refusal(uuid, boolean)", "order_burst_refusal(uuid, boolean)"]) assert.ok(MIGRATION.includes(`REVOKE ALL ON FUNCTION private.${fn} FROM PUBLIC;`), fn);
  assert.match(MIGRATION, /NOTIFY pgrst, 'reload schema';\s*$/);
});

test("the screens are wired: opt-in, account switch, cart and checkout notice, admin pages, cron", () => {
  assert.match(read("src/routes/product.$id.tsx"), /<PriceAlertsSignup className="mt-1\.5" \/>/);
  assert.match(read("src/routes/account.settings.tsx"), /<MyPriceAlertsPanel \/>/);
  const checkout = read("src/routes/checkout.tsx");
  assert.match(checkout, /const orderPermission = useOrderPermission\(user\?\.id\);/);
  assert.match(checkout, /<OrderBlockedNotice permission=\{orderPermission\}/);
  const cart = read("src/routes/cart.tsx");
  assert.match(cart, /OrderBlockedNotice/);
  assert.match(cart, /orderRefusalTitle\(orderPermission\)/);
  assert.match(checkout, /const permissionNow = orderPermission\.allowed \? orderPermission : await getOrderPermission\(\);/, "a wait that has ended is read again");
  assert.match(read("src/lib/store.tsx"), /const refusal = takeDemoOrder\(\);/);
  assert.match(read("src/lib/panel-nav.ts"), /\{ label: "Price Alerts", to: "\/admin\/price-alerts", icon: TrendingDown \}/);
  const customers = read("src/routes/admin.customers.tsx");
  for (const piece of ["<StorePauseCard", "<OrderLimitCard", "<OrderControlsPanel", "<RestrictOrderingDialog", "Select all shown", "Restrict ordering", "Allow ordering"]) assert.ok(customers.includes(piece), piece);
  assert.match(read("src/routes/admin.customers.$id.tsx"), /<CustomerOrderingCard person=/);
  assert.match(read("src/routes/api.zoho.sync.ts"), /runAutoPriceAlerts\(\)/);
  const server = read("src/lib/price-alerts.functions.ts");
  assert.match(server, /tokenSet: Boolean\(keys\.token\), phoneNumberIdSet: Boolean\(keys\.phoneNumberId\)/, "the page learns only whether the keys are set");
  assert.doesNotMatch(server, /return \{[^}]*\btoken: keys\.token/);
});

test("every new screen word has Kannada, and the database's refusals translate with their dates and numbers", async () => {
  const words = [
    "Get price updates on WhatsApp", "Price updates on WhatsApp", "Send me price updates", "WhatsApp price updates", "Save this number",
    "Orders are paused", "Ordering is on hold", "Price Alerts", "Restrict ordering", "Allow ordering", "Restricted customers and log",
    "Customers who get price messages", "All new orders are paused", "Orders are open", "Ordering restricted", "Can browse, cannot order",
    "Automatic WhatsApp (optional)", "Message for customers", "Pause all new orders", "Ordering",
    "Please wait a few minutes", "Quick repeat orders", "Orders (0 = off)", "In minutes", "Fill in both numbers", "Order limit saved",
    "The order limit is off", "Off: no limit on how fast a customer places orders.", burstLimitProblem(21, 1) ?? "", burstLimitProblem(1, 0) ?? "",
    ...Object.values(PRICE_STATUS_LABEL), ...Object.values(PRICE_SOURCE_LABEL).filter((w) => w !== "Other"),
    ...Object.values(RECIPIENT_LABEL), ...Object.values(ORDER_CONTROL_LABEL),
    "Tick the box so we may send you price messages on WhatsApp", priceAlertSignupReply("subscribed"), priceAlertSignupReply("already_subscribed"),
  ];
  for (const word of words) assert.ok(kn[word] || Object.keys(kn).some((k) => k.toLowerCase() === word.toLowerCase()), word);

  await loadKannada();
  const office = mobile(84);
  const onHold = translateText(`Ordering is on hold for your account until 15 Jan 2099. You can still look around. Please call Grain Bazar on ${office} to place an order.`, "kn");
  assert.ok(onHold.startsWith("ನಿಮ್ಮ ಖಾತೆಗೆ"), onHold);
  assert.ok(onHold.includes(office) && onHold.includes("2099"), onHold);
  const plain = translateText("Ordering is on hold for your account. You can still look around. Please call Grain Bazar to place an order.", "kn");
  assert.ok(plain.startsWith("ನಿಮ್ಮ ಖಾತೆಗೆ") && !/[A-Za-z]{4,}/.test(plain.replace("Grain Bazar", "")), plain);
  const paused = translateText(pausedText(""), "kn");
  assert.ok(paused.startsWith("ಹೊಸ ಆರ್ಡರ್") && paused.includes(kn["Please try again later."] ?? "?"), paused);
  assert.equal(translateText("Restricted until 15 Dec 2026", "kn").includes("2026"), true);
  assert.ok(translateText("We will send you a WhatsApp message when our prices change at our Challakere godown. No other messages.", "kn").includes("ಗೋದಾಮಿನಲ್ಲಿ"));
  assert.ok(translateText("3 customers will not be able to place orders. They can still sign in and look around. Their orders already placed are not changed.", "kn").startsWith("3 ಗ್ರಾಹಕರು"));
  const busy = translateText(busyText(Date.UTC(2026, 11, 5, 12, 1), office), "kn");
  assert.ok(busy.startsWith("ಕೆಲವೇ ನಿಮಿಷಗಳಲ್ಲಿ") && busy.includes("5:31 pm") && busy.includes(office), busy);
  const busyPlain = translateText(busyText(Date.UTC(2026, 11, 5, 12, 1), ""), "kn");
  assert.ok(busyPlain.startsWith("ಕೆಲವೇ ನಿಮಿಷಗಳಲ್ಲಿ") && !/[A-Za-z]{4,}/.test(busyPlain.replace("Grain Bazar", "")), busyPlain);
  assert.equal(translateText(burstLimitText({ orders: 3, minutes: 10 }), "kn"), "10 ನಿಮಿಷಕ್ಕೆ 3");
  assert.ok(translateText("On: a customer can place 3 orders in 10 minutes; the next one waits.", "kn").startsWith("ಆನ್:"));
  assert.ok(translateText("On: a customer can place 1 order in 10 minutes; the next one waits.", "kn").startsWith("ಆನ್:"));
  assert.ok(translateText("Changed by Head Office Admin, 5 Dec 2026, 5:30 pm", "kn").includes("ಬದಲಾಯಿಸಲಾಗಿದೆ"));
});
