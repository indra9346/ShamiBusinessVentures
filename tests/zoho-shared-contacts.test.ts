/* Website accounts with one phone share one Zoho contact (31 Dec 2026). The server's own function, against a pretend Zoho. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import * as core from "../src/lib/zoho-sync-core.ts";

const source = readFileSync(new URL("../src/lib/zoho-commerce.functions.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const fn = (name: string) => {
  const start = source.search(new RegExp(`^async function ${name}\\(`, "m"));
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf("\n}\n", start) + 3);
};
type Link = { user_id: string; contact_type: string; zoho_contact_id: string; shared: boolean };
type Person = { id: string; full_name: string; email: string; phone: string; company: string | null; gstin: string | null };
const person = (id: string, more: Partial<Person> = {}): Person => ({ id, full_name: `Name ${id}`, email: "", phone: "+919999900001", company: null, gstin: null, ...more });

function world(people: Person[], links: Link[], contacts: string[]) {
  const calls: string[] = [];
  const tables: Record<string, Record<string, unknown>[]> = { profiles: people, user_roles: people.map((p) => ({ user_id: p.id, role: "customer" })), addresses: [], zoho_contact_links: links };
  const db = {
    from: (table: string) => {
      let rows = tables[table]!;
      let one = false;
      const query: Record<string, unknown> = {
        select: () => query, order: () => query, limit: () => query,
        eq: (key: string, value: unknown) => { rows = rows.filter((row) => row[key] === value); return query; },
        in: (key: string, values: unknown[]) => { rows = rows.filter((row) => values.includes(row[key])); return query; },
        maybeSingle: () => { one = true; return query; },
        upsert: async (row: Link) => {
          if (!row.shared && links.some((l) => !l.shared && l.zoho_contact_id === row.zoho_contact_id && l.user_id !== row.user_id)) return { error: { message: "duplicate" } };
          const at = links.findIndex((l) => l.user_id === row.user_id);
          if (at >= 0) links[at] = { ...links[at]!, ...row }; else links.push(row);
          return { error: null };
        },
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: one ? rows[0] ?? null : rows, error: null }).then(ok),
      };
      return query;
    },
  };
  const scope: Record<string, unknown> = {
    ...core, str: (v: unknown) => (v == null ? "" : String(v)), splitContactName: (n: string) => ({ first_name: n, last_name: "" }),
    cleanAndValidateGstin: (g: string | null) => (g ? { isValid: true, gstin: g } : { isValid: false }), saveZohoContactNumber: async () => undefined,
    zohoContactNumberOf: () => undefined, upsertPrimaryContactPerson: async () => { calls.push("person"); }, contactUsedByCustomerOrders: async () => null,
    NeedsReviewError: class extends Error {},
    inventoryRequest: async (_r: unknown, _o: unknown, _t: unknown, resource: string, method: string, body: Record<string, unknown> | undefined, query: { email?: string } = {}) => {
      calls.push(`${method} ${resource}`);
      if (method === "GET") return { contacts: contacts.map((id) => ({ contact_id: id, contact_type: "customer", email: query.email })) };
      return { contact: { contact_id: method === "POST" ? "NEW" : resource.split("/")[1], name: body?.["contact_name"] } };
    },
  };
  const run = new Function(...Object.keys(scope), `${stripTypeScriptTypes(`${fn("zohoContactOwners")}\n${fn("upsertZohoContact")}`)}\nreturn upsertZohoContact;`)(...Object.values(scope)) as (...a: unknown[]) => Promise<string>;
  return { calls, links, sync: (id: string) => run(db, "in", "org", "t", id, "customer") };
}
const owned = (user: string, contact: string): Link => ({ user_id: user, contact_type: "customer", zoho_contact_id: contact, shared: false });

test("a second account with the same phone shares the contact and never writes to it", async () => {
  const w = world([person("a"), person("b")], [owned("a", "Z1")], ["Z1"]);
  assert.equal(await w.sync("b"), "Z1");
  assert.deepEqual(w.calls, ["GET contacts"], "read only: the first account's name and address stay");
  assert.equal(w.links.find((l) => l.user_id === "b")!.shared, true);
  assert.equal(await w.sync("b"), "Z1");
  assert.deepEqual(w.calls, ["GET contacts"], "later syncs need no Zoho call at all");
  assert.equal(await w.sync("a"), "Z1");
  assert.ok(w.calls.includes("PUT contacts/Z1"), "the owner still updates its contact");
});

test("another company or GSTIN on the same phone gets its own contact", async () => {
  for (const more of [{ company: "Sri Traders" }, { gstin: "29ABCDE1234F1Z5" }]) {
    const w = world([person("a"), person("b", more)], [owned("a", "Z1")], ["Z1"]);
    assert.equal(await w.sync("b"), "NEW");
    assert.deepEqual(w.calls, ["GET contacts", "POST contacts"]);
    assert.equal(w.links.find((l) => l.user_id === "b")!.shared, false);
  }
  // A sharing account that later enters a company stops sharing.
  const w = world([person("a"), person("b", { company: "Sri Traders" })], [owned("a", "Z1"), { ...owned("b", "Z1"), shared: true }], ["Z1"]);
  assert.equal(await w.sync("b"), "NEW");
  assert.ok(!w.calls.includes("PUT contacts/Z1"));
});

test("as before for everyone else; a contact whose owner is gone passes to the account that shared it", async () => {
  const free = world([person("a")], [], ["Z1"]);
  assert.equal(await free.sync("a"), "Z1");
  assert.deepEqual(free.calls, ["GET contacts", "PUT contacts/Z1", "person"]);
  const none = world([person("a")], [], []);
  assert.equal(await none.sync("a"), "NEW");
  await assert.rejects(world([person("a")], [], ["Z1", "Z2"]).sync("a"), /More than one Zoho customer contact/);
  const gone = world([person("b")], [{ ...owned("b", "Z1"), shared: true }], ["Z1"]);
  assert.equal(await gone.sync("b"), "Z1");
  assert.equal(gone.links[0]!.shared, false);
  assert.deepEqual(gone.calls, ["PUT contacts/Z1", "person"]);
});

test("same buyer: blanks, case and spaces; Zoho's edits reach only the contact's owner", () => {
  assert.equal(core.sameBuyer({ company: null }, { company: " " }), true);
  assert.equal(core.sameBuyer({ company: "Sri  Traders " }, { company: "sri traders", gstin: "" }), true);
  assert.equal(core.sameBuyer({ company: "Sri" }, {}), false);
  assert.match(fn("pollZohoContactChanges"), /\.eq\("shared", false\)/);
});
