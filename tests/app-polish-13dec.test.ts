import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canEndChat, chatEnded, currentChat, type ChatMessage } from "../src/lib/chat.ts";
import { loadKannada, translateText } from "../src/lib/i18n-core.ts";

// Client, 13 Dec 2026: product pictures fill the top half of the card with no white border; a simple footer on phone
// (app) screens; and "There is no option to end chat".
await loadKannada();
const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const msg = (id: number, sender: ChatMessage["sender"], body = `m${id}`): ChatMessage =>
  ({ id, thread_id: "t", sender, sender_id: null, sender_name: "", body, created_at: "2026-12-13T05:00:00Z" });

// ---------------------------------------------------------------- end chat

test("a chat is ended until somebody writes again", () => {
  assert.equal(chatEnded(null), false);
  assert.equal(chatEnded({ ended_at: null, last_message_at: "2026-12-13T05:00:00Z" }), false);
  assert.equal(chatEnded({ ended_at: "2026-12-13T05:10:00Z", last_message_at: "2026-12-13T05:00:00Z" }), true);
  assert.equal(chatEnded({ ended_at: "2026-12-13T05:10:00Z", last_message_at: "2026-12-13T05:10:00Z" }), true, "same moment counts as ended");
  assert.equal(chatEnded({ ended_at: "2026-12-13T05:10:00Z", last_message_at: "2026-12-13T05:11:00Z" }), false, "a message after ending reopens it");
});

test("the person sees the chat since it last ended; earlier messages wait behind a button", () => {
  assert.deepEqual(currentChat([]), { current: [], earlier: 0 });
  const open = [msg(1, "user"), msg(2, "office")];
  assert.deepEqual(currentChat(open), { current: open, earlier: 0 });
  const ended = [...open, msg(3, "system", "Chat ended by customer")];
  assert.deepEqual(currentChat(ended).current.map((m) => m.id), [3], "just ended: only the note shows");
  assert.equal(currentChat(ended).earlier, 2);
  const again = [...ended, msg(4, "user"), msg(5, "office"), msg(6, "system"), msg(7, "user")];
  assert.deepEqual(currentChat(again).current.map((m) => m.id), [6, 7], "the latest ending counts");
  assert.equal(currentChat(again).earlier, 5);
});

test("End chat shows only when there is something since the last ending", () => {
  assert.equal(canEndChat([]), false);
  assert.equal(canEndChat([msg(1, "user")]), true);
  assert.equal(canEndChat([msg(1, "user"), msg(2, "system")]), false, "already ended");
  assert.equal(canEndChat([msg(1, "user"), msg(2, "system"), msg(3, "office")]), true, "head office wrote again");
});

test("End chat is in the chat pop-up, the chat pages and head office's Chats, through chat_end only", () => {
  const panel = read("src/components/chat/ChatPanel.tsx");
  assert.match(panel, /End this chat\?/);
  assert.match(panel, /Keep chatting/);
  assert.match(panel, /onEnded\?\.\(\)/, "the pop-up can close itself after ending");
  assert.match(panel, /Show earlier messages/);
  const launcher = read("src/components/chat/ChatLauncher.tsx");
  // 18 Dec 2026 (client): "—" minimises, X closes.
  assert.match(launcher, /header=\{\{ title: CHAT_TITLE, subtitle: CHAT_SUBTITLE, onMinimise: \(\) => setView\("minimised"\), onClose: \(\) => setView\("closed"\) \}\}/);
  assert.match(launcher, /onEnded=\{\(\) => setView\("closed"\)\}/);
  assert.match(read("src/hooks/use-chat.ts"), /supabase\.rpc\("chat_end", \{ _thread: threadId \?\? null \}\)/);
  const admin = read("src/routes/admin.chats.tsx");
  assert.match(admin, /endChat\(selected\.id\)/);
  assert.match(admin, /Ended by them/);
  assert.match(read("src/components/chat/ChatParts.tsx"), /message\.sender === "system"/, "notes are drawn in the middle");
  const sql = read("supabase/migrations/20261213100000_chat_end.sql");
  assert.match(sql, /CHECK \(sender IN \('user', 'office', 'system'\)\)/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.chat_end\(uuid\) FROM PUBLIC, anon;/);
  assert.match(sql, /SECURITY DEFINER SET search_path TO 'public'/);
});

// ---------------------------------------------------------------- product card pictures

test("product cards: the picture fills the top, edge to edge, no white border", () => {
  const card = read("src/components/site/ProductCard.tsx");
  assert.match(read("src/components/site/CardPictures.tsx"), /h-full w-full object-cover object-center/);
  assert.doesNotMatch(card, /object-contain p-2\.5/, "no padding around the picture");
  assert.match(card, /aspect-\[5\/4\]/, "grid cards: a lower picture, so the card is short (client, 18 Dec 2026)");
  assert.doesNotMatch(card, /bg-stone-50\/80/, "no grey frame behind the picture");
  assert.match(card, /w-\[42%\] max-w-44/, "list cards: a wider picture (client, 19 Dec 2026)");
  const picks = read("src/components/site/Promotions.tsx");
  assert.match(picks, /className="block aspect-square overflow-hidden bg-white"/);
  assert.match(picks, /className="object-cover"/);
});

// ---------------------------------------------------------------- phone footer

test("phones get a short footer; bigger screens keep the full one", () => {
  const footer = read("src/components/site/SiteFooter.tsx");
  const phone = footer.slice(footer.indexOf('data-footer="phone"'), footer.indexOf('md:block">'));
  assert.match(footer, /className="px-4 pt-14 pb-24 md:hidden" data-footer="phone"/);
  assert.match(footer, /className="mx-auto hidden max-w-7xl px-6 py-14 md:block"/);
  for (const kept of ["About Us", "Contact", "Privacy Policy", "Call us", "© 2026 Shami Business Ventures Pvt. Ltd."]) assert.ok(phone.includes(kept), kept);
  for (const gone of ["Categories", "Get in touch", "A premium multi-vendor marketplace", "PaymentMethodsFooterLine", "MapPin"]) {
    assert.ok(!phone.includes(gone), `${gone} stays off the phone footer`);
  }
});

// ---------------------------------------------------------------- Kannada

test("the new words have Kannada", () => {
  for (const english of ["End chat", "End this chat?", "Keep chatting", "Chat ended", "Chat ended by customer", "Chat ended by head office",
    "Chat ended by channel partner", "Chat ended by godown staff", "Hide earlier messages", "Ended by you", "Ended by them", "Call us",
    "This chat has ended. Write below any time to start a new chat.", "Could not end the chat"]) {
    assert.notEqual(translateText(english, "kn"), english, english);
  }
  assert.equal(translateText("Show earlier messages (12)", "kn"), "ಹಿಂದಿನ ಸಂದೇಶಗಳನ್ನು ತೋರಿಸಿ (12)");
});

// ---------------------------------------------------------------- lean scrollbars

test("lean (thin) scrollbars on every page and panel; light on the dark menus; hidden ones stay hidden", () => {
  const css = read("src/styles.css");
  const base = css.slice(css.indexOf("@layer base {"));
  assert.match(base, /\* \{\n    scrollbar-width: thin;\n    scrollbar-color: var\(--scrollbar-thumb\) transparent;\n  \}/);
  assert.match(base, /\.bg-midnight,\n  \.bg-navy \{\n    --scrollbar-thumb: oklch\(1 0 0 \/ 0\.28\);/, "a light thumb on the dark side menus");
  assert.match(base, /::-webkit-scrollbar \{\n    width: 6px;\n    height: 6px;\n  \}/, "older app views get a 6 px bar too");
  assert.match(css, /@utility scrollbar-none \{\n  -ms-overflow-style: none;\n  scrollbar-width: none;/, "lists that hide their scrollbar keep hiding it");
});

// ---------------------------------------------------------------- headings are never cut off

test("panel headings and page titles wrap instead of ending in '…' (\"ALL ORD…\")", () => {
  const panel = read("src/components/panel/widgets.tsx");
  assert.match(panel, /<h2 className="max-w-full shrink-0 break-words text-sm font-bold tracking-wide text-navy uppercase">\{title\}<\/h2>/);
  assert.match(panel, /className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b/, "buttons move to the next line when they don't fit");
  for (const file of ["src/components/panel/PanelLayout.tsx", "src/components/partners/PartnerLayout.tsx"]) {
    const layout = read(file);
    // The customer's heading is white on the green bar, so its colour is chosen apart (24 Dec 2026).
    assert.match(layout, /<h1 className=(?:\{cn\()?"break-words text-lg leading-tight font-bold [^>]*>\{title\}<\/h1>/, file);
    assert.doesNotMatch(layout, /<h1 className="truncate/, file);
  }
  assert.doesNotMatch(read("src/components/site/CategoryCards.tsx"), /<h3 className="truncate/);
});

// ---------------------------------------------------------------- orders: search and filters first

test("orders: search and filters sit first in the list, the buttons that do things stay in the heading", () => {
  const page = read("src/routes/admin.orders.tsx");
  const toolbar = page.slice(page.indexOf('data-orders-toolbar=""'), page.indexOf('data-orders-advanced=""'));
  for (const label of ['aria-label="Search orders"', 'aria-label="Order status"', 'aria-label="Payment method"', 'aria-label="Sort orders"']) assert.ok(toolbar.includes(label), label);
  const action = page.slice(page.indexOf('title="All Orders"'), page.indexOf('data-orders-toolbar=""'));
  for (const button of ["+ New order", "Sync from Zoho", "Instant Zoho updates", "Export CSV"]) assert.ok(action.includes(button), button);
  assert.ok(!action.includes("Search order, customer"), "the search box left the heading");
});
