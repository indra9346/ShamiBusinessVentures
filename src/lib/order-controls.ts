import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import {
  DEFAULT_BURST_LIMIT, ORDER_ALLOWED, ORDER_BURST_KEY, ORDER_PAUSE_KEY, NO_PAUSE, blockActive, burstLimitText, burstRetryAt, busyText,
  cleanOrderBurstLimit, cleanOrderPause, cleanOrderPermission, indiaDate, pausedText,
  type OrderBlock, type OrderBurstLimit, type OrderControlAction, type OrderControlLogRow, type OrderPause, type OrderPermission,
} from "@/lib/order-control-rules";

export * from "@/lib/order-control-rules";

/*
 * Who may order (5 Dec 2026). Admins restrict or allow customers (one or many at once) and pause the whole store
 * through the database's functions, which also write the log; the database refuses the order itself. Shoppers ask
 * public.order_permission what they may do, so the cart and checkout can say so before they try. The cap on quick
 * repeat orders works the same way (the database counts the customer's checkouts). The static demo keeps everything in
 * this browser.
 */
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
export function onOrderControlsChanged(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** placed: each shopper's order times, for the cap on quick repeat orders. */
type Demo = { pause: OrderPause; blocks: OrderBlock[]; log: OrderControlLogRow[]; names: Record<string, string>; burst: OrderBurstLimit; placed: Record<string, number[]> };
const DEMO_KEY = "gb-demo-order-controls";
function readDemo(): Demo {
  try {
    const value = JSON.parse(window.localStorage.getItem(DEMO_KEY) ?? "null") as Partial<Demo> | null;
    if (value && Array.isArray(value.blocks)) {
      return { pause: value.pause ?? NO_PAUSE, blocks: value.blocks, log: value.log ?? [], names: value.names ?? {}, burst: cleanOrderBurstLimit(value.burst), placed: value.placed ?? {} };
    }
  } catch { /* fall through */ }
  return { pause: NO_PAUSE, blocks: [], log: [], names: {}, burst: DEFAULT_BURST_LIMIT, placed: {} };
}
const writeDemo = (value: Demo) => { window.localStorage.setItem(DEMO_KEY, JSON.stringify(value)); changed(); };
const demoLog = (value: Demo, row: Omit<OrderControlLogRow, "id" | "createdAt">) => {
  value.log.unshift({ ...row, id: Math.max(0, ...value.log.map((r) => r.id)) + 1, createdAt: new Date().toISOString() });
};
const fail = (error: { message: string } | null, fallback: string) => { if (error) throw new Error(error.message || fallback); };

/** The demo's own "who is signed in" for the shopper check (the demo store passes it in). */
let demoShopperId: string | null = null;
export function setDemoShopper(id: string | null) { demoShopperId = id; }

/** The demo's stand-in for public.order_permission (placing: asked by the order being saved). */
function demoPermission(value: Demo, placing: boolean): OrderPermission {
  if (value.pause.paused) return { allowed: false, paused: true, busy: false, message: pausedText(value.pause.message), until: null };
  const block = value.blocks.find((b) => b.userId === demoShopperId && blockActive(b, Date.now()));
  if (block) {
    return {
      allowed: false, paused: false, busy: false, until: block.until,
      message: `Ordering is on hold for your account${block.until ? ` until ${indiaDate(block.until)}` : ""}. You can still look around. Please call Grain Bazar to place an order.`,
    };
  }
  // Partner points are on in the live store, so the demo counts checkouts the same way.
  const retry = burstRetryAt(value.placed[demoShopperId ?? "guest"] ?? [], value.burst, true, Date.now(), placing);
  return retry === null ? ORDER_ALLOWED : { allowed: false, paused: false, busy: true, until: null, message: busyText(retry, "") };
}

/** Demo only: the order rules at the moment an order is saved. Returns the refusal, or null after counting the order. */
export function takeDemoOrder(): string | null {
  if (!STATIC_DATA_MODE) return null;
  const value = readDemo();
  const permission = demoPermission(value, true);
  if (!permission.allowed) return permission.message;
  const key = demoShopperId ?? "guest";
  const dayAgo = Date.now() - 86_400_000;
  value.placed[key] = [...(value.placed[key] ?? []).filter((t) => t > dayAgo), Date.now()];
  writeDemo(value);
  return null;
}

/** What the shopper may do now. Never throws: when the check fails, the database still refuses on placing. */
export async function getOrderPermission(): Promise<OrderPermission> {
  if (STATIC_DATA_MODE) return demoPermission(readDemo(), false);
  try {
    const { data, error } = await supabase.rpc("order_permission");
    if (error) return ORDER_ALLOWED;
    return cleanOrderPermission(data);
  } catch {
    return ORDER_ALLOWED;
  }
}

/** The shopper's ordering permission for a page, checked again when the controls change. */
export function useOrderPermission(userId: string | null | undefined) {
  const [permission, setPermission] = useState<OrderPermission>(ORDER_ALLOWED);
  useEffect(() => {
    let live = true;
    if (STATIC_DATA_MODE) setDemoShopper(userId ?? null);
    const read = () => void getOrderPermission().then((next) => { if (live) setPermission(next); });
    read();
    const stop = onOrderControlsChanged(read);
    return () => { live = false; stop(); };
  }, [userId]);
  // Too many orders in a few minutes ends by itself: look again every 30 seconds while it lasts.
  useEffect(() => {
    if (!permission.busy) return;
    const timer = window.setInterval(() => void getOrderPermission().then(setPermission), 30_000);
    return () => window.clearInterval(timer);
  }, [permission.busy]);
  return permission;
}

export async function readOrderPause(): Promise<OrderPause> {
  if (STATIC_DATA_MODE) return readDemo().pause;
  const { data, error } = await supabase.from("settings").select("value").eq("key", ORDER_PAUSE_KEY).maybeSingle();
  fail(error, "Could not read the store's pause");
  return cleanOrderPause(data?.value);
}

/** The cap on quick repeat orders (admins only). */
export async function readOrderBurstLimit(): Promise<OrderBurstLimit> {
  if (STATIC_DATA_MODE) return readDemo().burst;
  const { data, error } = await supabase.from("settings").select("value").eq("key", ORDER_BURST_KEY).maybeSingle();
  fail(error, "Could not read the order limit");
  return cleanOrderBurstLimit(data?.value);
}

/** Changes the cap (0 orders: off). The database checks the numbers and writes the log. */
export async function setOrderBurstLimit(orders: number, minutes: number, byName: string): Promise<OrderBurstLimit> {
  if (STATIC_DATA_MODE) {
    const value = readDemo();
    value.burst = { orders, minutes, byName, updatedAt: new Date().toISOString() };
    demoLog(value, { userId: null, customerName: "", action: "limit", reason: burstLimitText(value.burst), until: null, byName });
    writeDemo(value);
    return value.burst;
  }
  const { data, error } = await supabase.rpc("admin_set_order_burst_limit", { _orders: orders, _minutes: minutes });
  fail(error, "Could not save the order limit");
  changed();
  return cleanOrderBurstLimit(data);
}

export async function listOrderBlocks(): Promise<OrderBlock[]> {
  if (STATIC_DATA_MODE) return readDemo().blocks;
  const { data, error } = await supabase.from("customer_order_blocks").select("*").order("created_at", { ascending: false }).limit(5000);
  fail(error, "Could not read the restricted customers");
  return (data ?? []).map((row) => ({ userId: row.user_id, reason: row.reason, until: row.until, blockedByName: row.blocked_by_name, createdAt: row.created_at }));
}

const ACTIONS: OrderControlAction[] = ["restricted", "allowed", "paused", "resumed", "limit", "daily_limit"];
export async function listOrderControlLog(limit = 200): Promise<OrderControlLogRow[]> {
  if (STATIC_DATA_MODE) return readDemo().log.slice(0, limit);
  const { data, error } = await supabase.from("order_control_log").select("*").order("created_at", { ascending: false }).limit(limit);
  fail(error, "Could not read the log");
  return (data ?? []).map((row) => ({
    id: Number(row.id), userId: row.user_id, customerName: row.customer_name,
    action: (ACTIONS.includes(row.action as OrderControlAction) ? row.action : "restricted") as OrderControlAction,
    reason: row.reason, until: row.until, byName: row.by_name, createdAt: row.created_at,
  }));
}

/** Restricts one customer or many. Returns how many were restricted (admins are never). */
export async function restrictOrdering(people: { id: string; name: string }[], reason: string, until: string | null, byName: string) {
  if (STATIC_DATA_MODE) {
    const value = readDemo();
    for (const person of people) {
      value.blocks = value.blocks.filter((b) => b.userId !== person.id);
      value.blocks.unshift({ userId: person.id, reason: reason.trim(), until, blockedByName: byName, createdAt: new Date().toISOString() });
      demoLog(value, { userId: person.id, customerName: person.name, action: "restricted", reason: reason.trim(), until, byName });
    }
    writeDemo(value);
    return people.length;
  }
  const { data, error } = await supabase.rpc("admin_restrict_ordering", { _user_ids: people.map((p) => p.id), _reason: reason, _until: until });
  fail(error, "Could not restrict ordering");
  changed();
  return Number(data ?? 0);
}

/** Allows one customer or many to order again. Returns how many had been restricted. */
export async function allowOrdering(people: { id: string; name: string }[], note: string, byName: string) {
  if (STATIC_DATA_MODE) {
    const value = readDemo();
    let done = 0;
    for (const person of people) {
      if (!value.blocks.some((b) => b.userId === person.id)) continue;
      value.blocks = value.blocks.filter((b) => b.userId !== person.id);
      demoLog(value, { userId: person.id, customerName: person.name, action: "allowed", reason: note.trim(), until: null, byName });
      done += 1;
    }
    writeDemo(value);
    return done;
  }
  const { data, error } = await supabase.rpc("admin_allow_ordering", { _user_ids: people.map((p) => p.id), _note: note });
  fail(error, "Could not allow ordering");
  changed();
  return Number(data ?? 0);
}

/** Pauses or resumes every new order in the store. */
export async function setOrderPause(paused: boolean, message: string, byName: string): Promise<OrderPause> {
  if (STATIC_DATA_MODE) {
    const value = readDemo();
    value.pause = { paused, message: paused ? message.trim() : "", since: paused ? new Date().toISOString() : null, byName };
    demoLog(value, { userId: null, customerName: "", action: paused ? "paused" : "resumed", reason: message.trim(), until: null, byName });
    writeDemo(value);
    return value.pause;
  }
  const { data, error } = await supabase.rpc("admin_set_order_pause", { _paused: paused, _message: message });
  fail(error, paused ? "Could not pause orders" : "Could not resume orders");
  changed();
  return cleanOrderPause(data);
}
