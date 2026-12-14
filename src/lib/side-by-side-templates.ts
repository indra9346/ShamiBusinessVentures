/*
 * Named templates for Sales & purchase side by side (client, 14 Dec 2026: "need option ... where the admin can select few
 * options in this and make those as a default and kept active, this saves time ... name it to Template ... admin can
 * select those and make the templates with his comfort custom names so he can easily use those templates instead of
 * every time selecting").
 *
 * A template keeps the fields ticked for each side and the layout; it can also keep the filters, the period (a quick
 * pick such as "Today" stays relative: it means today on the day it is used) and the day/week/month totals. One
 * template can be the default: the page opens with it. Kept in the database setting "side_by_side_templates", so every
 * admin sees the same ones on any device. Pure, so the node tests load it.
 */
import { PERIOD_PRESETS, isDay, type GroupBy, type PickMode, type PresetKey } from "./period-buckets.ts";
import { RESULT_KINDS, SIDE_FIELDS, chosenFields, type MatchKind, type PayState, type ResultKind } from "./side-by-side.ts";

export const SIDE_TEMPLATES_SETTING = "side_by_side_templates";
export const MAX_SIDE_TEMPLATES = 30;
export const MAX_TEMPLATE_NAME = 60;

export type SideLayout = "pairs" | "lists" | "link";
export type SideFilters = {
  location: string; vendor: string; customer: string; pay: PayState; match: MatchKind; treatment: string; item: string; min: string; max: string; search: string;
  returns: boolean;
  result: ResultKind;
};
export const NO_SIDE_FILTERS: SideFilters = {
  location: "", vendor: "", customer: "", pay: "", match: "", treatment: "", item: "", min: "", max: "", search: "", returns: true, result: "",
};
/** A quick pick (relative), a kind of period around the day it is used, or two fixed dates. */
export type TemplatePeriod = { preset: PresetKey } | { mode: Exclude<PickMode, "custom"> } | { from: string; to: string };
export type SideView = { fields: string[]; layout: SideLayout; filters: SideFilters; showBy: "" | GroupBy; period: TemplatePeriod | null };
export type SideTemplate = {
  id: string;
  name: string;
  fields: string[];
  layout: SideLayout;
  /** Also keeps the filters, period and totals; otherwise only the fields and layout. */
  keepsView: boolean;
  filters: SideFilters;
  showBy: "" | GroupBy;
  period: TemplatePeriod | null;
  by: string;
  updatedAt: string;
};
export type SideTemplateStore = { templates: SideTemplate[]; defaultId: string };
export const EMPTY_SIDE_STORE: SideTemplateStore = { templates: [], defaultId: "" };

const PAY = new Set<PayState>(["", "paid", "part", "unpaid"]);
const MATCH = new Set<MatchKind>(["", "pairs", "bought", "sold"]);
const RESULTS = new Set<string>(["", ...RESULT_KINDS.map((k) => k.key)]);
const GROUP = new Set<string>(["", "day", "week", "month"]);
const MODES = new Set<string>(["day", "week", "month", "quarter", "fy"]);
const PRESETS = new Set<string>(PERIOD_PRESETS.map((p) => p.key));
const text = (v: unknown, max = 100) => (typeof v === "string" ? v.slice(0, max) : "");
const cleanName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, MAX_TEMPLATE_NAME);

export function readFilters(value: unknown): SideFilters {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const pay = text(v["pay"]) as PayState, match = text(v["match"]) as MatchKind;
  return {
    location: text(v["location"]), vendor: text(v["vendor"]), customer: text(v["customer"]), pay: PAY.has(pay) ? pay : "", match: MATCH.has(match) ? match : "",
    treatment: text(v["treatment"]), item: text(v["item"]), min: text(v["min"], 20), max: text(v["max"], 20), search: text(v["search"]),
    returns: v["returns"] !== false, result: RESULTS.has(text(v["result"])) ? (text(v["result"]) as ResultKind) : "",
  };
}

export function readPeriod(value: unknown): TemplatePeriod | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v["preset"] === "string" && PRESETS.has(v["preset"])) return { preset: v["preset"] as PresetKey };
  if (typeof v["mode"] === "string" && MODES.has(v["mode"])) return { mode: v["mode"] as Exclude<PickMode, "custom"> };
  if (isDay(text(v["from"])) && isDay(text(v["to"])) && text(v["from"]) <= text(v["to"])) return { from: text(v["from"]), to: text(v["to"]) };
  return null;
}

/** The saved setting, cleaned: unknown fields dropped, names trimmed, at most 30, a default that exists. */
export function readSideTemplates(value: unknown): SideTemplateStore {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { templates: [], defaultId: "" };
  const raw = value as { templates?: unknown; defaultId?: unknown };
  const known = new Set(SIDE_FIELDS.map((f) => f.key));
  const templates: SideTemplate[] = [];
  const names = new Set<string>();
  for (const item of Array.isArray(raw.templates) ? raw.templates : []) {
    if (!item || typeof item !== "object") continue;
    const t = item as Record<string, unknown>;
    const name = cleanName(text(t["name"], 200));
    const fields = Array.isArray(t["fields"]) ? t["fields"].map(String).filter((k) => known.has(k)) : [];
    if (typeof t["id"] !== "string" || !t["id"] || !name || !fields.length || names.has(name.toLowerCase())) continue;
    names.add(name.toLowerCase());
    const keepsView = t["keepsView"] === true;
    templates.push({
      id: t["id"].slice(0, 60), name, fields: chosenFields(fields).map((f) => f.key), layout: t["layout"] === "lists" || t["layout"] === "link" ? t["layout"] : "pairs", keepsView,
      filters: keepsView ? readFilters(t["filters"]) : { ...NO_SIDE_FILTERS },
      showBy: keepsView && GROUP.has(text(t["showBy"])) ? (text(t["showBy"]) as "" | GroupBy) : "",
      period: keepsView ? readPeriod(t["period"]) : null, by: text(t["by"]), updatedAt: text(t["updatedAt"], 40),
    });
    if (templates.length >= MAX_SIDE_TEMPLATES) break;
  }
  const defaultId = typeof raw.defaultId === "string" && templates.some((t) => t.id === raw.defaultId) ? raw.defaultId : "";
  return { templates, defaultId };
}

/** Why a name can't be used ("" when it can). */
export function templateNameProblem(store: SideTemplateStore, name: string, id = ""): string {
  const clean = cleanName(name);
  if (!clean) return "Give the template a name";
  if (clean.toLowerCase() === "usual fields") return "That name is the built-in set; choose another";
  if (store.templates.some((t) => t.id !== id && t.name.toLowerCase() === clean.toLowerCase())) return `A template called "${clean}" is already saved`;
  if (!id && store.templates.length >= MAX_SIDE_TEMPLATES) return `At most ${MAX_SIDE_TEMPLATES} templates; delete one first`;
  return "";
}

/** Saves what is on screen as a new template, or over an existing one (same id). */
export function saveSideTemplate(store: SideTemplateStore, input: { id?: string; name: string; keepsView: boolean; makeDefault: boolean; view: SideView; by: string },
  now: string, newId: string): { store: SideTemplateStore; id: string } | { problem: string } {
  const problem = templateNameProblem(store, input.name, input.id ?? "");
  if (problem) return { problem };
  const fields = chosenFields(input.view.fields).map((f) => f.key);
  const id = input.id && store.templates.some((t) => t.id === input.id) ? input.id : newId;
  const template: SideTemplate = {
    id, name: cleanName(input.name), fields, layout: input.view.layout, keepsView: input.keepsView,
    filters: input.keepsView ? readFilters(input.view.filters) : { ...NO_SIDE_FILTERS },
    showBy: input.keepsView ? input.view.showBy : "", period: input.keepsView ? input.view.period : null, by: input.by.slice(0, 100), updatedAt: now,
  };
  const exists = store.templates.some((t) => t.id === id);
  const templates = exists ? store.templates.map((t) => (t.id === id ? template : t)) : [...store.templates, template];
  return { store: { templates, defaultId: input.makeDefault ? id : store.defaultId }, id };
}

export function renameSideTemplate(store: SideTemplateStore, id: string, name: string, now: string): SideTemplateStore | { problem: string } {
  const problem = templateNameProblem(store, name, id);
  if (problem) return { problem };
  return { ...store, templates: store.templates.map((t) => (t.id === id ? { ...t, name: cleanName(name), updatedAt: now } : t)) };
}

export function deleteSideTemplate(store: SideTemplateStore, id: string): SideTemplateStore {
  return { templates: store.templates.filter((t) => t.id !== id), defaultId: store.defaultId === id ? "" : store.defaultId };
}

/** "" opens the page with the usual fields again. */
export function setDefaultSideTemplate(store: SideTemplateStore, id: string): SideTemplateStore {
  return { ...store, defaultId: store.templates.some((t) => t.id === id) ? id : "" };
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((k) => b.includes(k));
const samePeriod = (a: TemplatePeriod | null, b: TemplatePeriod | null) => JSON.stringify(a) === JSON.stringify(b);
const sameFilters = (a: SideFilters, b: SideFilters) => (Object.keys(NO_SIDE_FILTERS) as (keyof SideFilters)[]).every((k) => a[k] === b[k]);

/** Is the screen exactly this template right now (so its button shows as chosen)? */
export function templateIsOn(t: SideTemplate, view: SideView): boolean {
  if (!sameSet(t.fields, chosenFields(view.fields).map((f) => f.key)) || t.layout !== view.layout) return false;
  return !t.keepsView || (sameFilters(t.filters, view.filters) && t.showBy === view.showBy && samePeriod(t.period, view.period));
}

/** What the screen's period is, as a template keeps it: a quick pick when it is one, else its kind, else the dates. */
export function periodOfScreen(mode: PickMode, preset: PresetKey | "", range: { from: string; to: string }): TemplatePeriod | null {
  if (preset) return { preset };
  if (mode !== "custom") return { mode };
  return isDay(range.from) && isDay(range.to) ? { from: range.from, to: range.to } : null;
}

/** A short line under a template's name: "11 fields · one line per lorry · Today · 2 filters". */
export function templateSummary(t: SideTemplate): string {
  const parts = [`${t.fields.length} field${t.fields.length === 1 ? "" : "s"}`, t.layout === "lists" ? "two lists" : t.layout === "link" ? "link PO and invoice" : "one line per lorry"];
  if (t.keepsView) {
    const p = t.period;
    if (p && "preset" in p) parts.push(PERIOD_PRESETS.find((x) => x.key === p.preset)?.label ?? p.preset);
    else if (p && "mode" in p) parts.push({ day: "Day", week: "Week", month: "Month", quarter: "Quarter", fy: "Financial year" }[p.mode]);
    else if (p) parts.push(`${p.from.split("-").reverse().join("/")} to ${p.to.split("-").reverse().join("/")}`);
    const n = (Object.keys(NO_SIDE_FILTERS) as (keyof SideFilters)[]).filter((k) => t.filters[k] !== NO_SIDE_FILTERS[k]).length;
    if (n) parts.push(`${n} filter${n === 1 ? "" : "s"}`);
    if (t.showBy) parts.push(`totals by ${t.showBy}`);
  }
  return parts.join(" · ");
}
