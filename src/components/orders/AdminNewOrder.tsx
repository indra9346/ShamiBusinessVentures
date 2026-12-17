import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Minus, Plus, Search, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { inr } from "@/lib/data";
import { istToday } from "@/lib/preorder";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { godownOfferOf, orderGodownFor, useBranches } from "@/lib/branches";
import { pushOrderToZohoInBackground, useApp, type Address, type Customer } from "@/lib/store";
import {
  checkNewCustomer, checkPayment, customerMatches, mobileOf, orderEstimate, PAYMENT_METHODS, type PaymentForm,
} from "@/lib/admin-new-order";

/*
 * New order, entered by head office for a customer (client, 17 Dec 2026: "one person made payment and told us to create a
 * new order in our admin portal"; "option to create new order ... in the orders page, by selecting list of customers").
 * Choose the customer from the list (or add a new one), their address (saved, or typed now and saved to them), pickup or
 * delivery, the products at the godown's own price and stock, and the money already received with its UTR. The live
 * database saves all of it in one step (admin_place_order): a UTR it refuses leaves no order behind. Zoho gets the order
 * and the payment as it does for a checkout.
 */

type Line = { productId: string; qty: string };
type NewAddress = { name: string; phone: string; line: string; landmark: string; city: string; state: string; pin: string };
const BLANK_PAYMENT = (today: string): PaymentForm => ({ method: "UPI", reference: "", amount: "", paidOn: today });
const BLANK_ADDRESS: NewAddress = { name: "", phone: "", line: "", landmark: "", city: "", state: "Karnataka", pin: "" };
const LIST_LIMIT = 50;

const customerFrom = (c: { id: string; name: string; phone: string; email: string; gst: string }): Customer => ({
  id: c.id, name: c.name, email: c.email, phone: c.phone, city: "", state: "", pin: "", gst: c.gst, address: "",
  joined: new Date().toISOString().slice(0, 10), orders: 0, spend: 0, lastOrder: "—", status: "active",
  avatar: c.name.split(/\s+/).map((word) => word[0] ?? "").join("").slice(0, 2).toUpperCase(),
});
const isBlocked = (c: Customer) => ["blocked", "suspended", "inactive", "rejected"].includes(String(c.status).toLowerCase());

export function AdminNewOrderDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { customers, products, orders, placeOrder, confirmPayment } = useApp();
  const branchState = useBranches();
  const today = istToday();
  // The demo store's actions see the orders of the render they came from: the latest ones are read through these.
  const latest = useRef({ orders, confirmPayment });
  latest.current = { orders, confirmPayment };

  const [query, setQuery] = useState("");
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ name: "", mobile: "", email: "", gstin: "" });
  const [addingBusy, setAddingBusy] = useState(false);
  const [offered, setOffered] = useState<Customer[]>([]);
  const [addresses, setAddresses] = useState<Address[] | null>(null);
  const [addressChoice, setAddressChoice] = useState("new");
  const [typed, setTyped] = useState<NewAddress>(BLANK_ADDRESS);
  const [shipping, setShipping] = useState<"Pickup" | "Standard">("Pickup");
  const [lines, setLines] = useState<Line[]>([]);
  const [paidAlready, setPaidAlready] = useState(true);
  const [payment, setPayment] = useState<PaymentForm>(BLANK_PAYMENT(today));
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);

  // Zoho-imported copies (vendor "zoho:…") hold no godown stock: orders are always for the real product.
  const orderable = useMemo(() => products.filter((p) => !p.vendorId.startsWith("zoho:") && p.active), [products]);
  const firstLine = (): Line => ({ productId: "", qty: "1" });

  // A fresh window each time it opens.
  useEffect(() => {
    if (!open) return;
    setQuery(""); setCustomer(null); setAdding(false); setDraft({ name: "", mobile: "", email: "", gstin: "" }); setOffered([]);
    setAddresses(null); setAddressChoice("new"); setTyped(BLANK_ADDRESS); setShipping("Pickup"); setLines([firstLine()]);
    setPaidAlready(true); setPayment(BLANK_PAYMENT(istToday())); setNote(""); setProblem(""); setSaving(false);
  }, [open]);

  // The chosen customer's saved addresses (the demo has the one on the customer).
  useEffect(() => {
    setAddresses(null);
    if (!customer) return;
    const fill = (list: Address[]) => {
      setAddresses(list);
      setAddressChoice(list[0]?.id ?? "new");
      setTyped({ ...BLANK_ADDRESS, name: customer.name, phone: customer.phone });
    };
    if (STATIC_DATA_MODE) {
      fill(customer.address && /^\d{6}$/.test(customer.pin)
        ? [{ id: `demo-${customer.id}`, label: "Saved", name: customer.name, phone: customer.phone, line: customer.address, city: customer.city, state: customer.state, pin: customer.pin, landmark: "", default: true }]
        : []);
      return;
    }
    let active = true;
    void supabase.from("addresses").select("*").eq("user_id", customer.id)
      .order("is_default", { ascending: false }).order("created_at", { ascending: true })
      .then(({ data, error }) => {
        if (!active) return;
        fill(error ? [] : (data ?? []).map((row) => ({
          id: row.id, label: row.label, name: row.name, phone: row.phone, line: row.line, city: row.city, state: row.state,
          pin: row.pin, landmark: row.landmark || "", default: row.is_default,
        }) as Address));
      });
    return () => { active = false; };
  }, [customer]);

  const shown = useMemo(() => customers.filter((c) => customerMatches(c, query)), [customers, query]);
  const savedAddress = addresses?.find((a) => a.id === addressChoice) ?? null;
  const pin = savedAddress ? savedAddress.pin : typed.pin.trim();
  const godown = branchState.ready ? orderGodownFor(branchState, /^\d{6}$/.test(pin) ? pin : null) : null;
  const offerOf = (productId: string) => {
    const product = orderable.find((p) => p.id === productId);
    return product ? godownOfferOf(branchState, godown, product) : { price: null, stock: 0 };
  };
  const pickupOk = godown?.pickupEnabled ?? true;
  const deliveryOk = godown?.deliveryEnabled ?? true;
  useEffect(() => {
    if (shipping === "Pickup" && !pickupOk && deliveryOk) setShipping("Standard");
    if (shipping === "Standard" && !deliveryOk && pickupOk) setShipping("Pickup");
  }, [shipping, pickupOk, deliveryOk]);
  const estimate = orderEstimate(
    lines.map((line) => ({ price: offerOf(line.productId).price, qty: Number(line.qty) })),
    { pickup: shipping === "Pickup", fee: godown?.deliveryFee ?? 0, freeAbove: godown?.freeDeliveryAbove ?? null },
  );

  const chooseCustomer = (next: Customer) => {
    setCustomer(next); setAdding(false); setOffered([]); setProblem("");
  };

  const addCustomer = async () => {
    setProblem(""); setOffered([]);
    const checked = checkNewCustomer(draft);
    if (!checked.ok) { setProblem(checked.problem); return; }
    setAddingBusy(true);
    try {
      if (STATIC_DATA_MODE) {
        const same = customers.filter((c) => mobileOf(c.phone) === checked.mobile);
        if (same.length) {
          setOffered(same);
          setProblem(`This mobile number already belongs to ${same.map((c) => c.name).join(", ")}. Choose them from the list instead.`);
          return;
        }
        chooseCustomer(customerFrom({ id: `C-NEW-${Date.now()}`, name: checked.name, phone: checked.mobile, email: checked.email, gst: checked.gstin }));
        toast.success(`${checked.name} added as a customer`);
        return;
      }
      const { createCustomerForOrder } = await import("@/lib/admin-customers.functions");
      const result = await createCustomerForOrder({ data: draft });
      if (!result.ok) {
        setProblem(result.problem);
        setOffered((result.existing ?? []).map((found) => customers.find((c) => c.id === found.id) ?? customerFrom(found)));
        return;
      }
      chooseCustomer(customerFrom(result.customer));
      toast.success(`${result.customer.name} added as a customer`, { description: "They can sign in later with an OTP on this mobile number and see their orders." });
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "The customer could not be added");
    } finally {
      setAddingBusy(false);
    }
  };

  /** What is wrong before anything is sent, or null. */
  const formProblem = (): string | null => {
    if (!customer) return "Choose the customer from the list, or add a new customer";
    if (isBlocked(customer)) return "This customer is blocked. Unblock them in Customers first.";
    if (!savedAddress) {
      if (typed.line.trim().length < 3) return "Type the customer's address (house, street, area)";
      if (typed.city.trim().length < 2) return "Type the city or town";
      if (!/^[1-9]\d{5}$/.test(typed.pin.trim())) return "Type the 6-digit PIN code";
    }
    if (!lines.length) return "Add at least one product";
    const wanted = new Map<string, number>();
    for (const line of lines) {
      const product = orderable.find((p) => p.id === line.productId);
      if (!product) return "Choose a product on every line, or remove the empty line";
      const qty = Number(line.qty);
      if (!Number.isInteger(qty) || qty < 1) return `Type a whole number of bags for ${product.name}`;
      if (offerOf(product.id).price === null) return `${product.name} is not sold at ${godown?.name ?? "this godown"}. Remove it or choose another address.`;
      wanted.set(product.id, (wanted.get(product.id) ?? 0) + qty);
    }
    for (const [productId, qty] of wanted) {
      const stock = offerOf(productId).stock;
      if (qty > stock) return `Only ${stock} of ${orderable.find((p) => p.id === productId)?.name ?? "this product"} ${stock === 1 ? "is" : "are"} ready at ${godown?.name ?? "the godown"}`;
    }
    if (paidAlready) {
      const paid = checkPayment(payment, today);
      if (!paid.ok) return paid.problem;
      if (paid.amount !== null && estimate.total > 0 && paid.amount > estimate.total) {
        return `The amount received (${inr(paid.amount)}) is more than the order total (${inr(estimate.total)}). Add the missing products, or type only the order's total.`;
      }
    }
    return null;
  };

  const save = async () => {
    const wrong = formProblem();
    if (wrong) { setProblem(wrong); return; }
    if (!customer) return;
    const paid = paidAlready ? checkPayment(payment, today) : null;
    if (paid && !paid.ok) { setProblem(paid.problem); return; }
    setProblem(""); setSaving(true);
    try {
      let orderNo = "";
      let paidAmount = 0;
      if (STATIC_DATA_MODE) {
        // The demo's stand-in for the database: the same refusals before anything is saved, then the order and the payment.
        if (paid?.ok) {
          const used = orders.find((o) => (o.utr ?? "").trim().toUpperCase() === paid.reference.toUpperCase());
          if (used) throw new Error(`This transfer reference has already been recorded on order ${used.id}`);
        }
        const address = savedAddress ?? { id: "", label: "Home", ...typed, default: false };
        const order = await placeOrder({
          lines: lines.map((line) => {
            const product = orderable.find((p) => p.id === line.productId)!;
            return { product, qty: Number(line.qty), capacity: product.weight, unitPrice: offerOf(product.id).price ?? product.price };
          }),
          method: paid?.ok && paid.method !== "Cash" && paid.method !== "Cheque" ? paid.method : "NEFT",
          payment: "Pending",
          customerOverride: { ...customer, address: address.line, city: address.city, state: address.state, pin: address.pin },
          shippingAddress: address as Address,
          delivery: shipping === "Pickup" ? `Pickup at ${godown?.name ?? "the godown"}` : "Standard Freight — 2 to 4 days",
          source: "Head office",
        });
        orderNo = order.id;
        if (paid?.ok) {
          paidAmount = Math.min(order.amount, paid.amount ?? order.amount);
          for (let wait = 0; wait < 40 && !latest.current.orders.some((o) => o.id === order.id); wait += 1) {
            await new Promise((resolve) => setTimeout(resolve, 25));
          }
          await latest.current.confirmPayment(order.id, paidAmount, paid.reference, 30, paid.method);
        }
      } else {
        const { data, error } = await supabase.rpc("admin_place_order", {
          _customer_id: customer.id,
          _address: (savedAddress
            ? { id: savedAddress.id }
            : { label: "Home", name: typed.name.trim() || customer.name, phone: typed.phone.trim() || customer.phone, line: typed.line.trim(),
                landmark: typed.landmark.trim(), city: typed.city.trim(), state: typed.state.trim() || "Karnataka", pin: typed.pin.trim() }) as Json,
          _shipping_method: shipping,
          _items: lines.map((line) => ({ product_id: line.productId, qty: Number(line.qty), stock: "ready" })) as Json,
          _payment: (paid?.ok ? { method: paid.method, reference: paid.reference, amount: paid.amount === null ? "" : String(paid.amount), paid_on: paid.paidOn } : null) as Json,
          _note: note.trim() || null,
        });
        if (error || !data) throw new Error(error?.message ?? "The order could not be saved");
        const saved = data as { order_no: string; paid_amount?: number | string };
        orderNo = saved.order_no;
        paidAmount = Number(saved.paid_amount ?? 0);
        pushOrderToZohoInBackground(orderNo);
      }
      toast.success(`Order ${orderNo} created for ${customer.name}`, {
        description: paid?.ok ? `${inr(paidAmount)} recorded as paid (${paid.method} · ${paid.reference}).` : "It waits for the customer's payment.",
      });
      onOpenChange(false);
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "The order could not be saved");
    } finally {
      setSaving(false);
    }
  };

  const setLine = (index: number, patch: Partial<Line>) => setLines((list) => list.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  const choice = (active: boolean) => cn("rounded-lg border px-3 py-2 text-left text-sm transition-colors", active ? "border-navy bg-navy/5 font-semibold text-navy" : "border-border hover:bg-muted");

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!saving) onOpenChange(next); }}>
      <DialogContent className="max-h-[92vh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-3xl" data-admin-new-order="">
        <DialogHeader>
          <DialogTitle>New order for a customer</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-slate">
          For a customer who ordered on the phone or WhatsApp, or who already paid. The order gets the godown's price and stock, goes to
          Zoho, and the payment is checked like a customer's UTR.
        </p>

        {/* 1. Customer */}
        <section className="grid gap-2" data-new-order-customer="">
          <Label className="text-base font-semibold text-navy">1. Customer</Label>
          {customer ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-navy/30 bg-navy/5 px-3 py-2" data-chosen-customer="">
              <div className="min-w-0">
                <p className="font-semibold text-navy">{customer.name}</p>
                <p className="text-xs text-slate">{[customer.phone, customer.email, customer.gst ? `GSTIN ${customer.gst}` : ""].filter(Boolean).join(" · ")}</p>
              </div>
              <Button type="button" size="sm" variant="outline" onClick={() => { setCustomer(null); setProblem(""); }}>Change customer</Button>
            </div>
          ) : adding ? (
            <div className="grid gap-2 rounded-lg border border-border p-3" data-new-customer-form="">
              <p className="text-sm font-semibold text-navy">New customer</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="grid gap-1"><Label htmlFor="nc-name">Name</Label><Input id="nc-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></div>
                <div className="grid gap-1"><Label htmlFor="nc-mobile">Mobile number</Label><Input id="nc-mobile" inputMode="tel" value={draft.mobile} onChange={(e) => setDraft({ ...draft, mobile: e.target.value })} placeholder="10 digits" /></div>
                <div className="grid gap-1"><Label htmlFor="nc-email">Email (optional)</Label><Input id="nc-email" type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} /></div>
                <div className="grid gap-1"><Label htmlFor="nc-gstin">GSTIN (optional, for a GST bill)</Label><Input id="nc-gstin" value={draft.gstin} onChange={(e) => setDraft({ ...draft, gstin: e.target.value.toUpperCase() })} /></div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" onClick={() => void addCustomer()} disabled={addingBusy}>{addingBusy ? "Adding…" : "Add customer"}</Button>
                <Button type="button" size="sm" variant="outline" onClick={() => { setAdding(false); setProblem(""); setOffered([]); }}>Back to the list</Button>
              </div>
              {offered.length > 0 && (
                <div className="grid gap-1" data-offered-customers="">
                  {offered.map((c) => (
                    <Button key={c.id} type="button" size="sm" variant="secondary" className="justify-start" onClick={() => chooseCustomer(c)}>
                      Choose {c.name} · {c.phone}
                    </Button>
                  ))}
                </div>
              )}
              <p className="text-xs text-slate">An account is made on this mobile number. Nothing is sent to the customer; they can sign in later with an OTP and see their orders.</p>
            </div>
          ) : (
            <div className="grid gap-2">
              <div className="flex flex-wrap gap-2">
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate" />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search name, mobile or email"
                    aria-label="Search customers"
                    className="pl-8"
                    data-customer-search=""
                  />
                </div>
                <Button type="button" variant="outline" onClick={() => { setAdding(true); setProblem(""); setDraft((d) => ({ ...d, mobile: /^[\d\s+-]{6,}$/.test(query.trim()) ? query.trim() : d.mobile, name: /^[\d\s+-]*$/.test(query.trim()) ? d.name : query.trim() })); }}>
                  <UserPlus className="mr-1 h-4 w-4" /> New customer
                </Button>
              </div>
              <div className="max-h-64 overflow-y-auto rounded-lg border border-border" role="listbox" aria-label="Customers" data-customer-list="">
                {shown.length === 0 ? (
                  <p className="p-3 text-sm text-slate">No customer matches “{query}”. Check the spelling or mobile number, or add a new customer.</p>
                ) : shown.slice(0, LIST_LIMIT).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="option"
                    aria-selected={false}
                    disabled={isBlocked(c)}
                    onClick={() => chooseCustomer(c)}
                    className="flex w-full items-center justify-between gap-2 border-b border-border px-3 py-2 text-left text-sm last:border-b-0 hover:bg-muted disabled:opacity-50"
                    data-customer-option={c.id}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-navy">{c.name || "Customer"}</span>
                      <span className="block truncate text-xs text-slate">{[c.phone, c.email, c.city].filter(Boolean).join(" · ") || "No mobile or email saved"}</span>
                    </span>
                    <span className="shrink-0 text-xs text-slate">{isBlocked(c) ? "Blocked" : c.orders ? `${c.orders} order${c.orders === 1 ? "" : "s"}` : "No orders yet"}</span>
                  </button>
                ))}
              </div>
              <p className="text-xs text-slate">
                {shown.length > LIST_LIMIT ? `Showing ${LIST_LIMIT} of ${shown.length} customers. Type to narrow the list.` : `${shown.length} customer${shown.length === 1 ? "" : "s"}`}
              </p>
            </div>
          )}
        </section>

        {customer && (
          <>
            {/* 2. Address and pickup or delivery */}
            <section className="grid gap-2" data-new-order-address="">
              <Label className="text-base font-semibold text-navy">2. Address</Label>
              {addresses === null ? (
                <p className="text-sm text-slate">Loading saved addresses…</p>
              ) : (
                <div className="grid gap-2">
                  {addresses.map((a) => (
                    <button key={a.id} type="button" className={choice(addressChoice === a.id)} onClick={() => setAddressChoice(a.id)} data-address-option={a.id}>
                      {addressChoice === a.id && <Check className="mr-1 inline h-4 w-4" />}
                      {a.label}{a.default ? " (default)" : ""} · {[a.line, a.city, a.pin].filter(Boolean).join(", ")}
                    </button>
                  ))}
                  <button type="button" className={choice(addressChoice === "new")} onClick={() => setAddressChoice("new")} data-address-option="new">
                    {addressChoice === "new" && <Check className="mr-1 inline h-4 w-4" />}
                    {addresses.length ? "Type a new address" : "Type the customer's address (it is saved to them)"}
                  </button>
                  {addressChoice === "new" && (
                    <div className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-2" data-typed-address="">
                      <div className="grid gap-1"><Label htmlFor="na-name">Name</Label><Input id="na-name" value={typed.name} onChange={(e) => setTyped({ ...typed, name: e.target.value })} /></div>
                      <div className="grid gap-1"><Label htmlFor="na-phone">Phone</Label><Input id="na-phone" inputMode="tel" value={typed.phone} onChange={(e) => setTyped({ ...typed, phone: e.target.value })} /></div>
                      <div className="grid gap-1 sm:col-span-2"><Label htmlFor="na-line">Address (house, street, area)</Label><Input id="na-line" value={typed.line} onChange={(e) => setTyped({ ...typed, line: e.target.value })} /></div>
                      <div className="grid gap-1"><Label htmlFor="na-landmark">Landmark (optional)</Label><Input id="na-landmark" value={typed.landmark} onChange={(e) => setTyped({ ...typed, landmark: e.target.value })} /></div>
                      <div className="grid gap-1"><Label htmlFor="na-city">City / town</Label><Input id="na-city" value={typed.city} onChange={(e) => setTyped({ ...typed, city: e.target.value })} /></div>
                      <div className="grid gap-1"><Label htmlFor="na-state">State</Label><Input id="na-state" value={typed.state} onChange={(e) => setTyped({ ...typed, state: e.target.value })} /></div>
                      <div className="grid gap-1"><Label htmlFor="na-pin">PIN code</Label><Input id="na-pin" inputMode="numeric" value={typed.pin} onChange={(e) => setTyped({ ...typed, pin: e.target.value.replace(/\D/g, "").slice(0, 6) })} /></div>
                    </div>
                  )}
                </div>
              )}
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Pickup or delivery">
                <button type="button" role="radio" aria-checked={shipping === "Pickup"} disabled={!pickupOk} className={choice(shipping === "Pickup")} onClick={() => setShipping("Pickup")} data-shipping="Pickup">
                  Pickup at {godown?.name ?? "the godown"}{!pickupOk ? " (not offered)" : " · free"}
                </button>
                <button type="button" role="radio" aria-checked={shipping === "Standard"} disabled={!deliveryOk} className={choice(shipping === "Standard")} onClick={() => setShipping("Standard")} data-shipping="Standard">
                  Delivery to this address{!deliveryOk ? " (not offered)" : godown?.deliveryFee ? ` · ${inr(godown.deliveryFee)}${godown.freeDeliveryAbove ? `, free above ${inr(godown.freeDeliveryAbove)}` : ""}` : ""}
                </button>
              </div>
              {godown && (
                <p className="text-xs text-slate" data-order-godown={godown.id}>
                  From <span className="font-semibold text-navy">{godown.name}</span>, the godown serving {/^\d{6}$/.test(pin) ? `PIN ${pin}` : "this address"}: prices and stock below are this godown's.
                </p>
              )}
            </section>

            {/* 3. Products */}
            <section className="grid gap-2" data-new-order-lines="">
              <Label className="text-base font-semibold text-navy">3. Products</Label>
              {lines.map((line, index) => {
                const product = orderable.find((p) => p.id === line.productId);
                const offer = offerOf(line.productId);
                const qty = Number(line.qty) || 0;
                return (
                  <div key={index} className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-lg border border-border p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1fr)_auto] sm:items-end" data-new-order-line={index}>
                    <div className="grid min-w-0 gap-1">
                      <Label>Product</Label>
                      <Select value={line.productId} onValueChange={(productId) => setLine(index, { productId })}>
                        <SelectTrigger aria-label={`Product ${index + 1}`}><SelectValue placeholder="Choose a product" /></SelectTrigger>
                        <SelectContent>
                          {orderable.map((p) => {
                            const o = offerOf(p.id);
                            return (
                              <SelectItem key={p.id} value={p.id} disabled={o.price === null}>
                                {p.name}{p.weight ? ` · ${p.weight}` : ""}{o.price === null ? " · not sold here" : ` · ${o.stock} ready`}
                              </SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>
                      {product && (offer.price === null
                        ? <span className="text-xs font-semibold text-amber-700">Not sold at {godown?.name ?? "this godown"}</span>
                        : <span className={cn("text-xs", qty > offer.stock ? "font-semibold text-red-700" : "text-slate")}>{offer.stock} ready{godown ? ` at ${godown.name}` : ""}</span>)}
                    </div>
                    <div className="grid gap-1">
                      <Label>Bags</Label>
                      <div className="flex items-center gap-1">
                        <Button type="button" size="icon" variant="outline" aria-label="One bag fewer" disabled={qty <= 1} onClick={() => setLine(index, { qty: String(Math.max(1, qty - 1)) })}><Minus className="h-4 w-4" /></Button>
                        <Input type="number" min={1} value={line.qty} aria-label="Number of bags" className="min-w-0 text-center" onChange={(e) => setLine(index, { qty: e.target.value })} />
                        <Button type="button" size="icon" variant="outline" aria-label="One bag more" onClick={() => setLine(index, { qty: String(qty + 1) })}><Plus className="h-4 w-4" /></Button>
                      </div>
                    </div>
                    <div className="grid gap-1 text-sm">
                      <span className="text-xs text-slate">Price / bag (incl. GST)</span>
                      <span className="font-semibold text-navy" data-line-price="">{offer.price === null ? "—" : inr(offer.price)}</span>
                      <span className="text-xs text-slate">Line: {offer.price === null ? "—" : inr(offer.price * qty)}</span>
                    </div>
                    <Button type="button" size="sm" variant="outline" disabled={lines.length <= 1} onClick={() => setLines((list) => list.filter((_, i) => i !== index))}>Remove</Button>
                  </div>
                );
              })}
              <Button type="button" variant="outline" className="justify-self-start" onClick={() => setLines((list) => [...list, firstLine()])}>+ Add another product</Button>
            </section>

            {/* 4. Payment */}
            <section className="grid gap-2" data-new-order-payment="">
              <Label className="text-base font-semibold text-navy">4. Payment</Label>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Payment">
                <button type="button" role="radio" aria-checked={paidAlready} className={choice(paidAlready)} onClick={() => setPaidAlready(true)} data-paid-choice="paid">The customer has already paid</button>
                <button type="button" role="radio" aria-checked={!paidAlready} className={choice(!paidAlready)} onClick={() => setPaidAlready(false)} data-paid-choice="later">Not paid yet (collect later)</button>
              </div>
              {paidAlready && (
                <div className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-2" data-payment-form="">
                  <div className="grid gap-1">
                    <Label>Paid by</Label>
                    <Select value={payment.method} onValueChange={(method) => setPayment({ ...payment, method })}>
                      <SelectTrigger aria-label="Paid by"><SelectValue /></SelectTrigger>
                      <SelectContent>{PAYMENT_METHODS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="pay-ref">{payment.method === "Cash" ? "Cash receipt number" : payment.method === "Cheque" ? "Cheque number" : "UTR / transfer reference"}</Label>
                    <Input id="pay-ref" value={payment.reference} onChange={(e) => setPayment({ ...payment, reference: e.target.value })} placeholder={payment.method === "UPI" ? "12-digit UTR from the customer's app" : ""} />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="pay-amount">Amount received (₹)</Label>
                    <Input id="pay-amount" inputMode="decimal" value={payment.amount} onChange={(e) => setPayment({ ...payment, amount: e.target.value })} placeholder={estimate.total > 0 ? `Full total: ${inr(estimate.total)}` : "Full order total"} />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="pay-date">Paid on</Label>
                    <Input id="pay-date" type="date" max={today} value={payment.paidOn} onChange={(e) => setPayment({ ...payment, paidOn: e.target.value })} />
                  </div>
                  <p className="text-xs text-slate sm:col-span-2">
                    Leave the amount empty when the customer paid the whole order. The reference is checked like a customer's UTR: it can pay only one
                    order, and a bank alert with a different amount is refused. If it is refused, nothing is saved.
                  </p>
                </div>
              )}
            </section>

            <div className="grid gap-1">
              <Label htmlFor="order-note">Note for the office (optional)</Label>
              <Textarea id="order-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: ordered on WhatsApp, collect on Friday" />
            </div>

            <div className="rounded-lg bg-muted px-3 py-2 text-sm" data-new-order-total="">
              <div className="flex justify-between"><span>Products (incl. GST)</span><span>{inr(estimate.goods)}</span></div>
              <div className="flex justify-between"><span>{shipping === "Pickup" ? "Pickup" : "Delivery"}</span><span>{estimate.delivery ? inr(estimate.delivery) : "Free"}</span></div>
              <div className="flex justify-between font-semibold text-navy"><span>Order total</span><span>{inr(estimate.total)}</span></div>
            </div>
          </>
        )}

        {problem && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" data-new-order-problem="">{problem}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={() => void save()} disabled={saving || !customer} data-new-order-save="">
            {saving ? "Saving…" : paidAlready ? "Create order and record payment" : "Create order"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
