// Real-Postgres check of 20261219100000_profile_details_locked.sql (client, 19 Dec 2026: "we shouldn't allow users to edit
// email / phone / customer id ... Disable edits for all PII details"). PGlite with every migration of the repo (the new one
// applied twice); nothing live is touched. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/profile-details-locked.db-test.mjs
//
// It must end with "profile details locked OK".
import assert from "node:assert/strict";
import { makeWorld, sqlOf, ADMIN, C1, C2, VENDOR_USER } from "./preorder-world.mjs";

const w = await makeWorld({ migrate: true });
const { q, one, as } = w;
await w.db.exec(sqlOf("20261219100000_profile_details_locked.sql"));
await w.db.exec(sqlOf("20261219100000_profile_details_locked.sql"));

const profile = (id) => one("SELECT full_name, email, phone, company, avatar_url FROM public.profiles WHERE id = $1", [id]);
const office = (sql, args) => as(null, "postgres", () => q(sql, args));
await office("UPDATE public.profiles SET full_name = 'Asha', email = 'asha@example.com', phone = '9876543210' WHERE id = $1", [C1]);

// The customer's own direct change is held back, without an error; other columns still save.
await as(C1, "authenticated", () => q(
  "UPDATE public.profiles SET full_name = 'Someone Else', phone = '+919000000001', avatar_url = 'a.png' WHERE id = $1", [C1]));
assert.deepEqual(await profile(C1), { full_name: "Asha", email: "asha@example.com", phone: "9876543210", company: (await profile(C1)).company, avatar_url: "a.png" });
// The email was never theirs to write (the column is not granted).
await w.refuses(() => as(C1, "authenticated", () => q("UPDATE public.profiles SET email = 'other@example.com' WHERE id = $1", [C1])), /permission denied/, "email");

// Signing up again with another name (save_profile) keeps the old one; the same phone may gain its +91.
await as(C1, "authenticated", () => q("SELECT public.save_profile('New Name', '+919876543210')"));
assert.equal((await profile(C1)).full_name, "Asha");
assert.equal((await profile(C1)).phone, "+919876543210");
await as(C1, "authenticated", () => q("SELECT public.save_profile('New Name', '+919000000002')"));
assert.equal((await profile(C1)).phone, "+919876543210");
await as(C1, "authenticated", () => q("SELECT public.save_profile('New Name', '')"));
assert.equal((await profile(C1)).phone, "+919876543210", "an empty phone does not wipe it");

// A new account is empty: sign-up fills it once.
await office("UPDATE public.profiles SET full_name = '', email = '', phone = NULL WHERE id = $1", [C2]);
await as(C2, "authenticated", () => q("SELECT public.save_profile('Bala', '+919876543211')"));
assert.deepEqual([(await profile(C2)).full_name, (await profile(C2)).phone], ["Bala", "+919876543211"]);

// The office changes anyone's; so does the server (Zoho), which has no signed-in person.
await as(ADMIN, "authenticated", () => q("UPDATE public.profiles SET full_name = 'Asha K', phone = '+919000000003' WHERE id = $1", [C1]));
assert.deepEqual([(await profile(C1)).full_name, (await profile(C1)).phone], ["Asha K", "+919000000003"]);
await office("UPDATE public.profiles SET email = 'asha.k@example.com' WHERE id = $1", [C1]);
assert.equal((await profile(C1)).email, "asha.k@example.com");

// Checkout's company name (GST bill) is not one of the locked details.
await as(C1, "authenticated", () => q("UPDATE public.profiles SET company = 'Asha Stores' WHERE id = $1", [C1]));
assert.equal((await profile(C1)).company, "Asha Stores");

// Vendors and admins keep editing their own.
await as(VENDOR_USER, "authenticated", () => q("UPDATE public.profiles SET full_name = 'Vendor New', phone = '+919000000004' WHERE id = $1", [VENDOR_USER]));
assert.deepEqual([(await profile(VENDOR_USER)).full_name, (await profile(VENDOR_USER)).phone], ["Vendor New", "+919000000004"]);
await as(ADMIN, "authenticated", () => q("UPDATE public.profiles SET full_name = 'Office New' WHERE id = $1", [ADMIN]));
assert.equal((await profile(ADMIN)).full_name, "Office New");

console.log("profile details locked OK");
