import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { categoryMatches, homeProducts } from "../src/lib/home-products.ts";
import { whatsappInviteKind, whatsappInviteLink } from "../src/lib/whatsapp-group-rules.ts";
import { fast2smsQuickOtpRequest } from "../src/lib/sms-hook.ts";
import { kn } from "../src/lib/i18n-kn.ts";

// The client's second phone review (19 Dec 2026): one banner, products on Home, sign-in that does not jump, account pages
// with a fixed bar, read-only details, and the WhatsApp group after the price-update sign-up.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const product = (over: Record<string, unknown> = {}) =>
  ({ id: "P", category: "Rice", status: "approved", active: true, stock: 10, ...over }) as Parameters<typeof homeProducts>[0][number] & { id: string };

test("Home lists what can be bought: ready first, then arriving; sold out and hidden ones are left out", () => {
  const list = [
    product({ id: "arriving", stock: 0, incoming: 20 }), product({ id: "rice" }), product({ id: "sold-out", stock: 0 }),
    product({ id: "all-held", stock: 5, reserved: 5 }), product({ id: "sugar", category: "Sugar" }), product({ id: "loose", category: "Uncategorized" }),
  ];
  assert.deepEqual(homeProducts(list, ["Rice", "Sugar"], null).map((p) => p.id), ["rice", "sugar", "arriving"]);
  assert.deepEqual(homeProducts(list, ["Rice", "Sugar"], "Sugar").map((p) => p.id), ["sugar"]);
  assert.deepEqual(homeProducts(list, ["Rice", "Sugar"], "Pulses"), []);
});

test("Oil and Cooking Oil are one category", () => {
  assert.equal(categoryMatches("Oil", "Cooking Oil"), true);
  assert.equal(categoryMatches("Cooking Oil", "Oil"), true);
  assert.equal(categoryMatches("Rice", "Sugar"), false);
  assert.equal(categoryMatches("", "Rice"), false);
});

test("WhatsApp: only a group's or a channel's invite link is taken", () => {
  const group = "https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv";
  assert.equal(whatsappInviteLink(group), group);
  assert.equal(whatsappInviteLink(" chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv "), group);
  assert.equal(whatsappInviteLink("Follow this link to join my WhatsApp group: https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv"), group);
  assert.equal(whatsappInviteLink(`${group}?mode=ac_t`), group, "the share tail is dropped");
  assert.equal(whatsappInviteLink("https://Chat.WhatsApp.com/invite/AbCdEfGhIjKlMnOpQrStUv"), "https://chat.whatsapp.com/invite/AbCdEfGhIjKlMnOpQrStUv");
  const channel = "https://whatsapp.com/channel/0029VaAbCdEfGhIjKlMnOp1q";
  assert.equal(whatsappInviteLink(channel.replace("https://", "https://www.")), channel);
  for (const wrong of ["", "https://wa.me/919845966288", "https://example.com/?u=https", "chat.whatsapp.com/short", "https://chat.whatsapp.com.evil.example/AbCdEfGhIjKlMnOpQrStUv", "https://notchat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv", "https://evilwhatsapp.com/channel/0029VaAbCdEfGhIjKlMnOp1q"]) {
    assert.equal(whatsappInviteLink(wrong), null, wrong);
  }
  assert.equal(whatsappInviteKind(group), "group");
  assert.equal(whatsappInviteKind(channel), "channel");
  assert.equal(whatsappInviteKind(""), null);
});

test("WhatsApp: the Join button comes after the sign-up, in the pop-up and in Settings", () => {
  assert.match(read("src/components/site/PriceAlertsSignup.tsx"), /\{done\}\n\s+<\/p>\n\s+<JoinWhatsappGroup \/>/);
  assert.match(read("src/components/site/MyPriceAlertsPanel.tsx"), /\{on && <JoinWhatsappGroup/);
  assert.match(read("src/routes/admin.price-alerts.tsx"), /<WhatsappGroupPanel \/>/);
  assert.match(read("src/lib/whatsapp-group.ts"), /value: \{ link \} as Json, is_public: true/);
});

test("OTP: our own SMS text ends with the line Android reads the code from", () => {
  const message = JSON.parse(String(fast2smsQuickOtpRequest("key", "9876543210", "123456").init.body)).message as string;
  assert.equal(message.split("\n").at(-1), "@grainbazar.com #123456");
  const form = read("src/components/site/OtpForm.tsx");
  assert.match(form, /"OTPCredential" in window/);
  assert.match(form, /autoComplete="one-time-code"/);
  assert.match(form, /return \(\) => stop\.abort\(\);/, "the wait ends when the customer leaves the screen");
});

test("Login and Sign up: same rows, same height, the card does not move", () => {
  const card = read("src/components/site/AuthCard.tsx");
  assert.match(card, /tabs \? "items-start lg:pt-\[14vh\]" : "items-center"/);
  assert.match(card, /tabs \? cn\("mt-5", AUTH_STEP_HEIGHT\)/);
  for (const page of ["login", "register"]) assert.match(read(`src/routes/${page}.tsx`), /slot=\{[\s\S]*AUTH_SLOT/, page);
});

test("account pages: the bar keeps one height and the heading is on the page; the office keeps its laptop bar", () => {
  const layout = read("src/components/panel/PanelLayout.tsx");
  assert.match(layout, /"flex h-14 items-center[^"]*", tone === "customer" \? "lg:h-16" : "sm:h-auto/);
  assert.match(layout, /data-panel-heading="">\n\s+<PanelHeading/);
  assert.match(read("src/components/partners/PartnerLayout.tsx"), /flex h-14 items-center[^"]*sm:h-auto[^"]*" data-panel-topbar=""/);
});

test("profile: shown, never edited; the database keeps it too", () => {
  const page = read("src/routes/account.profile.tsx");
  assert.doesNotMatch(page, /<Input|Save Changes|updateProfile/);
  assert.match(page, /to="\/account\/chat"/);
  assert.doesNotMatch(read("src/lib/store.tsx"), /updateProfile/);
  const sql = read("supabase/migrations/20261219100000_profile_details_locked.sql");
  assert.match(sql, /BEFORE UPDATE OF full_name, email, phone ON public\.profiles/);
  assert.match(sql, /IF auth\.uid\(\) IS NULL OR auth\.uid\(\) <> OLD\.id THEN\n\s+RETURN NEW;/);
});

test("dashboard, orders and track: no cart copy, no video card, one short line, no empty list", () => {
  const home = read("src/routes/account.tsx");
  assert.doesNotMatch(home, /Cart Preview|to="\/account\/how-to-order"/);
  assert.match(read("src/routes/account.orders.tsx"), /Not paid, so not placed\. You owe nothing\./);
  assert.match(read("src/routes/account.track.tsx"), /action=\{active\.length > 1 && \(/);
});

test("the words about delivery follow the setting: collect from the godown until home delivery is on", () => {
  const checkout = read("src/routes/checkout.tsx");
  assert.match(checkout, /homeDelivery\n\s+\? "Pay online first\. [^"]*delivers as usual\."\n\s+: "Pay online first\. [^"]*collect your order from our godown\."/);
  assert.doesNotMatch(read("src/components/panel/OrderQrPanel.tsx"), /delivers as usual/);
});

test("every new sentence has Kannada", () => {
  for (const text of [
    "Products in stock", "See all products", "Nothing in stock in this category right now.", "No products are in stock right now.", "New here? Watch the short video.",
    "How to pay", "List", "Cards", "Show the cart as", "1 product", "Close search", "Close menu", "New to Grain Bazar?", "Tap Sign up. No password needed.",
    "Log in with your email or phone number", "Sign up with your email or phone number", "PIN Code *", "6-digit postal code",
    "Pay online first. Your invoice is made once the payment is confirmed. Then collect your order from our godown.", "Not paid, so not placed. You owe nothing.",
    "Full name", "Account type", "Not added", "Need to change these?", "For your safety, only our office can change them. Chat with us or call.", "Chat with us", "Call us",
    "Choose what we tell you about", "Order notices always show in your account.", "No orders to track yet", "Place an order and follow it here.", "Your order", "Browse products",
    "Join our WhatsApp group", "Follow our WhatsApp channel", "Opens WhatsApp. Tap Join there. Members of a group can see each other's number.",
    "Opens WhatsApp. Tap Follow there. Your number stays hidden.", "WhatsApp group link", "Invite link", "Save link", "Show products on the home page",
  ]) assert.ok(kn[text], text);
});
