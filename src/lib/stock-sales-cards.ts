// Live stock & sales cards (client, 15 Dec 2026: "live data-cards for tracking all the stock products … from all the
// products level to individual products … sales displayed lively 24/7 … purchased data of those products in those
// data-cards … turning those data-cards to back"; and on Orders: "for only those filters ranges based data").
//
// Each card is one product (or all of them): the front shows its sales in the period (and today's, live), its free stock
// against the alert level and the bags booked on open orders; the back shows what was bought in the same period:
//   * Zoho purchase orders (the office's purchase register, src/lib/registers-data.ts). Their lines carry the item's
//     name, not the website product, so a line belongs to a product when the names match (case, spaces and signs
//     ignored); the all-products card counts every line, matched or not.
//   * Website stock numbers (batches) received in the period, by product.
// Sales follow the dashboard's Sales card: every order not cancelled, each line at its own price. No app imports, so the
// tests load it directly.

export type PulseOrder = { id: string; status: string; createdAt: string; items: { productId: string; name: string; qty: number; value: number }[] };
export type PulseProduct = { id: string; name: string; category: string; unit: string; image: string; stock: number; level: number; price: number; active: boolean };
export type PulseBatch = { productId: string; quantity: number; unitCost: number; purchaseDate: string };
export type PulsePoLine = { name: string; qty: number; unit: string; taxable: number; tax: number };
export type PulsePo = { id: string; number: string; date: string; vendor: string; lines: PulsePoLine[] };

export type Scope =
  | { kind: "all" }
  | { kind: "listed" }
  | { kind: "category"; category: string }
  | { kind: "products"; ids: string[] };

export type Totals = { units: number; value: number; orders: number };
export type Bucket = { key: string; label: string; value: number; units: number };
export type Purchases = {
  pos: number;
  byUnit: { unit: string; qty: number }[];
  taxable: number;
  withTax: number;
  last: { date: string; vendor: string; number: string } | null;
  lines: { name: string; unit: string; qty: number; taxable: number }[];
  batches: { count: number; qty: number; cost: number };
};
export type Pulse = {
  id: string;
  name: string;
  category: string;
  unit: string;
  image: string;
  sales: Totals;
  today: Totals;
  series: Bucket[];
  stock: { free: number; level: number; booked: number; low: boolean; out: boolean; value: number };
  purchases: Purchases;
};
export type PulseBoard = { all: Pulse & { products: number; lowCount: number; outCount: number; productsSold: number }; items: Pulse[] };

const round2 = (n: number) => Math.round(n * 100) / 100;
/** The Indian calendar day of an instant. */
export const istDay = (iso: string) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t + 5.5 * 3600_000).toISOString().slice(0, 10) : "";
};
export const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const addDays = (day: string, n: number) => new Date(dayMs(day) + n * 86_400_000).toISOString().slice(0, 10);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (day: string) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;

/** The chart's steps for a period: days up to a month, weeks up to six months, then months. */
export function bucketsFor(fromDay: string, toDay: string): { key: (day: string) => string; buckets: Bucket[] } {
  if (!fromDay || !toDay || fromDay > toDay) return { key: () => "", buckets: [] };
  const days = Math.round((dayMs(toDay) - dayMs(fromDay)) / 86_400_000) + 1;
  const buckets: Bucket[] = [];
  if (days <= 31) {
    for (let d = fromDay; d <= toDay; d = addDays(d, 1)) buckets.push({ key: d, label: dayLabel(d), value: 0, units: 0 });
    return { key: (day) => day, buckets };
  }
  if (days <= 186) {
    for (let d = fromDay; d <= toDay; d = addDays(d, 7)) buckets.push({ key: d, label: `from ${dayLabel(d)}`, value: 0, units: 0 });
    return { key: (day) => addDays(fromDay, Math.floor((dayMs(day) - dayMs(fromDay)) / (7 * 86_400_000)) * 7), buckets };
  }
  for (let m = fromDay.slice(0, 7); m <= toDay.slice(0, 7);) {
    buckets.push({ key: m, label: `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`, value: 0, units: 0 });
    const [y, mo] = [Number(m.slice(0, 4)), Number(m.slice(5, 7))];
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
  }
  return { key: (day) => day.slice(0, 7), buckets };
}

const isSale = (o: Pick<PulseOrder, "status">) => o.status !== "Cancelled";
const isOpen = (o: Pick<PulseOrder, "status">) => o.status !== "Cancelled" && o.status !== "Delivered" && o.status !== "Payment Expired";

/** The products a scope covers (all: every product on sale or sold in the orders given). */
export function scopeIds(scope: Scope, products: readonly PulseProduct[], orders: readonly PulseOrder[]): string[] {
  const sold = new Set(orders.filter(isSale).flatMap((o) => o.items.map((i) => i.productId)));
  if (scope.kind === "listed") return [...sold];
  if (scope.kind === "category") return products.filter((p) => p.category === scope.category && (p.active || sold.has(p.id))).map((p) => p.id);
  if (scope.kind === "products") return scope.ids.filter((id) => products.some((p) => p.id === id) || sold.has(id));
  return [...new Set([...products.filter((p) => p.active).map((p) => p.id), ...sold])];
}

const emptyPurchases = (): Purchases => ({ pos: 0, byUnit: [], taxable: 0, withTax: 0, last: null, lines: [], batches: { count: 0, qty: 0, cost: 0 } });

function addPurchase(into: Purchases, po: PulsePo, line: PulsePoLine, seen: Set<string>) {
  if (!seen.has(po.id)) { seen.add(po.id); into.pos += 1; }
  const unit = line.unit.trim() || "units";
  const u = into.byUnit.find((x) => x.unit === unit);
  if (u) u.qty = round2(u.qty + line.qty); else into.byUnit.push({ unit, qty: round2(line.qty) });
  into.taxable = round2(into.taxable + line.taxable);
  into.withTax = round2(into.withTax + line.taxable + line.tax);
  const l = into.lines.find((x) => x.name === line.name && x.unit === unit);
  if (l) { l.qty = round2(l.qty + line.qty); l.taxable = round2(l.taxable + line.taxable); }
  else into.lines.push({ name: line.name, unit, qty: round2(line.qty), taxable: round2(line.taxable) });
  if (!into.last || po.date > into.last.date) into.last = { date: po.date, vendor: po.vendor, number: po.number };
}

/**
 * The cards for a scope. `orders` are the period's (or the filtered list's) orders; `todayOrders` give today's live
 * figures (defaults to `orders`); `openOrders` give the units booked on orders not yet handed over (stock is "now").
 */
export function buildBoard(input: {
  products: readonly PulseProduct[];
  orders: readonly PulseOrder[];
  todayOrders?: readonly PulseOrder[];
  openOrders?: readonly PulseOrder[];
  batches?: readonly PulseBatch[];
  pos?: readonly PulsePo[];
  scope: Scope;
  fromDay: string;
  toDay: string;
  todayDay: string;
}): PulseBoard {
  const { products, orders, scope, todayDay } = input;
  const ids = scopeIds(scope, products, orders);
  const productOf = new Map(products.map((p) => [p.id, p]));
  // An "all dates" period starts at the first order.
  const saleDays = orders.map((o) => istDay(o.createdAt)).filter(Boolean).sort();
  const fromDay = input.fromDay || saleDays[0] || todayDay;
  const toDay = input.toDay || todayDay;
  const shape = bucketsFor(fromDay, toDay);
  const nameOf = (id: string) => productOf.get(id)?.name ?? orders.flatMap((o) => o.items).find((i) => i.productId === id)?.name ?? id;

  const pulses = new Map<string, Pulse>();
  for (const id of ids) {
    const p = productOf.get(id);
    const level = p ? p.level : 0;
    const free = p ? round2(p.stock) : 0;
    pulses.set(id, {
      id, name: nameOf(id), category: p?.category ?? "", unit: p?.unit ?? "", image: p?.image ?? "",
      sales: { units: 0, value: 0, orders: 0 }, today: { units: 0, value: 0, orders: 0 },
      series: shape.buckets.map((b) => ({ ...b })),
      stock: { free, level, booked: 0, low: level > 0 && free <= level, out: free <= 0, value: round2(Math.max(0, free) * (p?.price ?? 0)) },
      purchases: emptyPurchases(),
    });
  }

  const all: PulseBoard["all"] = {
    id: "all", name: scope.kind === "category" ? scope.category : scope.kind === "listed" ? "Products in these orders" : scope.kind === "products" ? "Chosen products" : "All products",
    category: "", unit: "", image: "",
    sales: { units: 0, value: 0, orders: 0 }, today: { units: 0, value: 0, orders: 0 },
    series: shape.buckets.map((b) => ({ ...b })),
    stock: { free: 0, level: 0, booked: 0, low: false, out: false, value: 0 },
    purchases: emptyPurchases(), products: ids.length, lowCount: 0, outCount: 0, productsSold: 0,
  };

  const tally = (list: readonly PulseOrder[], pick: (p: Pulse) => Totals, withSeries: boolean) => {
    const counted = new Map<string, Set<string>>();
    const allOrders = new Set<string>();
    for (const order of list) {
      if (!isSale(order)) continue;
      const day = istDay(order.createdAt);
      let touched = false;
      for (const item of order.items) {
        const pulse = pulses.get(item.productId);
        if (!pulse) continue;
        touched = true;
        const t = pick(pulse);
        t.units = round2(t.units + item.qty);
        t.value = round2(t.value + item.value);
        const set = counted.get(item.productId) ?? new Set<string>();
        set.add(order.id);
        counted.set(item.productId, set);
        const a = pick(all);
        a.units = round2(a.units + item.qty);
        a.value = round2(a.value + item.value);
        if (withSeries && day) {
          const key = shape.key(day);
          for (const target of [pulse.series, all.series]) {
            const b = target.find((x) => x.key === key);
            if (b) { b.value = round2(b.value + item.value); b.units = round2(b.units + item.qty); }
          }
        }
      }
      if (touched) allOrders.add(order.id);
    }
    for (const [id, set] of counted) { const p = pulses.get(id); if (p) pick(p).orders = set.size; }
    pick(all).orders = allOrders.size;
  };
  tally(orders, (p) => p.sales, true);
  tally((input.todayOrders ?? orders).filter((o) => istDay(o.createdAt) === todayDay), (p) => p.today, false);

  for (const order of input.openOrders ?? []) {
    if (!isOpen(order)) continue;
    for (const item of order.items) {
      const pulse = pulses.get(item.productId);
      if (pulse) pulse.stock.booked = round2(pulse.stock.booked + item.qty);
    }
  }

  // Purchases in the same period: purchase order lines by name, website stock numbers by product.
  const byName = new Map<string, string[]>();
  for (const id of ids) {
    const key = normName(pulses.get(id)!.name);
    byName.set(key, [...(byName.get(key) ?? []), id]);
  }
  // An open-ended period ("All dates") takes every purchase, even before the first order.
  const buyFrom = input.fromDay || "0000-01-01";
  const buyTo = input.toDay || "9999-12-31";
  const seenAll = new Set<string>();
  const seenOf = new Map<string, Set<string>>();
  for (const po of input.pos ?? []) {
    if (po.date < buyFrom || po.date > buyTo) continue;
    for (const line of po.lines) {
      const owners = byName.get(normName(line.name)) ?? [];
      for (const id of owners) {
        const seen = seenOf.get(id) ?? new Set<string>();
        seenOf.set(id, seen);
        addPurchase(pulses.get(id)!.purchases, po, line, seen);
      }
      if (scope.kind === "all" || owners.length) addPurchase(all.purchases, po, line, seenAll);
    }
  }
  for (const batch of input.batches ?? []) {
    const pulse = pulses.get(batch.productId);
    const day = batch.purchaseDate.slice(0, 10);
    if (!pulse || !day || day < buyFrom || day > buyTo) continue;
    for (const b of [pulse.purchases.batches, all.purchases.batches]) {
      b.count += 1;
      b.qty = round2(b.qty + batch.quantity);
      b.cost = round2(b.cost + batch.quantity * batch.unitCost);
    }
  }

  const items = [...pulses.values()];
  for (const p of items) {
    all.stock.free = round2(all.stock.free + Math.max(0, p.stock.free));
    all.stock.value = round2(all.stock.value + p.stock.value);
    all.stock.booked = round2(all.stock.booked + p.stock.booked);
    if (p.stock.low && !p.stock.out) all.lowCount += 1;
    if (p.stock.out && productOf.get(p.id)?.active) all.outCount += 1;
    if (p.sales.units > 0) all.productsSold += 1;
    p.purchases.byUnit.sort((a, b) => b.qty - a.qty);
  }
  all.purchases.byUnit.sort((a, b) => b.qty - a.qty);
  all.purchases.lines.sort((a, b) => b.taxable - a.taxable || b.qty - a.qty);
  return { all, items };
}

export type SortKey = "sales" | "stock" | "bought" | "name";
export function sortPulses(items: readonly Pulse[], by: SortKey): Pulse[] {
  const ratio = (p: Pulse) => (p.stock.level > 0 ? p.stock.free / p.stock.level : p.stock.free > 0 ? 1e9 : -1);
  return [...items].sort((a, b) => {
    if (by === "stock") return Number(b.stock.out) - Number(a.stock.out) || ratio(a) - ratio(b) || a.name.localeCompare(b.name);
    if (by === "bought") return b.purchases.taxable - a.purchases.taxable || b.purchases.batches.qty - a.purchases.batches.qty || a.name.localeCompare(b.name);
    if (by === "name") return a.name.localeCompare(b.name);
    return b.sales.value - a.sales.value || b.today.value - a.today.value || a.name.localeCompare(b.name);
  });
}

/** How full the stock is against its level, 0–100, for the gauge (the level sits at a third of the bar). */
export function gaugePercent(free: number, level: number) {
  if (free <= 0) return 0;
  if (level <= 0) return 100;
  return Math.max(2, Math.min(100, Math.round((free / (level * 3)) * 100)));
}
