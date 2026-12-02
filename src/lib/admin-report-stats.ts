/*
 * The numbers on the admin Control Centre and Reports & Analytics (2 Dec 2026). Both pages count the same way:
 *
 * - An order belongs to the day it was placed (IST). Held checkouts ("Awaiting Payment", "Payment Expired") are not
 *   orders and never reach here (the store keeps them apart).
 * - Sales (order value) = totals of orders that are not cancelled, GST and delivery included.
 * - Money received belongs to the day the payment was recorded, from the payments table, so a customer who pays
 *   tomorrow for today's order is counted tomorrow. Refunded payments are listed apart.
 * - Product sales are what each line actually sold for (its own price and quantity), not today's catalogue price.
 *
 * Pure, so the node tests load it.
 */
import { inReportRange, type ReportRange } from "./report-range.ts";

export type StatLine = {
  product: { id: string; name: string; sku?: string; category?: string; price?: number };
  qty: number;
  unitPrice?: number;
  gstRate?: number;
  vendor?: string;
  vendorId?: string;
};

export type StatOrder = {
  id: string;
  createdAt?: string;
  date: string;
  status: string;
  payment: string;
  amount: number;
  tax: number;
  shipping?: number;
  discount?: number;
  paidAmount?: number;
  customerId?: string;
  email?: string;
  customer?: string;
  branchId?: string;
  dbOrderId?: string;
  items: StatLine[];
};

export type StatPayment = {
  orderId: string;
  amount: number;
  status: string;
  method: string;
  createdAt: string;
};

const round2 = (value: number) => Math.round(value * 100) / 100;
const OPEN = (status: string) => status !== "Delivered" && status !== "Cancelled";
const timeOf = (order: Pick<StatOrder, "createdAt" | "date">) => order.createdAt || order.date;

export const isLiveOrder = (order: Pick<StatOrder, "status">) => order.status !== "Cancelled";

/** Orders placed in the range (IST, both ends included). */
export function ordersPlacedIn<T extends Pick<StatOrder, "createdAt" | "date">>(orders: readonly T[], range: ReportRange): T[] {
  return orders.filter((order) => inReportRange(timeOf(order), range));
}

/** A line's value as sold: its own unit price × quantity, to the paisa (the product's price only if the line has none). */
export const lineValue = (line: Pick<StatLine, "qty" | "unitPrice"> & { product?: { price?: number } }) =>
  round2((line.unitPrice ?? line.product?.price ?? 0) * line.qty);

/**
 * Money recorded as paid in the range, only for the orders given (so a godown filter applies to payments too).
 * When payments could not be read, falls back to each order's paid amount on the day it was placed.
 */
export function paymentsIn(orders: readonly StatOrder[], payments: readonly StatPayment[] | null, range: ReportRange) {
  const byMethod = new Map<string, number>();
  let received = 0;
  let refunded = 0;
  if (payments) {
    const ids = new Set(orders.map((order) => order.dbOrderId).filter(Boolean));
    for (const payment of payments) {
      if (!ids.has(payment.orderId) || !inReportRange(payment.createdAt, range)) continue;
      if (payment.status === "Paid") {
        received += payment.amount;
        const method = payment.method || "Other";
        byMethod.set(method, round2((byMethod.get(method) ?? 0) + payment.amount));
      } else if (payment.status === "Refunded") {
        refunded += payment.amount;
      }
    }
  } else {
    for (const order of ordersPlacedIn(orders, range)) {
      const paid = order.paidAmount !== undefined ? Math.max(0, order.paidAmount) : order.payment === "Paid" || order.payment === "Refunded" ? order.amount : 0;
      if (paid > 0) {
        received += paid;
        byMethod.set("Recorded", round2((byMethod.get("Recorded") ?? 0) + paid));
      }
      if (order.payment === "Refunded") refunded += order.amount;
    }
  }
  return { received: round2(received), refunded: round2(refunded), byMethod: [...byMethod].map(([method, amount]) => ({ method, amount })).sort((a, b) => b.amount - a.amount) };
}

/** The period's cards: orders placed in the range and money recorded in the range. */
export function periodSummary(orders: readonly StatOrder[], payments: readonly StatPayment[] | null, range: ReportRange) {
  const placed = ordersPlacedIn(orders, range);
  const live = placed.filter(isLiveOrder);
  const salesValue = round2(live.reduce((sum, order) => sum + order.amount, 0));
  const gst = round2(live.reduce((sum, order) => sum + (order.tax || 0), 0));
  const delivery = round2(live.reduce((sum, order) => sum + (order.shipping || 0), 0));
  const customers = new Set(live.map((order) => order.customerId || order.email || order.customer).filter(Boolean));
  const money = paymentsIn(orders, payments, range);
  // Still to collect on the period's orders that are not cancelled.
  const dueOnPeriodOrders = round2(live.reduce((sum, order) => {
    const paid = order.paidAmount !== undefined ? order.paidAmount : order.payment === "Paid" ? order.amount : 0;
    return sum + Math.max(0, order.amount - paid);
  }, 0));
  return {
    ordersPlaced: placed.length,
    ordersLive: live.length,
    cancelled: placed.length - live.length,
    open: placed.filter((order) => OPEN(order.status)).length,
    delivered: placed.filter((order) => order.status === "Delivered").length,
    salesValue,
    gst,
    salesBeforeGst: round2(salesValue - gst),
    delivery,
    averageOrder: live.length ? round2(salesValue / live.length) : 0,
    customers: customers.size,
    received: money.received,
    refunded: money.refunded,
    receivedByMethod: money.byMethod,
    dueOnPeriodOrders,
  };
}

/** What each product actually sold in the range (orders not cancelled), biggest value first. */
export function productSales(orders: readonly StatOrder[], range: ReportRange) {
  const rows = new Map<string, { productId: string; name: string; sku: string; category: string; qty: number; value: number; orders: Set<string> }>();
  for (const order of ordersPlacedIn(orders, range)) {
    if (!isLiveOrder(order)) continue;
    for (const line of order.items) {
      const key = line.product.id || line.product.name;
      const row = rows.get(key) ?? { productId: line.product.id, name: line.product.name, sku: line.product.sku ?? "", category: line.product.category || "Other", qty: 0, value: 0, orders: new Set<string>() };
      row.qty += line.qty;
      row.value = round2(row.value + lineValue(line));
      row.orders.add(order.id);
      rows.set(key, row);
    }
  }
  return [...rows.values()]
    .map(({ orders: set, ...row }) => ({ ...row, orders: set.size, averagePrice: row.qty ? round2(row.value / row.qty) : 0 }))
    .sort((a, b) => b.value - a.value || b.qty - a.qty || a.name.localeCompare(b.name));
}

/** Category share of the range's sales lines (orders not cancelled): rupees and a percentage that adds up to 100. */
export function categoryShare(orders: readonly StatOrder[], range: ReportRange) {
  const totals = new Map<string, number>();
  for (const row of productSales(orders, range)) totals.set(row.category, round2((totals.get(row.category) ?? 0) + row.value));
  const grand = [...totals.values()].reduce((sum, value) => sum + value, 0);
  if (grand <= 0) return [];
  const rows = [...totals].map(([name, value]) => ({ name, value, exact: (value * 100) / grand })).sort((a, b) => b.value - a.value);
  // Largest remainder, so the shown whole percentages add up to exactly 100.
  const floors = rows.map((row) => Math.floor(row.exact));
  let left = 100 - floors.reduce((sum, value) => sum + value, 0);
  const order = rows.map((row, index) => ({ index, rest: row.exact - Math.floor(row.exact) })).sort((a, b) => b.rest - a.rest);
  for (const { index } of order) { if (left <= 0) break; floors[index] = (floors[index] ?? 0) + 1; left -= 1; }
  return rows.map((row, index) => ({ name: row.name, value: row.value, percent: floors[index] ?? 0 }));
}
