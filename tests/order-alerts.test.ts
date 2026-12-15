import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_ALERT_SETTINGS, branchWords, cleanAlertSettings, itemDailyAverages, orderAlertText, rupees, shouldAnnounce, unusualLines, unusualSpeech,
  AFTER_CHIME_MS, CHIME_MS, DEFAULT_VOICE, ORDER_VOICE_KEY, SUGGESTED_WORDING, branchAnnounced, cleanVoiceSettings, orderSpeech, pickVoiceFor,
  rankVoices, spokenAmount, spokenItems, unusualSpeeches, voiceGender,
} from "../src/lib/order-alerts.ts";

// The client's note (17 Nov 2026): "Notification for each order like Zoho Commerce saying Order received from Challakere
// branch, order amount. & Voice notifications if abnormal sales orders received for item wise sales average per day."
test("each order: received from which branch, and the amount, shown and said", () => {
  assert.equal(branchWords("Grain Bazar Challakere Godown"), "Challakere branch");
  assert.equal(branchWords("Hubli Godown"), "Hubli branch");
  assert.equal(branchWords(""), "the website");
  const text = orderAlertText({ order_no: "CLK-577522-171126-102915", total: 13740 }, "Grain Bazar Challakere Godown");
  assert.equal(text.title, "Order received from Challakere branch");
  assert.equal(text.body, "CLK-577522-171126-102915 · Order amount ₹13,740.00");
  assert.equal(text.speech, "Order received from Challakere branch. Order amount 13,740 rupees.");
  assert.equal(orderAlertText({ order_no: "X", total: 98.04 }, "Challakere Godown").speech, "Order received from Challakere branch. Order amount 98 rupees and 4 paise.");
  assert.equal(rupees(249338.5), "₹2,49,338.50");
});

test("only real, recent orders are announced", () => {
  const now = Date.parse("2026-11-17T10:00:00Z");
  assert.equal(shouldAnnounce({ order_status: "Payment Confirmed", created_at: "2026-11-17T09:58:00Z" }, now), true);
  assert.equal(shouldAnnounce({ order_status: "Accepted", created_at: "2026-11-17T09:58:00Z" }, now), true, "placed by an admin");
  for (const status of ["Awaiting Payment", "Payment Expired", "Cancelled"]) assert.equal(shouldAnnounce({ order_status: status, created_at: "2026-11-17T09:58:00Z" }, now), false, status);
  assert.equal(shouldAnnounce({ order_status: "Packed", created_at: "2026-11-15T09:58:00Z" }, now), false, "an old order only changed");
  assert.equal(shouldAnnounce({ order_status: "Payment Confirmed", created_at: "garbage" }, now), false);
});

test("unusual orders: far above the item's sales per day over the last 30 days", () => {
  const now = Date.parse("2026-11-17T10:00:00Z");
  const day = (n: number) => new Date(now - n * 86_400_000).toISOString();
  // Sugar S1: 240 bags in 30 days = 8 a day. Oil: 30 tins = 1 a day. An old sale (40 days ago) does not count.
  const lines = [
    { product_id: "S1", product_name: "Sugar S1", qty: 200, created_at: day(3) }, { product_id: "S1", product_name: "Sugar S1", qty: 40, created_at: day(20) },
    { product_id: "OIL", product_name: "Oil 15L", qty: 30, created_at: day(10) }, { product_id: "S1", product_name: "Sugar S1", qty: 999, created_at: day(40) },
  ];
  const avg = itemDailyAverages(lines, now, 30);
  assert.deepEqual([avg.get("S1")!.perDay, avg.get("OIL")!.perDay], [8, 1]);
  const settings = DEFAULT_ALERT_SETTINGS; // 3 days' worth, at least 5 units
  assert.deepEqual(unusualLines([{ product_id: "S1", product_name: "Sugar S1", qty: 24 }], avg, settings), [], "3 days' worth is normal");
  assert.deepEqual(unusualLines([{ product_id: "S1", product_name: "Sugar S1", qty: 25 }], avg, settings), [{ name: "Sugar S1", qty: 25, perDay: 8, limit: 24 }]);
  assert.deepEqual(unusualLines([{ product_id: "OIL", product_name: "Oil 15L", qty: 5 }], avg, settings), [], "at least 5 units: small items are not unusual for a few");
  assert.equal(unusualLines([{ product_id: "OIL", product_name: "Oil 15L", qty: 6 }], avg, settings).length, 1);
  assert.deepEqual(unusualLines([{ product_id: "NEW", product_name: "Rice", qty: 15 }], avg, settings), [], "no sales yet: unusual above 5 × 3");
  assert.equal(unusualLines([{ product_id: "NEW", product_name: "Rice", qty: 16 }], avg, settings)[0]!.perDay, 0);
  assert.equal(unusualSpeech("CLK-577522-171126-102915", "Challakere branch", [{ name: "Sugar S1", qty: 25, perDay: 8, limit: 24 }]),
    "Attention. Unusual order from Challakere branch: 25 of Sugar S1, where the usual is 8 a day. Please check order 102915.");
  assert.deepEqual(cleanAlertSettings({ voice: false, factor: 100, minUnits: -3 }), { voice: false, desktop: true, factor: 30, minUnits: 1 });
  assert.deepEqual(cleanAlertSettings(null), DEFAULT_ALERT_SETTINGS);
});

test("wired into the admin panel only, one tab speaking per order", () => {
  const layout = readFileSync(new URL("../src/components/panel/PanelLayout.tsx", import.meta.url), "utf8");
  assert.match(layout, /\{tone === "admin" && <OrderAlerts \/>\}/);
  const alerts = readFileSync(new URL("../src/components/panel/OrderAlerts.tsx", import.meta.url), "utf8");
  assert.match(alerts, /!claim\(order\.id\)/);
  assert.match(alerts, /branchAnnounced\(voice, order\.branch_id\)/, "only the chosen godowns");
  assert.match(alerts, /speak\(orderSpeech\(voice, said\), voice, orderSpeech\(inEnglish\(voice\), said\)\)/, "the office's wording, English when no Kannada voice");
  const speak = readFileSync(new URL("../src/lib/voice-speak.ts", import.meta.url), "utf8");
  assert.match(speak, /utterance\.lang = voice\?\.lang \?\? \(language === "kn" \? "kn-IN" : "en-IN"\)/);
  assert.match(speak, /if \(language === "kn" && !voice\)/);
});

// Owner, 19 Nov 2026: "Need voice notification customization" (then: "make it accurate with the best of your knowledge").
test("office wording: suggested English and Kannada, filled for an order", () => {
  const order = { orderNo: "CLK-577522-191126-133550", total: 5496.5, customer: "Sandesh", godown: "Grain Bazar Challakere Godown",
    lines: [{ product_name: "Sugar S1", qty: 2 }, { product_name: "Ekadantha Oil 850 ml", qty: 1 }] };
  assert.equal(orderSpeech(DEFAULT_VOICE, order), "New order from Challakere branch. 2 Sugar S1, 1 Ekadantha Oil 850 ml. Order amount 5,496 rupees and 50 paise.");
  const kn = cleanVoiceSettings({ language: "kn" });
  assert.equal(kn.orderText, SUGGESTED_WORDING.kn.orderText, "Kannada gets the Kannada wording");
  assert.equal(orderSpeech(kn, { ...order, total: 13740 }), "Challakere ಶಾಖೆಯಿಂದ ಹೊಸ ಆರ್ಡರ್. 2 Sugar S1, 1 Ekadantha Oil 850 ml. ಆರ್ಡರ್ ಮೊತ್ತ 13,740 ರೂಪಾಯಿ.");
  const own = cleanVoiceSettings({ orderText: "  {customer}  ordered for {amount} at {branch}. Order {order}. {unknown} " });
  assert.equal(orderSpeech(own, order), "Sandesh ordered for 5,496 rupees and 50 paise at Challakere. Order 133550.", "unknown words left out, spaces tidied");
  assert.equal(spokenItems([1, 2, 3, 4, 5].map((n) => ({ product_name: `P${n}`, qty: 1.5 })), "en"), "1.5 P1, 1.5 P2, 1.5 P3, and 2 more");
  assert.equal(spokenAmount(98.04, "en"), "98 rupees and 4 paise");
  assert.equal(spokenAmount(98.04, "kn"), "98 ರೂಪಾಯಿ 4 ಪೈಸೆ");
});

test("unusual wording, with the usual a day or almost none", () => {
  const line = { name: "Sugar S1", qty: 25, perDay: 8, limit: 24 };
  assert.deepEqual(unusualSpeeches(DEFAULT_VOICE, "CLK-577522-191126-133550", "Grain Bazar Challakere Godown", [line, { ...line, name: "Rice", perDay: 0 }]), [
    "Attention please. Unusual order from Challakere branch. 25 Sugar S1, when the usual is 8 a day. Please check order 133550.",
    "Attention please. Unusual order from Challakere branch. 25 Rice, when the usual is almost none. Please check order 133550.",
  ]);
  assert.equal(unusualSpeeches(cleanVoiceSettings({ language: "kn" }), "X-1", "Hubli Godown", [line])[0],
    "ದಯವಿಟ್ಟು ಗಮನಿಸಿ. Hubli ಶಾಖೆಯಿಂದ ಅಸಾಮಾನ್ಯ ಆರ್ಡರ್. Sugar S1 25, ಸಾಮಾನ್ಯವಾಗಿ ದಿನಕ್ಕೆ 8. ಆರ್ಡರ್ 1 ಪರಿಶೀಲಿಸಿ.");
});

test("voice settings are cleaned; godown filter; voice choice", () => {
  assert.deepEqual(cleanVoiceSettings(null), DEFAULT_VOICE);
  const v = cleanVoiceSettings({ repeat: 9, rate: 3, chime: false, factor: 0, minUnits: 2.4, branches: ["BR-CLK", "x y", 5], orderText: "x".repeat(400) });
  assert.equal(v.repeat, 3); assert.equal(v.rate, 1.3); assert.equal(v.chime, false); assert.equal(v.factor, 1.5); assert.equal(v.minUnits, 2);
  assert.deepEqual(v.branches, ["BR-CLK"]);
  assert.equal(v.orderText.length, 300);
  assert.equal(branchAnnounced(DEFAULT_VOICE, null), true, "no godowns ticked = all");
  assert.equal(branchAnnounced(v, "BR-CLK"), true);
  assert.equal(branchAnnounced(v, "another"), false);
  assert.equal(branchAnnounced(v, null), false);
  const voices = [{ lang: "en-US", name: "US" }, { lang: "en_IN", name: "Heera" }, { lang: "hi-IN", name: "Hindi" }];
  assert.equal(pickVoiceFor(voices, "en")?.name, "Heera");
  assert.equal(pickVoiceFor(voices, "kn"), null, "no Kannada voice: English is said instead");
  assert.equal(pickVoiceFor([...voices, { lang: "kn-IN", name: "Kannada" }], "kn")?.name, "Kannada");
});

// Client, 15 Dec 2026: "in my laptop admin getting boy voice and starting with delay … my colleague's laptop same admin
// getting girl voice and … starting prior". Same kind of voice, chosen the same way, on every computer.
test("every computer picks the office's kind of voice, installed first, Indian English first", () => {
  assert.equal(voiceGender("Microsoft Heera - English (India)"), "female");
  assert.equal(voiceGender("Microsoft Ravi - English (India)"), "male");
  assert.equal(voiceGender("Microsoft Neerja Online (Natural) - English (India)"), "female");
  assert.equal(voiceGender("Microsoft Prabhat Online (Natural) - English (India)"), "male");
  assert.equal(voiceGender("Google UK English Female"), "female");
  assert.equal(voiceGender("Google UK English Male"), "male");
  assert.equal(voiceGender("Google US English"), "female");
  assert.equal(voiceGender("Microsoft Zira - English (United States)"), "female");
  assert.equal(voiceGender("Microsoft David - English (United States)"), "male");
  assert.equal(voiceGender("Microsoft Sapna Online (Natural) - Kannada (India)"), "female");
  assert.equal(voiceGender("Google हिन्दी"), null);

  // The boss's laptop (Edge: online voices listed first, a man first) and a colleague's (Chrome: Heera installed).
  const edge = [
    { name: "Microsoft Prabhat Online (Natural) - English (India)", lang: "en-IN", localService: false },
    { name: "Microsoft Neerja Online (Natural) - English (India)", lang: "en-IN", localService: false },
    { name: "Microsoft Ravi - English (India)", lang: "en-IN", localService: true },
    { name: "Microsoft Heera - English (India)", lang: "en-IN", localService: true },
    { name: "Microsoft Mark - English (United States)", lang: "en-US", localService: true },
  ];
  const chrome = [
    { name: "Google US English", lang: "en-US", localService: false },
    { name: "Microsoft David - English (United States)", lang: "en-US", localService: true },
    { name: "Microsoft Heera - English (India)", lang: "en-IN", localService: true },
    { name: "Microsoft Ravi - English (India)", lang: "en-IN", localService: true },
  ];
  assert.equal(pickVoiceFor(edge, "en", "female")?.name, "Microsoft Heera - English (India)");
  assert.equal(pickVoiceFor(chrome, "en", "female")?.name, "Microsoft Heera - English (India)", "the same voice on both");
  assert.equal(pickVoiceFor(edge, "en", "male")?.name, "Microsoft Ravi - English (India)");
  assert.equal(pickVoiceFor(chrome, "en", "male")?.name, "Microsoft Ravi - English (India)");
  // No Indian voice installed: still a woman, installed (starts at once) before online.
  const plain = [
    { name: "Google UK English Male", lang: "en-GB", localService: false },
    { name: "Microsoft Neerja Online (Natural) - English (India)", lang: "en-IN", localService: false },
    { name: "Microsoft David - English (United States)", lang: "en-US", localService: true },
    { name: "Microsoft Zira - English (United States)", lang: "en-US", localService: true },
  ];
  assert.equal(pickVoiceFor(plain, "en", "female")?.name, "Microsoft Zira - English (United States)");
  assert.deepEqual(rankVoices(plain, "en", "female").map((v) => v.name.split(" ")[1]), ["Zira", "Neerja", "David", "UK"]);
  assert.equal(pickVoiceFor([{ name: "Hindi", lang: "hi-IN" }], "en"), null);
  assert.equal(pickVoiceFor([{ name: "Microsoft Gagan Online (Natural) - Kannada (India)", lang: "kn-IN", localService: false },
    { name: "Microsoft Sapna Online (Natural) - Kannada (India)", lang: "kn-IN", localService: false }], "kn", "female")?.name.split(" ")[1], "Sapna");
  assert.equal(cleanVoiceSettings({}).gender, "female");
  assert.equal(cleanVoiceSettings({ gender: "male" }).gender, "male");
  assert.equal(cleanVoiceSettings({ gender: "x" }).gender, "female");
});

test("chime, then the words 0.2 s after it ends, one alert at a time, after the voice list arrives", () => {
  assert.equal(CHIME_MS, 550);
  assert.equal(AFTER_CHIME_MS, 200);
  const src = readFileSync(new URL("../src/lib/voice-speak.ts", import.meta.url), "utf8");
  assert.match(src, /const voices = await loadVoices\(\);/);
  assert.match(src, /if \(v\.chime && \(await chime\(\)\)\) await wait\(CHIME_MS \+ AFTER_CHIME_MS\);/);
  assert.match(src, /line = line\.then\(run, run\);/);
  assert.match(src, /sound \?\?= new Ctx\(\);/, "one sound device, woken before the chime");
  assert.doesNotMatch(src, /setTimeout\(say, 700\)/);
  const panel = readFileSync(new URL("../src/components/panel/OrderVoicePanel.tsx", import.meta.url), "utf8");
  assert.match(panel, /Woman's voice/);
  assert.match(panel, /This computer says it with/);
});

test("Admin › Settings › Order alerts saves one wording for the office", () => {
  const settings = readFileSync(new URL("../src/routes/admin.settings.tsx", import.meta.url), "utf8");
  assert.match(settings, /<TabsTrigger value="alerts">Order alerts<\/TabsTrigger>/);
  assert.match(settings, /<OrderVoicePanel \/>/);
  const hook = readFileSync(new URL("../src/hooks/use-office-voice.ts", import.meta.url), "utf8");
  assert.match(hook, /key: ORDER_VOICE_KEY, value: value as unknown as Json, is_public: false/, "admins only (settings_admin_write)");
  assert.equal(ORDER_VOICE_KEY, "order_voice_alerts");
});

// Owner, 19 Nov 2026: "order notification sound enable for channel partner login and staff portal login".
test("channel partner and staff panels get their own godown's order alerts", () => {
  const alerts = readFileSync(new URL("../src/components/panel/OrderAlerts.tsx", import.meta.url), "utf8");
  assert.match(alerts, /supabase\.rpc\("my_godown_order_alerts"/, "they cannot read orders: a function gives their godown's");
  assert.match(alerts, /if \(first\) continue;/, "orders already there when the page opens are not said");
  assert.match(alerts, /GODOWN_POLL_MS = 20_000/);
  assert.match(readFileSync(new URL("../src/components/partners/PartnerLayout.tsx", import.meta.url), "utf8"), /<GodownOrderAlerts ordersPage="\/partner\/orders" \/>/);
  assert.match(readFileSync(new URL("../src/routes/staff.index.tsx", import.meta.url), "utf8"), /<GodownOrderAlerts \/>/);
  const sql = readFileSync(new URL("../supabase/migrations/20261119200000_godown_order_alerts.sql", import.meta.url), "utf8");
  assert.match(sql, /FROM public\.channel_partners WHERE user_id = auth\.uid\(\) AND status = 'active'/);
  assert.match(sql, /FROM public\.staff_employees WHERE user_id = auth\.uid\(\) AND status = 'active'/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.my_godown_order_alerts\(timestamptz, boolean\) FROM PUBLIC, anon;/);
});
