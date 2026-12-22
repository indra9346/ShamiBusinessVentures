import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { alertTiming, createOrderWatch, placedClock } from "../src/lib/order-watch.ts";
import {
  DEFAULT_ALERT_SETTINGS, branchWords, cleanAlertSettings, itemDailyAverages, orderAlertText, rupees, unusualLines, unusualSpeech,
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

// Client, 22 Dec 2026: "Today orders came at morning but voice notifications came now" (16:19).
const at = (clock: string) => new Date(`2026-12-22T${clock}+05:30`).toISOString();
type O = { id: string; placed_at: string; branch?: string };
/** One computer: a clock, the server's orders, what it said and what it showed as missed. */
function computer(server: O[], claimed = new Set<string>()) {
  const pc = { now: at("10:00:00"), online: true, said: [] as string[], missed: [] as string[][], asked: [] as (string | null)[], claimed };
  const watch = createOrderWatch<O>({
    read: async (since) => {
      pc.asked.push(since);
      if (!pc.online) return null;
      const from = since ? Date.parse(since) : Date.parse(pc.now) - 12 * 3600_000;
      return { now: pc.now, orders: server.filter((o) => Date.parse(o.placed_at) >= from && Date.parse(o.placed_at) <= Date.parse(pc.now)) };
    },
    wanted: (o) => o.branch !== "OTHER",
    claim: (id) => !pc.claimed.has(id) && Boolean(pc.claimed.add(id)),
    say: (o) => pc.said.push(o.id), missed: (list) => pc.missed.push(list.map((o) => o.id)),
  });
  const go = async (clock: string) => { pc.now = at(clock); await watch.check(); };
  return { pc, go, watch };
}

test("22 Dec: orders placed at 10:09 are said at 10:09, and nothing is said at 16:15 when the Zoho check touches them", async () => {
  const { pc, go } = computer([{ id: "100237", placed_at: at("10:09:45") }, { id: "100654", placed_at: at("10:09:36") }]);
  await go("10:09:30"); assert.deepEqual(pc.said, []);
  await go("10:09:50"); assert.deepEqual(pc.said.sort(), ["100237", "100654"]);
  await go("10:10:10"); await go("16:15:24"); await go("16:19:00");
  assert.equal(pc.said.length, 2); assert.deepEqual(pc.missed, []);
});

test("a computer asleep in the morning shows them once as missed, never speaks them as new, and says the next one", async () => {
  const server = [{ id: "A", placed_at: at("10:09:36") }, { id: "B", placed_at: at("10:09:45") }];
  const { pc, go } = computer(server);
  await go("16:15:24");
  assert.deepEqual(pc.said, []); assert.deepEqual(pc.missed, [["A", "B"]]);
  await go("16:15:44"); assert.equal(pc.missed.length, 1, "once");
  server.push({ id: "C", placed_at: at("16:20:00") });
  await go("16:20:05"); assert.deepEqual(pc.said, ["C"]);
});

test("the internet drops for 2 minutes: the order placed meanwhile is still said; for longer it is shown as missed", async () => {
  const server: O[] = []; const { pc, go } = computer(server);
  await go("11:00:00"); pc.online = false;
  server.push({ id: "X", placed_at: at("11:00:40") });
  await go("11:01:00"); await go("11:02:00"); assert.deepEqual(pc.said, []);
  pc.online = true; await go("11:02:40"); assert.deepEqual(pc.said, ["X"]);
  pc.online = false; server.push({ id: "Y", placed_at: at("12:00:00") }); await go("12:10:00");
  pc.online = true; await go("12:30:00"); assert.deepEqual(pc.said, ["X"]); assert.deepEqual(pc.missed, [["Y"]]);
});

test("two tabs say an order once; another godown is left alone; a stopped panel says nothing; the limits", async () => {
  const claimed = new Set<string>(); const server: O[] = [{ id: "A", placed_at: at("10:00:00") }, { id: "H", placed_at: at("10:00:00"), branch: "OTHER" }];
  const one = computer(server, claimed), two = computer(server, claimed);
  await Promise.all([one.go("10:00:10"), two.go("10:00:10")]);
  assert.equal(one.pc.said.length + two.pc.said.length, 1); assert.ok(!claimed.has("H"));
  server.push({ id: "B", placed_at: at("10:01:00") }); one.watch.stop(); await one.go("10:01:10"); assert.ok(!one.pc.said.includes("B"));
  assert.equal(alertTiming(at("10:00:00"), at("10:05:00")), "say"); assert.equal(alertTiming(at("10:00:00"), at("10:05:01")), "missed");
  assert.equal(alertTiming("2026-12-21T10:00:00Z", "2026-12-22T00:00:00Z"), "old"); assert.equal(alertTiming("x", at("10:00:00")), "old");
  assert.match(placedClock(at("10:09:36")), /10:09\s*am/i);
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
  assert.match(alerts, /supabase\.rpc\("admin_order_alerts"/, "by the moment placed, not any change to an order");
  assert.doesNotMatch(alerts, /payload\.new/, "a changed order alone is never announced");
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
  assert.match(readFileSync(new URL("../src/lib/order-watch.ts", import.meta.url), "utf8"), /WATCH_EVERY_MS = 20_000/);
  assert.match(readFileSync(new URL("../src/components/partners/PartnerLayout.tsx", import.meta.url), "utf8"), /<GodownOrderAlerts ordersPage="\/partner\/orders" \/>/);
  assert.match(readFileSync(new URL("../src/routes/staff.index.tsx", import.meta.url), "utf8"), /<GodownOrderAlerts \/>/);
  const sql = readFileSync(new URL("../supabase/migrations/20261119200000_godown_order_alerts.sql", import.meta.url), "utf8");
  assert.match(sql, /FROM public\.channel_partners WHERE user_id = auth\.uid\(\) AND status = 'active'/);
  assert.match(sql, /FROM public\.staff_employees WHERE user_id = auth\.uid\(\) AND status = 'active'/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.my_godown_order_alerts\(timestamptz, boolean\) FROM PUBLIC, anon;/);
});
