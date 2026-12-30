// The administrator can edit their own name on My profile (client, 30 Dec 2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { adminNameProblem, tidyName } from "../src/lib/admin-name-rules.ts";
import { kn } from "../src/lib/i18n-kn.ts";

test("a name is tidied, and an empty, letterless or too long one is refused", () => {
  assert.equal(tidyName("  Indra   Kumar "), "Indra Kumar");
  assert.equal(adminNameProblem("Indra Kumar"), "");
  assert.equal(adminNameProblem("ಇಂದ್ರ ಕುಮಾರ್"), "");
  for (const bad of ["", "   ", "A", "12345", "x".repeat(81)]) assert.notEqual(adminNameProblem(bad), "", bad);
});

test("the words are there in Kannada", () => {
  for (const words of ["Edit", "Edit name", "Save name", "Cancel", "Name saved", ...["", "12345", "x".repeat(81)].map(adminNameProblem),
    "The name could not be saved. Check your internet and try again."]) assert.ok((kn as Record<string, string>)[words], words);
});

test("the save checks that the row really changed", () => {
  assert.match(readFileSync("src/lib/admin-name.ts", "utf8"), /update\(\{ full_name: tidyName\(typed\) \}\)\.eq\("id", userId\)\.select/);
});
