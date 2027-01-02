// My profile > Name > Edit. Static demo build, see admin-signout-email.e2e.mjs for how to run.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
const { chromium } = await import(pathToFileURL(join(process.env.PLAYWRIGHT_PATH, "playwright-core", "index.mjs")).href);
const BASE = process.env.BASE_URL ?? "http://localhost:5333";
const browser = await chromium.launch({ channel: "chrome" });
after(() => browser.close());

for (const width of [360, 1280]) test(`edit, cancel, refuse and save the name at ${width} px`, async () => {
  const page = await (await browser.newContext({ viewport: { width, height: 800 } })).newPage();
  await page.goto(`${BASE}/privacy`);
  await page.evaluate(() => localStorage.setItem("sbv-state-v2", JSON.stringify({ user: { id: "A1", name: "Office Admin", email: "o@test.local", role: "admin" } })));
  await page.goto(`${BASE}/admin/profile`, { waitUntil: "networkidle" });
  const shown = page.locator("[data-admin-name]"); const box = page.locator("#admin-name");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/name-${width}-a.png` });
  await page.getByRole("button", { name: "Edit name" }).click();
  await box.fill("Someone else");
  await page.getByRole("button", { name: "Cancel", exact: true }).first().click();
  assert.equal(await shown.innerText(), "Office Admin");
  await page.getByRole("button", { name: "Edit name" }).click();
  assert.equal(await box.inputValue(), "Office Admin");
  await box.fill(" ");
  await box.press("Enter");
  await page.locator("#admin-name-problem").waitFor();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/name-${width}-b.png` });
  await box.fill("  Indra   Kumar K ");
  await page.getByRole("button", { name: "Save name" }).click();
  await shown.waitFor();
  assert.equal(await shown.innerText(), "Indra Kumar K");
  await page.locator("[data-sonner-toast]", { hasText: "Name saved" }).waitFor();
  if (width > 1000) assert.ok(await page.locator("header", { hasText: "Indra Kumar K" }).count(), "the name at the top follows");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await shown.innerText(), "Indra Kumar K");
});
