import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { CHAT_MAX, CHAT_WHO_LABEL, chatProblem, chatTime, mergeMessages, sortThreads, threadMatches, waitingCount, type ChatMessage, type ChatThread } from "../src/lib/chat.ts";
import {
  DEFAULT_WHATSAPP_INVOICE, SUGGESTED_INVOICE_TEMPLATE, cleanInvoiceUrl, cleanWhatsappInvoiceSettings, invoicePdfName, invoiceShareText,
  invoiceTemplateValues, whatsappInvoiceProblem, whatsappInvoiceRequest, whatsappMediaOutcome, whatsappMediaUrl, whatsappShareLink, type PaidInvoice,
} from "../src/lib/whatsapp-invoice.ts";
import { rupeeText } from "../src/lib/price-alert-rules.ts";
import { loadKannada, translateText } from "../src/lib/i18n-core.ts";

// 7 Dec 2026, owner: "Chat Box option in app" and "After payment received invoice get in whatsapp to customer".
await loadKannada();
const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const spaces = (text: string) => text.replace(/\s/gu, " ");

// ---------------------------------------------------------------- the chat rules

test("a chat message: something to say, at most 1000 characters", () => {
  assert.equal(chatProblem(""), "Type a message");
  assert.equal(chatProblem("   \n "), "Type a message");
  assert.equal(chatProblem("  Is rice in stock?  "), "");
  assert.equal(chatProblem("x".repeat(CHAT_MAX)), "");
  assert.equal(chatProblem(`  ${"x".repeat(CHAT_MAX)}  `), "", "spaces around it don't count");
  assert.equal(chatProblem("x".repeat(CHAT_MAX + 1)), "A message can have at most 1000 characters");
});

test("message times in India time: today, yesterday, else the date", () => {
  const now = Date.parse("2026-12-07T10:00:00Z"); // 3:30 pm in India
  assert.equal(spaces(chatTime("2026-12-07T05:12:00Z", now)), "10:42 am");
  assert.equal(spaces(chatTime("2026-12-06T18:40:00Z", now)), "12:10 am", "10 past midnight in India is today, though UTC says yesterday");
  assert.equal(spaces(chatTime("2026-12-06T18:20:00Z", now)), "Yesterday 11:50 pm");
  assert.equal(spaces(chatTime("2026-12-05T05:12:00Z", now)), "5 Dec, 10:42 am");
  assert.equal(chatTime("not a date", now), "");
});

const message = (id: number | string, body = `m${id}`): ChatMessage =>
  ({ id: id as number, thread_id: "t", sender: "user", sender_id: null, sender_name: "", body, created_at: "2026-12-07T05:00:00Z" });

test("messages from a reload and from live updates: each once, oldest first", () => {
  const merged = mergeMessages([message(3), message(1)], [message(2), message("3", "m3 again"), message(4)]);
  assert.deepEqual(merged.map((m) => m.id), [1, 2, 3, 4]);
  assert.equal(merged.find((m) => m.id === 3)?.body, "m3 again", "the stored copy wins");
  assert.equal(typeof merged[0]!.id, "number", "ids from the database (bigint as text) become numbers");
  assert.deepEqual(mergeMessages([], []), []);
});

const thread = (id: string, over: Partial<ChatThread> = {}): ChatThread => ({
  id, user_id: `u-${id}`, who: "customer", name: `Name ${id}`, phone: "", branch_id: null, last_message: "", last_from: "user",
  last_message_at: "2026-12-07T05:00:00Z", user_unread: 0, office_unread: 0, created_at: "2026-12-01T00:00:00Z", ...over,
});

test("head office's list: waiting answers first, then the newest; search by name, mobile or message", () => {
  const list = [
    thread("old-answered", { last_message_at: "2026-12-05T05:00:00Z" }),
    thread("new-answered", { last_message_at: "2026-12-07T09:00:00Z" }),
    thread("old-waiting", { office_unread: 2, last_message_at: "2026-12-04T05:00:00Z" }),
    thread("new-waiting", { office_unread: 1, last_message_at: "2026-12-07T08:00:00Z" }),
  ];
  assert.deepEqual(sortThreads(list).map((t) => t.id), ["new-waiting", "old-waiting", "new-answered", "old-answered"]);
  assert.equal(waitingCount(list), 2);
  const ravi = thread("r", { name: "Ravi Kumar", phone: "+91 98450 12345", last_message: "Sona Masoori price?" });
  assert.ok(threadMatches(ravi, ""));
  assert.ok(threadMatches(ravi, "ravi"));
  assert.ok(threadMatches(ravi, "masoori"));
  assert.ok(threadMatches(ravi, "98450"));
  assert.ok(threadMatches(ravi, "9845012345"), "digits match without the spaces");
  assert.ok(!threadMatches(ravi, "45"), "two digits are too few to search a number");
  assert.ok(!threadMatches(ravi, "suresh"));
  assert.deepEqual(Object.keys(CHAT_WHO_LABEL).sort(), ["customer", "guest", "partner", "staff"]);
});

// ---------------------------------------------------------------- the database

test("the database decides who writes, keeps the limits and lets nobody write the tables directly", () => {
  const sql = read("supabase/migrations/20261207210000_chat_box_and_whatsapp_invoice.sql");
  assert.ok(/^BEGIN;/m.test(sql) && /^COMMIT;/m.test(sql), "one transaction");
  for (const fn of ["chat_send(_body text, _name text DEFAULT NULL, _phone text DEFAULT NULL)", "chat_office_reply(_thread uuid, _body text)", "chat_mark_read(_thread uuid)"]) {
    assert.ok(sql.includes(`CREATE OR REPLACE FUNCTION public.${fn}`), fn);
  }
  assert.equal((sql.match(/SECURITY DEFINER SET search_path TO 'public'/g) ?? []).length >= 3, true);
  assert.ok(sql.includes("ALTER TABLE public.chat_threads ENABLE ROW LEVEL SECURITY"));
  assert.ok(sql.includes("ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY"));
  assert.ok(sql.includes("GRANT SELECT ON public.chat_threads, public.chat_messages TO authenticated;"));
  assert.ok(!/GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*chat_(threads|messages)[^;]*TO authenticated/.test(sql), "pages only read; the functions write");
  assert.ok(sql.includes("Too many messages in a minute"));
  assert.ok(sql.includes("Only head office can answer chats"));
  assert.ok(sql.includes("supabase_realtime"), "live updates");
  assert.ok(sql.includes("'invoice_whatsapp', 'invoice_whatsapp_share'"), "the WhatsApp invoice records");
  assert.ok(sql.includes("'whatsapp_invoice'"), "the settings row, off");
  assert.ok(sql.includes("NOTIFY pgrst, 'reload schema'"));
});

// ---------------------------------------------------------------- the screens

test("chat everywhere: shop button, customer, partner, staff and head office pages, menus and counts", () => {
  for (const route of ["account.chat", "partner.chat", "staff.chat", "admin.chats"]) {
    assert.ok(existsSync(new URL(`../src/routes/${route}.tsx`, import.meta.url)), route);
    assert.ok(read(`src/routes/${route}.tsx`).includes(`"noindex"`), `${route} is not indexed`);
  }
  const tree = read("src/routeTree.gen.ts");
  for (const path of ["'/account/chat'", "'/partner/chat'", "'/staff/chat'", "'/admin/chats'"]) assert.ok(tree.includes(path), path);
  assert.ok(tree.includes("declare module '@tanstack/react-start'"), "the route tree keeps the Start register block");

  assert.ok(read("src/components/site/SiteLayout.tsx").includes("<ChatLauncher />"), "the chat button on shop pages");
  const launcher = read("src/components/chat/ChatLauncher.tsx");
  assert.ok(launcher.includes(`orderAsGuest({ name, phone, purpose: "chat" })`), "no-login chat uses the guest sign-in");
  assert.ok(launcher.includes("guestProblem(name, phone)"), "name and mobile checked first");
  assert.ok(launcher.includes(`to="/admin/chats"`), "an admin goes to the inbox");
  assert.ok(launcher.includes("cartBarHidden(pathname)"), "sits above the cart bar when it shows");

  const nav = read("src/lib/panel-nav.ts");
  assert.match(nav, /\{ label: "Chats", to: "\/admin\/chats", icon: MessageCircle \}/);
  assert.match(nav, /\{ label: "Chat with head office", to: "\/partner\/chat", icon: MessageCircle \}/);
  assert.match(read("src/lib/account-nav.ts"), /\{ label: "Chat with us", to: "\/account\/chat", icon: MessageCircle \}/);
  assert.ok(read("src/lib/panel-menu.ts").includes(`pages: ["/admin/dashboard", "/admin/chats"]`), "Chats sits at the top of the admin menu");

  const layout = read("src/components/panel/PanelLayout.tsx");
  assert.ok(layout.includes(`useChatWaiting(tone === "admin" && verifiedRole`), "waiting count only for a checked admin");
  assert.ok(layout.includes(`<ChatCount count={navCount(item.to)}`));
  assert.ok(layout.includes(`window.location.pathname.startsWith("/admin/chats")`), "no pop-up while the Chats page is open");
  assert.ok(read("src/components/partners/PartnerLayout.tsx").includes(`item.to === "/partner/chat" && <ChatCount`));
  assert.ok(read("src/routes/staff.index.tsx").includes(`<ChatHomeCard to="/staff/chat" />`));
  assert.ok(read("src/routes/partner.index.tsx").includes(`<ChatHomeCard to="/partner/chat" />`));

  const hooks = read("src/hooks/use-chat.ts");
  assert.ok(hooks.includes(`supabase.rpc("chat_send"`) && hooks.includes(`supabase.rpc("chat_office_reply"`) && hooks.includes(`supabase.rpc("chat_mark_read"`));
  assert.ok(!/from\("chat_(messages|threads)"\)\.(insert|update|upsert|delete)/.test(hooks), "pages never write the tables");
  assert.ok(hooks.includes(`filter: \`thread_id=eq.\${threadId}\``), "live messages of the open conversation only");
  assert.ok(hooks.includes(`.eq("user_id", userId)`), "a person's own conversation (an admin can read all)");
  // People's own words are never run through the Kannada dictionary.
  assert.ok(read("src/components/chat/ChatParts.tsx").includes(`data-no-translate="">{message.body}`));
  assert.ok(read("src/routes/admin.chats.tsx").includes(`<span data-no-translate="">{thread.last_message}</span>`));
});

// ---------------------------------------------------------------- the invoice on WhatsApp

const paid: PaidInvoice = {
  customer: "  Ravi Kumar ", orderNo: "CLK071226001", total: 1450, invoiceNumber: "CLKINV0712260432",
  invoiceUrl: "https://books.zohosecurepay.in/secure?CInvoiceID=abc", godown: "Challakere Godown", pickup: true,
};

test("settings: off by default, cleaned, and automatic only with the keys", () => {
  assert.deepEqual(cleanWhatsappInvoiceSettings(null), DEFAULT_WHATSAPP_INVOICE);
  assert.deepEqual(cleanWhatsappInvoiceSettings({ auto: "yes", templateName: " Grain Bazar-Invoice! ", templateLanguage: "en_US", since: "2026-12-07T10:00:00Z" }),
    { auto: false, templateName: "grainbazarinvoice", templateLanguage: "en_US", since: "2026-12-07T10:00:00Z" });
  assert.equal(cleanWhatsappInvoiceSettings({ templateLanguage: "english", since: "soon" }).templateLanguage, "en");
  assert.equal(cleanWhatsappInvoiceSettings({ since: "soon" }).since, "");
  assert.equal(cleanWhatsappInvoiceSettings({ templateName: "!!!" }).templateName, "grain_bazar_invoice");
  assert.equal(whatsappInvoiceProblem({ ...DEFAULT_WHATSAPP_INVOICE, auto: false }, false), "");
  assert.match(whatsappInvoiceProblem({ ...DEFAULT_WHATSAPP_INVOICE, auto: true }, false), /WHATSAPP_CLOUD_TOKEN and WHATSAPP_PHONE_NUMBER_ID/);
  assert.equal(whatsappInvoiceProblem({ ...DEFAULT_WHATSAPP_INVOICE, auto: true }, true), "");
});

test("the one-tap message: payment, order, invoice link and where to collect, to the customer's number", () => {
  const text = invoiceShareText(paid);
  assert.equal(text, [
    "Hello Ravi,",
    `We have received your payment of ${rupeeText(1450)} for Grain Bazar order CLK071226001. Thank you!`,
    "Your invoice CLKINV0712260432: https://books.zohosecurepay.in/secure?CInvoiceID=abc",
    "Collect your goods at Challakere Godown; show the QR code on the invoice.",
    "- Grain Bazar",
  ].join("\n"));
  assert.ok(invoiceShareText({ ...paid, pickup: false }).includes("We will tell you when it is on the way."));
  assert.ok(invoiceShareText({ ...paid, invoiceUrl: "" }).includes("Your invoice number is CLKINV0712260432."));
  assert.ok(invoiceShareText({ ...paid, customer: " " }).startsWith("Hello,\n"));

  const link = whatsappShareLink("98450 12345", text);
  assert.ok(link.startsWith("https://wa.me/919845012345?text="));
  assert.equal(decodeURIComponent(link.slice(link.indexOf("text=") + 5)), text, "the message arrives word for word");
  assert.ok(whatsappShareLink(null, text).startsWith("https://wa.me/?text="), "no number: WhatsApp asks whom to send it to");
});

test("Zoho's secure invoice link only when it is a clean https link", () => {
  assert.equal(cleanInvoiceUrl(" https://books.zohosecurepay.in/secure?x=1 "), "https://books.zohosecurepay.in/secure?x=1");
  assert.equal(cleanInvoiceUrl("http://books.zohosecurepay.in/secure"), "");
  assert.equal(cleanInvoiceUrl("https://evil.example/a b"), "");
  assert.equal(cleanInvoiceUrl(undefined), "");
  assert.equal(cleanInvoiceUrl(42), "");
});

test("automatic sending: the invoice PDF as the template's document, with the four values in order", () => {
  assert.deepEqual(invoiceTemplateValues(paid), ["Ravi", rupeeText(1450), "CLK071226001", "CLKINV0712260432"]);
  assert.deepEqual(invoiceTemplateValues({ ...paid, customer: "", invoiceNumber: "" }), ["Customer", rupeeText(1450), "CLK071226001", "CLK071226001"]);
  assert.equal(invoicePdfName("CLK/INV 07-12"), "Invoice-CLKINV07-12.pdf");
  assert.equal(invoicePdfName("", "ORD-9"), "Invoice-ORD-9.pdf");
  assert.equal(whatsappMediaUrl("123456"), "https://graph.facebook.com/v21.0/123456/media");

  const request = whatsappInvoiceRequest({
    token: "TEST-TOKEN", phoneNumberId: "123456", to: "+91 98450-12345", templateName: "grain_bazar_invoice", language: "en",
    mediaId: "MEDIA-1", fileName: "Invoice-CLKINV0712260432.pdf", values: invoiceTemplateValues(paid),
  });
  assert.equal(request.url, "https://graph.facebook.com/v21.0/123456/messages");
  assert.equal(request.init.headers.authorization, "Bearer TEST-TOKEN");
  const body = JSON.parse(request.init.body);
  assert.equal(body.to, "919845012345");
  assert.equal(body.template.name, "grain_bazar_invoice");
  assert.deepEqual(body.template.components[0], { type: "header", parameters: [{ type: "document", document: { id: "MEDIA-1", filename: "Invoice-CLKINV0712260432.pdf" } }] });
  assert.deepEqual(body.template.components[1].parameters.map((p: { text: string }) => p.text), invoiceTemplateValues(paid));
  // The template shown to the admin has exactly the four values the server sends.
  assert.deepEqual(SUGGESTED_INVOICE_TEMPLATE.body.match(/\{\{\d\}\}/g), ["{{1}}", "{{2}}", "{{3}}", "{{4}}"]);
  assert.equal(SUGGESTED_INVOICE_TEMPLATE.header, "Document");

  assert.deepEqual(whatsappMediaOutcome(200, { id: "MEDIA-1" }), { ok: true, id: "MEDIA-1" });
  const refused = whatsappMediaOutcome(400, { error: { message: "Invalid file" } });
  assert.equal(refused.ok, false);
  assert.match(refused.ok ? "" : refused.reason, /HTTP 400.*Invalid file/);
  assert.equal(whatsappMediaOutcome(200, {}).ok, false, "no media id is not a success");
});

test("the server: automatic only when switched on with keys, once per order; one tap only on paid orders, by head office or the signing partner", () => {
  const source = read("src/lib/zoho-commerce.functions.ts");
  const tell = source.slice(source.indexOf("async function tellCustomerOrderConfirmed"), source.indexOf("async function customerMobile"));
  assert.ok(tell.includes("const whatsapp = wa.auto && whatsappCloudKeys().ready && orderInMessageWindow(order.created_at, wa.since, Date.now());"));
  assert.ok(tell.includes(`sendCustomerMessage(db, order, "invoice_whatsapp"`), "claimed once per order like the email and SMS");
  assert.ok(tell.includes("if (emailOrSms && settings.email"), "email and SMS unchanged by the WhatsApp switch");
  assert.ok(tell.includes("} catch (cause) {"), "never stops the Zoho sync");

  const share = source.slice(source.indexOf("export const shareInvoiceOnWhatsapp"), source.indexOf("async function tellAdminsOfPaymentReview"));
  assert.ok(share.includes(`order.payment_status !== "Paid"`), "only a paid order");
  assert.ok(share.includes(`rpc("has_role", { _user_id: context.userId, _role: "admin" })`));
  assert.ok(share.includes(`context.supabase.rpc("partner_invoice_order", { _order_no: order.order_no })`), "a partner only for the orders they sign");
  assert.ok(share.includes(`partner?.status === "active"`));
  assert.ok(share.includes(`str(invoice["status"]).toLowerCase() === "void"`), "never a void invoice");
  assert.ok(share.includes(`kind: "invoice_whatsapp_share"`), "recorded: the next person sees it went");
  assert.ok(share.includes("whatsappShareLink(mobile, invoiceShareText(paid))"));

  const settings = source.slice(source.indexOf("export const setWhatsappInvoiceSettings"), source.indexOf("export const shareInvoiceOnWhatsapp"));
  assert.ok(settings.includes("ensureAdmin(context.supabase, context.userId)"));
  assert.ok(settings.includes("if (next.auto && !before.auto) next.since = new Date().toISOString();"), "never a backlog of old orders");
  assert.ok(!/token|phoneNumberId/.test(settings.slice(settings.indexOf("return next"))), "the keys never reach the page");
});

test("the button on paid orders (admin and partner) and the settings panel", () => {
  const admin = read("src/routes/admin.orders.$id.tsx");
  assert.ok(admin.includes(`order.payment === "Paid" && order.dbOrderId && !voidInZoho && <WhatsappInvoiceButton orderId={order.dbOrderId} />`));
  const partner = read("src/components/partners/PartnerOrdersToConfirm.tsx");
  assert.ok(partner.includes(`invoice.open && row.invoice_number && !row.zoho_void && paymentLabel(row.payment_status) === "Paid" && <WhatsappInvoiceButton orderNo={row.order_no} />`));
  const button = read("src/components/orders/WhatsappInvoiceButton.tsx");
  assert.ok(button.indexOf(`window.open("", "_blank")`) < button.indexOf("await import("), "the window opens on the tap, before waiting (no pop-up block)");
  assert.ok(button.includes("win.opener = null"));
  assert.ok(button.includes(`rel="noopener noreferrer"`), "the fallback link too");
  assert.ok(read("src/routes/admin.settings.tsx").includes("<WhatsappInvoicePanel />"));
  const panel = read("src/components/panel/WhatsappInvoicePanel.tsx");
  assert.ok(panel.includes("disabled={saving || (!keysReady && !settings.auto)}"), "can't switch on without the keys");
  assert.ok(panel.includes("SUGGESTED_INVOICE_TEMPLATE.body"));
});

test("chat and the WhatsApp invoice read in Kannada", () => {
  const latin = /[A-Za-z]/;
  const plain = [
    "Chats", "Chat", "Chat with us", "Chat with head office", "Start chat", "Log in to chat", "Or chat without login", "Send",
    "Type your message…", "Type your answer…", "Message not sent", "Answer not sent", "Waiting for answer", "Guests", "Guest (no login)",
    "No messages yet. Write to us here: head office answers in this chat.", "Choose a chat on the left.", "You:",
    "3 chats waiting for an answer. Choose one on the left.", "1 chat waiting for an answer. Choose one on the left.",
    "New chat message from Ravi", "Head office · Office Admin", "Yesterday 10:42 am", "950 characters left",
    "Too many messages in a minute. Please wait a moment.", "Only head office can answer chats", "Head office has answered you. Open the chat.",
    "Write to head office about Challakere Godown: stock, lorries, payments or anything else. Head office answers here.",
  ];
  for (const text of plain) {
    const out = translateText(text, "kn");
    assert.notEqual(out, text, `no Kannada for "${text}"`);
    assert.ok(!latin.test(out.replace(/Ravi|Office Admin|Challakere Godown|am\b/g, "")), `English left in "${out}"`);
  }
  for (const text of [
    "Send invoice on WhatsApp", "Open WhatsApp", "WhatsApp opened with invoice CLKINV0712260432", "Could not send the invoice on WhatsApp",
    "Invoice on WhatsApp after payment", "Works today: one tap", "Send the invoice automatically when the payment is confirmed",
    "The invoice goes on WhatsApp once the payment is confirmed", "Only head office or this order's godown can send its invoice",
    "WhatsApp invoice (one tap)", "Sent before: Shared by Ravi (channel partner), 7 Dec, 4:10 pm.",
  ]) {
    assert.notEqual(translateText(text, "kn"), text, `no Kannada for "${text}"`);
  }
});
