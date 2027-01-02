import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { kn } from "../src/lib/i18n-kn.ts";

// Client, 24 Dec 2026: "allow to add email if they skipped it during signup. Add email -> verify -> then it becomes read only".
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("only a signed-in customer with no email gets Add email; guests do not", () => {
  assert.match(read("src/routes/account.profile.tsx"), /user && !user\.guest && !user\.email\?\.trim\(\) && <AddEmail \/>/);
});

test("the code goes to this same account, and nothing is written to the profile by the page", () => {
  const otp = read("src/lib/otp.ts");
  assert.match(otp, /via === "email" && addEmail\n\s+\? await supabase\.auth\.updateUser\(\{ email: cleanEmail \}/);
  assert.match(otp, /type: addEmail \? "email_change" : "email"/);
  const box = read("src/components/site/AddEmail.tsx");
  assert.match(box, /if \(await otp\.verify\(\)\) finish\(clean\)/);
  assert.doesNotMatch(box, /from\("profiles"\)|rpc\(/);
});

test("Kannada for the new words", () => {
  for (const text of ["Add email", "Your email address", "Send code", "Verify email", "Your email is verified and saved", "This email is already used by another account"]) assert.ok(kn[text], text);
});
