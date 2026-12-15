// Ratings and reviews from real buyers, in a real browser (Playwright) against the static demo build (client, 15 Dec
// 2026: "ratings and reviews working accurately and visible to store front … like Flipkart and all the big e-commerce
// platforms"). Demo data: published demo reviews give the stars; ORD-10007 is a handed-over order of customer C1007.
// The admin's "Show ratings and reviews" switch is answered ON by the stubbed settings read. Nothing live is touched.
//   PLAYWRIGHT_PATH=... BASE_URL=http://localhost:5332 CHROME_PATH=... node --test tests/e2e/ratings-reviews.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5332";
const SUPABASE = "http://127.0.0.1:9";
const SHOTS = process.env.SHOTS;
const home = process.env.PLAYWRIGHT_PATH;
if (!home) throw new Error("Set PLAYWRIGHT_PATH to a node_modules folder holding playwright-core");
const { chromium } = await import(pathToFileURL(join(home, "playwright-core", "index.mjs")).href);

let browser;
let context;
const pageErrors = [];
before(async () => {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
  context = await browser.newContext({ viewport: { width: 1366, height: 900 }, timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await context.route(`${SUPABASE}/**`, (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    }
    const headers = { "access-control-allow-origin": "*" };
    if (request.url().includes("/settings") && request.url().includes("storefront_display")) {
      const row = { value: { showRatings: true, showPopularProducts: true } };
      const single = (request.headers()["accept"] ?? "").includes("vnd.pgrst.object");
      return route.fulfill({ status: 200, contentType: "application/json", headers, body: JSON.stringify(single ? row : [row]) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", headers, body: "[]" });
  });
});
after(async () => {
  await browser?.close();
  assert.deepEqual(pageErrors, [], "no script errors on any page");
});

async function newPage() {
  const page = await context.newPage();
  page.on("pageerror", (error) => { if (!/Minified React error #418/.test(error.message)) pageErrors.push(`${page.url()}: ${error.message}`); });
  return page;
}
const open = async (page, path) => {
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
};
async function signIn(page, who, buyerId = "C1007") {
  await open(page, "/");
  await page.evaluate(([who, buyerId]) => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    const users = {
      admin: { id: "A1", name: "Office Admin", email: "admin@test.local", role: "admin" },
      buyer: { id: buyerId, name: "Demo Buyer", email: "buyer@test.local", role: "customer" },
    };
    localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: who ? users[who] : null }));
  }, [who, buyerId]);
}

/** The product page's figures: average, "N ratings & M reviews", and the 5→1 bar counts. */
async function pageFigures(page) {
  const box = page.locator("[data-product-reviews]");
  await box.waitFor();
  if (await box.locator("[data-no-ratings]").count()) return { ratings: 0 };
  const count = (await box.locator("[data-rating-count]").innerText()).trim();
  const bars = await box.locator("[data-star-bar]").evaluateAll((rows) => rows.map((row) => Number(row.lastElementChild?.textContent?.replace(/\D/g, "") || 0)));
  const average = Number(await box.locator("[data-rating-breakdown] .text-4xl").innerText());
  const ratings = Number(count.match(/^([\d,]+) rating/)?.[1]?.replace(/,/g, "") ?? 0);
  return { count, bars, average, ratings };
}

test("visitor: card stars = the product page's (published reviews only), breakdown adds up, reviews by certified buyers", async () => {
  const page = await newPage();
  await signIn(page, null);
  await open(page, "/shop");
  const cards = page.locator("[data-card-rating]");
  await cards.first().waitFor({ timeout: 10000 });
  const card = page.locator("article", { has: page.locator("[data-card-rating]") }).first();
  const cardText = await card.locator("[data-card-rating]").innerText();
  const [cardAverage, cardCount] = [Number(cardText.match(/^([\d.]+)/)[1]), Number(cardText.match(/\(([\d,]+)\)/)[1].replace(/,/g, ""))];
  await open(page, await card.locator('a[href^="/product/"]').first().getAttribute("href"));

  const figures = await pageFigures(page);
  assert.equal(figures.ratings, cardCount, "same count on the card and the page");
  assert.equal(figures.average, cardAverage, "same average on the card and the page");
  assert.equal(figures.bars.reduce((a, b) => a + b, 0), figures.ratings, "the 5→1 bars add up to the ratings");
  const weighted = figures.bars.reduce((sum, n, i) => sum + n * (5 - i), 0) / figures.ratings;
  assert.equal(Math.round(weighted * 10 + 1e-9) / 10, figures.average, "the average is the bars' average");
  assert.match(await page.locator("[data-product-rating]").innerText(), new RegExp(figures.count.replace(/[&]/g, "&")));

  const reviews = page.locator("[data-product-reviews] [data-review]");
  assert.ok(await reviews.count() > 0);
  assert.match(await reviews.first().innerText(), /Certified buyer/);
  assert.equal(await page.locator("[data-rate-product]").count(), 0, "a visitor cannot rate");
  assert.match(await page.locator("[data-product-reviews]").innerText(), /Bought this\? Log in to rate it\./);

  // Filter by stars and sort.
  const five = figures.bars[0];
  await page.locator('[data-star-bar="5"]').click();
  const fiveShown = await reviews.evaluateAll((rows) => rows.map((row) => row.querySelector("[data-rating-pill]")?.getAttribute("data-rating-pill")));
  assert.ok(fiveShown.every((v) => v === "5.0"), JSON.stringify(fiveShown));
  assert.ok(fiveShown.length <= five);
  await page.locator('[data-star-bar="5"]').click();
  await page.locator("[data-review-sort]").selectOption("negative");
  const order = await reviews.evaluateAll((rows) => rows.map((row) => Number(row.querySelector("[data-rating-pill]")?.getAttribute("data-rating-pill"))));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "negative first");
  if (SHOTS) await page.locator("[data-product-reviews]").screenshot({ path: join(SHOTS, "reviews-product-page.png") });
  await page.close();
});

test("buyer: rates stars alone (counts at once) and writes a review (waits for head office); admin approves and replies", async () => {
  const page = await newPage();
  // Demo customers with handed-over orders: the first with a product still on the shop (its name is a link) not rated yet.
  let productId = null;
  let orderNo = null;
  for (const buyer of ["C1007", "C1001", "C1010", "C1011", "C1017", "C1020", "C1021", "C1027", "C1030", "C1031"]) {
    await signIn(page, "buyer", buyer);
    await open(page, "/account/reviews");
    const list = page.locator("[data-rate-list]");
    if (!(await list.count())) continue;
    const rows = list.locator("[data-rate-row]");
    const open_ = rows.filter({ has: page.getByRole("button", { name: "Rate", exact: true }) }).filter({ has: page.locator('a[href^="/product/"]') });
    if (!(await open_.count())) continue;
    productId = await open_.first().getAttribute("data-rate-row");
    orderNo = (await open_.first().innerText()).match(/Order (ORD-\d+)/)?.[1];
    break;
  }
  assert.ok(productId && orderNo, "a demo buyer has a product to rate");
  await open(page, `/product/${productId}`);
  const before = await pageFigures(page);

  // Stars alone, from the product page.
  await page.locator(`[data-rate-product="${productId}"]`).click();
  const dialog = page.locator("[data-review-dialog]");
  await dialog.locator('[data-star-pick="4"]').click();
  assert.match(await dialog.innerText(), /Very good/);
  await dialog.locator("[data-review-submit]").click();
  await page.getByText("Thank you! Your rating is on the shop.").waitFor();
  await page.locator('[data-my-review="Published"]').waitFor();
  const after = await pageFigures(page);
  assert.equal(after.ratings, before.ratings + 1, "counted at once");
  assert.equal((after.bars?.[1] ?? 0), (before.bars?.[1] ?? 0) + 1, "one more 4-star");

  // Change it to a written review: waits for head office, and leaves the stars until checked.
  await page.locator(`[data-rate-product="${productId}"]`).click();
  await dialog.locator('[data-star-pick="2"]').click();
  await dialog.getByLabel(/Title/).fill("Bags came torn");
  await dialog.getByLabel(/Your review/).fill("Rice was fine but two bags were torn at the corner.");
  await dialog.locator("[data-review-submit]").click();
  await page.getByText("Thank you! Your review shows once Grain Bazar checks it.").waitFor();
  await page.locator('[data-my-review="Pending"]').waitFor();
  assert.equal((await pageFigures(page)).ratings, before.ratings, "not counted while waiting");
  assert.match(await page.locator('[data-my-review="Pending"]').innerText(), /Waiting for Grain Bazar to check your review/);

  // The order page shows it under the line.
  await open(page, `/account/orders/${orderNo}`);
  await page.locator(`[data-item-rate="${productId}"]`).waitFor();
  assert.match(await page.locator(`[data-item-rate="${productId}"]`).innerText(), /Waiting for check/);

  // Head office approves and replies.
  await signIn(page, "admin");
  await open(page, "/admin/reviews");
  const card = page.locator("div.rounded-lg.border", { hasText: "Bags came torn" }).first();
  await card.waitFor();
  assert.match(await card.innerText(), /Shown on the shop as: Demo B\./);
  await card.getByRole("button", { name: "Approve" }).click();
  await card.getByRole("button", { name: "Reply" }).click();
  await card.getByLabel("Reply from Grain Bazar").fill("Sorry about the bags. We have changed the stitching supplier.");
  await card.getByRole("button", { name: "Save reply" }).click();
  await page.getByText("Reply saved").waitFor();

  await signIn(page, null);
  await open(page, `/product/${productId}`);
  const final = await pageFigures(page);
  assert.equal(final.ratings, before.ratings + 1);
  const mine = page.locator("[data-review]", { hasText: "Bags came torn" });
  await mine.waitFor();
  const text = await mine.innerText();
  assert.match(text, /^2\s*Bags came torn/);
  assert.match(text, /Demo B\.[\s\S]*Certified buyer/);
  assert.match(text, /REPLY FROM GRAIN BAZAR[\s\S]*changed the stitching supplier/i);
  if (SHOTS) await mine.screenshot({ path: join(SHOTS, "reviews-with-reply.png") });
  await page.close();
});
