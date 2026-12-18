import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { AlertCircle, Check, Heart, HeartOff, Info, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { hideAuthNotice, showAuthNotice } from "@/components/site/AuthNotice";
import { resizedImage } from "@/lib/image-url";

export type NotificationType = "add" | "remove" | "success" | "error" | "info" | "warning";

/** A link or a button on the notice, e.g. "View" (wishlist) or "Undo". */
export type NotificationAction = { label: string; to?: "/wishlist" | "/cart" | undefined; onClick?: (() => void) | undefined };

export interface CartToastEventDetail {
  title: string;
  description?: string | undefined;
  image?: string | undefined;
  type?: NotificationType | undefined;
  action?: NotificationAction | undefined;
  /** "wishlist" shows a heart instead of the tick / bin. */
  kind?: "wishlist" | undefined;
}

interface CartToastItem extends CartToastEventDetail {
  id: string;
}

const EVENT_NAME = "cart:floating-notify";

/**
 * A short confirmation for a customer action (Add to cart, Wishlist, Coupons, Account updates, ...): one calm card at
 * the bottom of the screen, with the product's picture and an optional "View" / "Undo". It replaces the earlier
 * floating "water droplet" notice, which the client found unprofessional (3 Dec 2026).
 */
export function showCustomerNotification(
  title: string,
  description?: string,
  type: NotificationType = "success",
  image?: string,
  extra?: { action?: NotificationAction; kind?: "wishlist" },
) {
  if (typeof window === "undefined") return;

  // Auto-detect removal keywords if type was marked success
  let resolvedType = type;
  const lowerTitle = (title || "").toLowerCase();
  if (resolvedType === "success" && (lowerTitle.includes("remov") || lowerTitle.includes("delet") || lowerTitle.includes("clear"))) {
    resolvedType = "remove";
  }

  const detail: CartToastEventDetail = {
    title,
    description: description !== undefined ? description : undefined,
    image: image !== undefined ? image : undefined,
    type: resolvedType,
    action: extra?.action,
    kind: extra?.kind,
  };
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail }));
}

/**
 * Takes both customer notices away (the card at the bottom and the one at the top), before the cart says something new.
 * Client, 18 Dec 2026: "after reaching 18, I still receive success and failure message. Success message should stop":
 * the last "Added to cart" was still on screen when the next tap reached the limit.
 */
export function clearCustomerNotifications() {
  if (typeof window === "undefined") return;
  hideAuthNotice();
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: null }));
}

/**
 * Backward-compatible helper for cart-specific operations.
 */
export function showCartNotification(
  title: string,
  description?: string,
  type: NotificationType = "add",
  image?: string,
) {
  showCustomerNotification(title, description, type, image);
}

// Global flag to ensure bridge is installed once
let bridgeInstalled = false;

/**
 * Universal customer toast bridge: on customer pages, success toasts use the same bottom notice as Add to cart, and
 * problems and notes the calm top-right notice. Admin and Vendor panels keep their standard panel toasts.
 */
export function installCustomerToastBridge() {
  if (typeof window === "undefined" || bridgeInstalled) return;
  bridgeInstalled = true;

  const isCustomerRoute = () => {
    const p = window.location.pathname;
    return !p.startsWith("/admin") && !p.startsWith("/vendor");
  };

  const origSuccess = toast.success?.bind(toast);
  const origError = toast.error?.bind(toast);
  const origInfo = toast.info?.bind(toast);
  const origWarning = toast.warning?.bind(toast);

  if (origSuccess) {
    toast.success = (msg: any, data?: any) => {
      if (isCustomerRoute()) {
        const title = typeof msg === "string" ? msg : String(msg?.title || msg || "");
        const desc = data?.description || (typeof msg === "object" ? msg?.description : undefined);
        const img = data?.image || (typeof msg === "object" ? msg?.image : undefined);
        showCustomerNotification(title, desc, "success", img);
        return "droplet-" + Date.now();
      }
      return origSuccess(msg, data);
    };
  }

  if (origError) {
    toast.error = (msg: any, data?: any) => {
      if (isCustomerRoute()) {
        const title = typeof msg === "string" ? msg : String(msg?.title || msg || "");
        const desc = data?.description || (typeof msg === "object" ? msg?.description : undefined);
        const img = data?.image || (typeof msg === "object" ? msg?.image : undefined);
        // Problems and notes use the calm top-right notice (stays readable, fades slowly);
        // only confirmations like "Added to cart" use the rising droplet.
        void img;
        showAuthNotice(title, desc, "error");
        return "notice-" + Date.now();
      }
      return origError(msg, data);
    };
  }

  if (origInfo) {
    toast.info = (msg: any, data?: any) => {
      if (isCustomerRoute()) {
        const title = typeof msg === "string" ? msg : String(msg?.title || msg || "");
        const desc = data?.description || (typeof msg === "object" ? msg?.description : undefined);
        const img = data?.image || (typeof msg === "object" ? msg?.image : undefined);
        // Problems and notes use the calm top-right notice (stays readable, fades slowly);
        // only confirmations like "Added to cart" use the rising droplet.
        void img;
        showAuthNotice(title, desc, "info");
        return "notice-" + Date.now();
      }
      return origInfo(msg, data);
    };
  }

  if (origWarning) {
    toast.warning = (msg: any, data?: any) => {
      if (isCustomerRoute()) {
        const title = typeof msg === "string" ? msg : String(msg?.title || msg || "");
        const desc = data?.description || (typeof msg === "object" ? msg?.description : undefined);
        const img = data?.image || (typeof msg === "object" ? msg?.image : undefined);
        // Problems and notes use the calm top-right notice (stays readable, fades slowly);
        // only confirmations like "Added to cart" use the rising droplet.
        void img;
        showAuthNotice(title, desc, "warning");
        return "notice-" + Date.now();
      }
      return origWarning(msg, data);
    };
  }
}

// Auto-install on client bundle load
if (typeof window !== "undefined") {
  installCustomerToastBridge();
}

/** Shows each notice for this long; a new one replaces the one on screen. One with a button ("Undo") stays longer. */
const NOTICE_MS = 3600;
const NOTICE_WITH_BUTTON_MS = 7000;

export function CartFloatingNotifier() {
  const [notice, setNotice] = useState<CartToastItem | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    installCustomerToastBridge();
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<CartToastEventDetail | null>).detail;
      if (!detail) { window.clearTimeout(timer.current); setNotice(null); return; }
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setNotice({ ...detail, id, type: detail.type || "success" });
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setNotice((current) => (current?.id === id ? null : current)), detail.action?.onClick ? NOTICE_WITH_BUTTON_MS : NOTICE_MS);
    };
    window.addEventListener(EVENT_NAME, handler);
    return () => {
      window.removeEventListener(EVENT_NAME, handler);
      window.clearTimeout(timer.current);
    };
  }, []);

  if (!notice) return <div role="status" aria-live="polite" className="sr-only" />;
  const isRemove = notice.type === "remove";
  const isError = notice.type === "error";
  const isNote = notice.type === "info" || notice.type === "warning";
  const wishlist = notice.kind === "wishlist";
  const Icon = wishlist ? (isRemove ? HeartOff : Heart) : isRemove ? Trash2 : isError ? AlertCircle : isNote ? Info : Check;
  const close = () => setNotice(null);
  const action = notice.action;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 z-[9999] flex justify-center px-3 sm:justify-end sm:px-6"
      style={{ bottom: "calc(var(--bottom-clear) + 5.75rem)" }}
    >
      <div
        key={notice.id}
        className={`pointer-events-auto flex w-full max-w-sm items-center gap-3 overflow-hidden rounded-xl border border-stone-200 bg-white py-2.5 pl-3 pr-2 shadow-[0_12px_32px_-12px_rgba(31,77,58,0.45)] animate-in fade-in slide-in-from-bottom-3 duration-200 border-l-4 ${
          isError ? "border-l-red-500" : isRemove ? "border-l-stone-400" : isNote ? "border-l-amber-500" : "border-l-emerald-600"
        }`}
      >
        {/* The product's picture with the action's mark on its corner; without a picture, the mark alone. */}
        <span className="relative shrink-0" aria-hidden>
          {notice.image ? (
            <img
              src={resizedImage(notice.image, 96)}
              alt=""
              width={40}
              height={40}
              decoding="async"
              className="h-10 w-10 rounded-md border border-stone-100 bg-stone-50 object-contain"
            />
          ) : null}
          <span
            className={`grid place-items-center rounded-full ${notice.image ? "absolute -bottom-1 -right-1 h-5 w-5 ring-2 ring-white" : "h-8 w-8"} ${
              isError ? "bg-red-50 text-red-600" : isRemove ? "bg-stone-100 text-stone-600" : isNote ? "bg-amber-50 text-amber-700" : wishlist ? "bg-rose-50 text-rose-600" : "bg-emerald-50 text-emerald-700"
            }`}
          >
            <Icon className={`${notice.image ? "h-3 w-3" : "h-4 w-4"} ${wishlist && !isRemove ? "fill-rose-600" : ""}`} />
          </span>
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold leading-tight text-navy">{notice.title}</p>
          {notice.description && <p className="mt-0.5 truncate text-xs leading-tight text-stone-600">{notice.description}</p>}
        </div>
        {action && (action.to ? (
          <Link to={action.to} onClick={close} className="shrink-0 rounded-md px-2 py-1.5 text-xs font-bold uppercase tracking-wide text-[#9a7a1c] hover:bg-gold/10">
            {action.label}
          </Link>
        ) : (
          <button type="button" onClick={() => { action.onClick?.(); close(); }} className="shrink-0 rounded-md px-2 py-1.5 text-xs font-bold uppercase tracking-wide text-[#9a7a1c] hover:bg-gold/10">
            {action.label}
          </button>
        ))}
        <button type="button" onClick={close} className="shrink-0 rounded-full p-1.5 text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-700" aria-label="Dismiss">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

/** Wishlist add / remove notice (with "View" after adding and "Undo" after removing). */
export function showWishlistNotice(added: boolean, product: { name: string; image?: string | undefined }, undo: () => void) {
  showCustomerNotification(
    added ? "Saved to your wishlist" : "Removed from your wishlist",
    product.name,
    added ? "success" : "remove",
    product.image,
    { kind: "wishlist", action: added ? { label: "View", to: "/wishlist" } : { label: "Undo", onClick: undo } },
  );
}
