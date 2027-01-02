import { useEffect, useState } from "react";
import { devicePriceAlerts, myPriceAlerts, onPriceAlertsChanged, type MyPriceAlerts } from "@/lib/price-alerts";

/**
 * Whether this shopper already gets price updates on WhatsApp, and with which name and number: from their account when
 * signed in, else what this browser remembers. null while it is being read (or could not be).
 */
export function useMyPriceAlerts(accountKey: string): MyPriceAlerts | null {
  const [mine, setMine] = useState<MyPriceAlerts | null>(null);
  useEffect(() => {
    let live = true;
    const read = () => {
      if (!accountKey) { setMine(devicePriceAlerts()); return; }
      void myPriceAlerts().then((value) => { if (live) setMine(value); }).catch(() => { if (live) setMine(null); });
    };
    setMine(null);
    read();
    const stop = onPriceAlertsChanged(read);
    return () => { live = false; stop(); };
  }, [accountKey]);
  return mine;
}
