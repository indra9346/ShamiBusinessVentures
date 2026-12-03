import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { afterPageLoad, snapshotIsFresh, useStorefrontSnapshot } from "@/lib/storefront-snapshot";
import {
  defaultStorefrontPromotions, parseStorefrontPromotions, STOREFRONT_PROMOTIONS_KEY, type StorefrontPromotions,
} from "@/lib/storefront-promotions-rules";

export * from "@/lib/storefront-promotions-rules";

/*
 * Today's Pick and Steal Deals settings (3 Dec 2026), read like the storefront display switches: the page brings them,
 * one shared read per page load refreshes them, and a save in the admin applies everywhere at once.
 * The static demo keeps them in this browser.
 */
const DEMO_KEY = "gb-demo-storefront-promotions";

let cached: StorefrontPromotions = defaultStorefrontPromotions;
let request: Promise<StorefrontPromotions> | null = null;
const listeners = new Set<(value: StorefrontPromotions) => void>();

function readDemo(): StorefrontPromotions {
  try {
    return parseStorefrontPromotions(JSON.parse(window.localStorage.getItem(DEMO_KEY) ?? "null"));
  } catch {
    return defaultStorefrontPromotions;
  }
}

function load() {
  request ??= (STATIC_DATA_MODE
    ? Promise.resolve(readDemo())
    : Promise.resolve(
      supabase.from("settings").select("value").eq("key", STOREFRONT_PROMOTIONS_KEY).eq("is_public", true).maybeSingle(),
    ).then(({ data, error }) => (error ? cached : parseStorefrontPromotions(data?.value))))
    .catch(() => cached)
    .then((value) => {
      applyStorefrontPromotions(value);
      return value;
    });
  return request;
}

/** Applies a new value everywhere at once (used after the admin saves). */
export function applyStorefrontPromotions(value: StorefrontPromotions) {
  cached = value;
  for (const listener of listeners) listener(value);
}

/** Saves the settings (admins only: the settings table lets only admins write). */
export async function saveStorefrontPromotions(value: StorefrontPromotions): Promise<StorefrontPromotions> {
  const clean = parseStorefrontPromotions(value);
  if (STATIC_DATA_MODE) {
    window.localStorage.setItem(DEMO_KEY, JSON.stringify(clean));
  } else {
    const { error } = await supabase.from("settings").upsert(
      [{ key: STOREFRONT_PROMOTIONS_KEY, value: clean as unknown as Json, is_public: true, updated_at: new Date().toISOString() }],
      { onConflict: "key" },
    );
    if (error) throw new Error(error.message);
  }
  request = Promise.resolve(clean);
  applyStorefrontPromotions(clean);
  return clean;
}

/** Today's Pick and Steal Deals as set by the admin; one shared read per page load (none when the page brought them). */
export function useStorefrontPromotions(): StorefrontPromotions {
  const snapshot = useStorefrontSnapshot();
  const [value, setValue] = useState(() =>
    !request && snapshot && !STATIC_DATA_MODE ? parseStorefrontPromotions(snapshot.settings[STOREFRONT_PROMOTIONS_KEY]) : cached);
  useEffect(() => {
    listeners.add(setValue);
    if (!request && snapshot && !STATIC_DATA_MODE) {
      applyStorefrontPromotions(parseStorefrontPromotions(snapshot.settings[STOREFRONT_PROMOTIONS_KEY]));
      request = Promise.resolve(cached);
      if (!snapshotIsFresh(snapshot)) afterPageLoad(() => { request = null; void load(); });
    }
    setValue(cached);
    void load();
    return () => {
      listeners.delete(setValue);
    };
  }, []);
  return value;
}
