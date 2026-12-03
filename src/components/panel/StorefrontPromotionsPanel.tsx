import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, BadgePercent, BellRing, Loader2, Plus, Search, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { inrShop, type Product } from "@/lib/data";
import { useApp } from "@/lib/store";
import { resizedImage } from "@/lib/image-url";
import {
  buyableUnits, cleanPickTitle, PROMO_MAX_PRODUCTS, saveStorefrontPromotions, stealDealOf, stealDealProblem,
  useStorefrontPromotions, type StorefrontPromotions,
} from "@/lib/storefront-promotions";
import { listStockAlerts, onStockAlertsChanged } from "@/lib/stock-alerts";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/*
 * Admin › Home & Deals (3 Dec 2026, client's list): switch Today's Pick and Steal Deals on or off and choose the
 * products each one pushes, in order. The dashboard shows the two switches (compact) with a link here.
 */

type Row = "todaysPick" | "stealDeals";

function ProductThumb({ product }: { product: Product | undefined }) {
  if (!product?.image) return <span className="h-10 w-10 shrink-0 rounded-md bg-stone-100" aria-hidden />;
  return <img src={resizedImage(product.image, 96)} alt={product.name} width={40} height={40} loading="lazy" decoding="async" className="h-10 w-10 shrink-0 rounded-md border border-border bg-white object-contain" />;
}

function ProductPicker({ chosen, onAdd, products }: { chosen: string[]; onAdd: (id: string) => void; products: Product[] }) {
  const [query, setQuery] = useState("");
  const results = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return products
      .filter((product) => !chosen.includes(product.id))
      .filter((product) => {
        const text = `${product.name} ${product.sku} ${product.category} ${product.brand} ${product.productCode ?? ""}`.toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .slice(0, 8);
  }, [query, products, chosen]);
  const full = chosen.length >= PROMO_MAX_PRODUCTS;
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate" aria-hidden />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={full ? `At most ${PROMO_MAX_PRODUCTS} products` : "Add a product: type its name, SKU or code"}
          disabled={full}
          className="h-10 pl-9"
          aria-label="Find a product to add"
        />
      </div>
      {results.length > 0 && (
        <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border bg-white">
          {results.map((product) => (
            <li key={product.id}>
              <button
                type="button"
                onClick={() => { onAdd(product.id); setQuery(""); }}
                className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-ivory"
              >
                <ProductThumb product={product} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-navy">{product.name}</span>
                  <span className="block truncate text-xs text-slate">{product.category} · {inrShop(product.price)} · MRP {inrShop(product.mrp)}</span>
                </span>
                <Plus className="h-4 w-4 shrink-0 text-gold" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ChosenList({ row, ids, products, onChange }: { row: Row; ids: string[]; products: Product[]; onChange: (ids: string[]) => void }) {
  const byId = new Map(products.map((product) => [product.id, product]));
  if (!ids.length) return <p className="rounded-md border border-dashed border-border p-4 text-center text-sm text-slate">No products chosen yet.</p>;
  const move = (index: number, by: -1 | 1) => {
    const next = [...ids];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    onChange(next);
  };
  return (
    <ol className="divide-y divide-border rounded-md border border-border bg-white">
      {ids.map((id, index) => {
        const product = byId.get(id);
        const deal = product ? stealDealOf(product) : null;
        const problem = row === "stealDeals" ? stealDealProblem(product) : !product ? "No longer in the catalogue" : buyableUnits(product) <= 0 ? "Out of stock: shown with Notify me" : null;
        return (
          <li key={id} className="flex items-center gap-3 px-3 py-2">
            <span className="w-5 shrink-0 text-center text-xs font-bold text-slate">{index + 1}</span>
            <ProductThumb product={product} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-navy">{product?.name ?? id}</p>
              <p className="truncate text-xs text-slate">
                {product ? (
                  row === "stealDeals" && deal
                    ? <>MRP <span className="line-through">{inrShop(deal.mrp)}</span> → {inrShop(deal.price)} · saves {inrShop(deal.save)} ({deal.off}% off)</>
                    : <>{product.category} · {inrShop(product.price)}</>
                ) : null}
              </p>
              {problem && <p className={cn("text-xs font-semibold", row === "stealDeals" ? "text-danger" : "text-amber-700")}>{problem}</p>}
            </div>
            <div className="flex shrink-0 items-center">
              <button type="button" onClick={() => move(index, -1)} disabled={index === 0} aria-label="Move up" className="grid h-8 w-8 place-items-center rounded text-slate hover:bg-ivory disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
              <button type="button" onClick={() => move(index, 1)} disabled={index === ids.length - 1} aria-label="Move down" className="grid h-8 w-8 place-items-center rounded text-slate hover:bg-ivory disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
              <button type="button" onClick={() => onChange(ids.filter((other) => other !== id))} aria-label={`Remove ${product?.name ?? id}`} className="grid h-8 w-8 place-items-center rounded text-danger hover:bg-red-50"><X className="h-4 w-4" /></button>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** The full editor on Admin › Home & Deals. */
export function StorefrontPromotionsEditor() {
  const { products } = useApp();
  const saved = useStorefrontPromotions();
  const [draft, setDraft] = useState<StorefrontPromotions>(saved);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setDraft(saved); }, [saved]);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const catalogue = products.filter((product) => product.status === "approved" && product.active !== false);

  const save = async () => {
    setSaving(true);
    try {
      await saveStorefrontPromotions({ ...draft, todaysPick: { ...draft.todaysPick, title: cleanPickTitle(draft.todaysPick.title) } });
      toast.success("Home & Deals saved", { description: "The storefront shows the change at once." });
    } catch (error) {
      toast.error("Could not save", { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setSaving(false);
    }
  };

  const section = (row: Row) => {
    const value = draft[row];
    const isPick = row === "todaysPick";
    const setRow = (patch: Partial<StorefrontPromotions[Row]>) => setDraft((current) => ({ ...current, [row]: { ...current[row], ...patch } }));
    return (
      <section className="min-w-0 rounded-lg border border-border bg-card p-4 shadow-card sm:p-5" aria-labelledby={`promo-${row}`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id={`promo-${row}`} className="flex items-center gap-2 text-base font-bold text-navy">
              {isPick ? <Sparkles className="h-5 w-5 text-gold" /> : <BadgePercent className="h-5 w-5 text-gold" />}
              {isPick ? "Today's Pick (home page)" : "Steal Deals (cart and home page)"}
            </h2>
            <p className="mt-1 text-xs text-slate">
              {isPick
                ? "A row of chosen products near the top of the home page. Tapping one opens the product; its category label opens the category."
                : "Products shown with the MRP struck through beside today's price, with one-tap Add. Only products whose MRP is above the price and that are in stock appear; products already in the cart are left out there."}
            </p>
          </div>
          <label className="flex shrink-0 items-center gap-2 text-sm font-semibold text-navy">
            <Switch checked={value.enabled} onCheckedChange={(enabled) => setRow({ enabled })} aria-label={isPick ? "Show Today's Pick" : "Show Steal Deals"} />
            {value.enabled ? "On" : "Off"}
          </label>
        </div>
        {isPick && (
          <label className="mt-4 block text-xs font-semibold text-navy">
            Heading
            <Input value={draft.todaysPick.title} maxLength={40} onChange={(e) => setDraft((current) => ({ ...current, todaysPick: { ...current.todaysPick, title: e.target.value } }))} className="mt-1 h-10 max-w-xs" />
          </label>
        )}
        <div className="mt-4 space-y-3">
          <ChosenList row={row} ids={value.productIds} products={catalogue} onChange={(productIds) => setRow({ productIds })} />
          <ProductPicker chosen={value.productIds} products={catalogue} onAdd={(id) => setRow({ productIds: [...value.productIds, id].slice(0, PROMO_MAX_PRODUCTS) })} />
          <p className="text-[11px] text-slate">{value.productIds.length} of {PROMO_MAX_PRODUCTS} chosen. A product not sold at a shopper's godown is simply not shown to them.</p>
        </div>
      </section>
    );
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-5 xl:grid-cols-2">
        {section("todaysPick")}
        {section("stealDeals")}
      </div>
      <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-end gap-3 rounded-lg border border-border bg-card/95 p-3 shadow-card backdrop-blur">
        {changed && <span className="text-xs font-semibold text-amber-700">Not saved yet</span>}
        <button type="button" onClick={() => setDraft(saved)} disabled={!changed || saving} className="h-10 rounded-md border border-border px-4 text-sm font-semibold text-navy disabled:opacity-40">Undo changes</button>
        <button type="button" onClick={() => void save()} disabled={!changed || saving} className="inline-flex h-10 items-center gap-2 rounded-md bg-navy px-5 text-sm font-bold text-white hover:bg-midnight disabled:opacity-40">
          {saving && <Loader2 className="h-4 w-4 animate-spin" />} Save
        </button>
      </div>
    </div>
  );
}

/** Open notify-me requests, for the dashboard card (null while unknown or before the database change). */
export function useOpenStockAlertCount(): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    const read = () => void listStockAlerts()
      .then((list) => { if (live) setCount(list.filter((request) => request.status === "open").length); })
      .catch(() => { if (live) setCount(null); });
    read();
    const stop = onStockAlertsChanged(read);
    return () => { live = false; stop(); };
  }, []);
  return count;
}

/** Dashboard card: the two switches (saved at once), how many products each has, and the notify-me requests waiting. */
export function StorefrontPromotionsCard() {
  const saved = useStorefrontPromotions();
  const waiting = useOpenStockAlertCount();
  const [busy, setBusy] = useState<Row | null>(null);
  const flip = async (row: Row, enabled: boolean) => {
    setBusy(row);
    try {
      await saveStorefrontPromotions({ ...saved, [row]: { ...saved[row], enabled } });
      toast.success(`${row === "todaysPick" ? "Today's Pick" : "Steal Deals"} ${enabled ? "on" : "off"}`);
    } catch (error) {
      toast.error("Could not save", { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(null);
    }
  };
  const line = (row: Row, label: string, Icon: typeof Sparkles) => (
    <div className="flex items-center justify-between gap-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <Icon className="h-4 w-4 shrink-0 text-gold" aria-hidden />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-navy">{label}</p>
          <p className="text-xs text-slate">{saved[row].productIds.length} product{saved[row].productIds.length === 1 ? "" : "s"} chosen</p>
        </div>
      </div>
      <Switch checked={saved[row].enabled} disabled={busy !== null} onCheckedChange={(on) => void flip(row, on)} aria-label={`Show ${label}`} />
    </div>
  );
  return (
    <div className="divide-y divide-border">
      {line("todaysPick", "Today's Pick on the home page", Sparkles)}
      {line("stealDeals", "Steal Deals in the cart and home page", BadgePercent)}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
        <Link to="/admin/notify-me" className="inline-flex items-center gap-1.5 text-sm font-semibold text-navy hover:text-gold">
          <BellRing className="h-4 w-4 text-gold" aria-hidden />
          {waiting === null ? "Notify-me requests" : `${waiting} notify-me request${waiting === 1 ? "" : "s"} waiting`}
        </Link>
        <Link to="/admin/promotions" className="rounded-md bg-navy px-3 py-1.5 text-xs font-bold text-white hover:bg-midnight">Choose products</Link>
      </div>
    </div>
  );
}
