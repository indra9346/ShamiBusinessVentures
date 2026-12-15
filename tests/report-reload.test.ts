// Report pages read again on every change of dates, and only the newest read reaches the screen (client, 14 Dec 2026:
// "when i set range that records not reflecting in the page to that range" — on the Godown Report, setting From and
// then To quickly left the first range's sales on screen, because a read already going made the second one skip).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const file of ["src/routes/admin.godown-report.tsx", "src/routes/admin.partner-report.tsx", "src/components/partners/MyPartnerReport.tsx"]) {
  test(`${file}: a date change always reads again; an older read never overwrites a newer one`, () => {
    const source = readFileSync(file, "utf8");
    assert.doesNotMatch(source, /if \(running\.current\) return;/, "no read may be skipped just because another is going");
    assert.match(source, /if \(quiet && running\.current\) return;/, "only the timed / focus re-read waits for one going");
    assert.match(source, /const mine = \+\+latest\.current;/);
    assert.ok((source.match(/if \(mine !== latest\.current\) return;/g) ?? []).length >= 2, "the answer and the error are both dropped when out of date");
    assert.match(source, /finally \{\s*if \(mine === latest\.current\) \{/);
  });
}
