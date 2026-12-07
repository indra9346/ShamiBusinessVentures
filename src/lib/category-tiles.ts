// Category page sub-category / brand tiles (client, 3 Dec 2026: "No rice products available" under a row of tiles that
// all read "0 items" looked broken). No app imports, so the tests load it directly.

/**
 * The tiles to show: only those with something on sale, plus the one the shopper chose (so it can be cleared).
 * Null when the whole category has nothing on sale: then the page shows no tile row at all, only its message.
 */
export function visibleFilterTiles<T extends { count: number; active: boolean }>(tiles: T[], categoryCount: number): T[] | null {
  if (categoryCount <= 0) return null;
  return tiles.filter((tile) => tile.count > 0 || tile.active);
}

/** "1 item", "12 items". */
export function itemCountLabel(count: number): string {
  return `${count} ${count === 1 ? "item" : "items"}`;
}
