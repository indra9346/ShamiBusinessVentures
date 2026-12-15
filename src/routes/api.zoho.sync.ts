import { createFileRoute } from "@tanstack/react-router";

function equalSecret(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const Route = createFileRoute("/api/zoho/sync")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const secret = process.env["CRON_SECRET"];
        const auth = request.headers.get("authorization") ?? "";
        if (!secret || !equalSecret(auth, `Bearer ${secret}`))
          return Response.json({ error: "Unauthorized" }, { status: 401 });
        // Unpaid checkouts whose time is up give their stock back, even if nobody has a page open.
        try {
          const url = process.env["SUPABASE_URL"];
          const key = process.env["SUPABASE_SERVICE_ROLE_KEY"];
          if (url && key) {
            const { createClient } = await import("@supabase/supabase-js");
            const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
            await db.rpc("expire_payment_holds");
            // Pre-order batches (14 Nov 2026): ready and arriving worked out again (a lot's date passes at midnight in
            // India) and one alert per overdue lot. Database only, no Zoho call.
            const { error: incomingError } = await db.rpc("refresh_incoming_all");
            if (incomingError) console.warn("Could not refresh arriving stock", incomingError.message);
          }
        } catch (cause) {
          console.warn("Could not end expired payment holds", cause);
        }
        // Zoho's webhook calls parked on Supabase. First, and on its own, so a problem here never stops the outbound sync.
        let webhookInbox: unknown = null;
        try {
          const { drainZohoWebhookInbox } = await import("@/lib/zoho-commerce.functions");
          webhookInbox = await drainZohoWebhookInbox();
        } catch (cause) {
          console.error("Zoho webhook inbox failed", cause);
          webhookInbox = { error: "Zoho webhook inbox failed" };
        }
        // WhatsApp price messages (5 Dec 2026): nothing happens until an admin switches automatic sending on and the
        // server has the WhatsApp keys. On its own, so a problem here never stops the Zoho sync.
        let priceAlerts: unknown = null;
        try {
          const { runAutoPriceAlerts } = await import("@/lib/price-alerts.functions");
          priceAlerts = await runAutoPriceAlerts();
        } catch (cause) {
          console.error("WhatsApp price messages failed", cause);
          priceAlerts = { error: "WhatsApp price messages failed" };
        }
        // GST copy of Zoho Books (14 Dec 2026): at most every 30 minutes, on its own so it never stops the sync.
        let gstCopy: unknown = null;
        try {
          const { runZohoGstCron } = await import("@/lib/zoho-commerce.functions");
          gstCopy = await runZohoGstCron();
        } catch (cause) {
          console.error("GST copy of Zoho failed", cause);
          gstCopy = { error: "GST copy of Zoho failed" };
        }
        // Purchase orders copy (14 Dec 2026, purchase register and lorry profit): on its own, like the GST copy.
        let purchaseCopy: unknown = null;
        try {
          const { runZohoPurchaseCron } = await import("@/lib/zoho-commerce.functions");
          purchaseCopy = await runZohoPurchaseCron();
        } catch (cause) {
          console.error("Purchase orders copy of Zoho failed", cause);
          purchaseCopy = { error: "Purchase orders copy of Zoho failed" };
        }
        // Bank feed matched by UTR (15 Dec 2026): at most every 29 minutes, on its own so it never stops the sync.
        let bankFeed: unknown = null;
        try {
          const { runZohoBankFeedCron } = await import("@/lib/zoho-commerce.functions");
          bankFeed = await runZohoBankFeedCron();
        } catch (cause) {
          console.error("Bank feed matching failed", cause);
          bankFeed = { error: "Bank feed matching failed" };
        }
        try {
          const { processZohoSyncOutbox } = await import("@/lib/zoho-commerce.functions");
          return Response.json({ ...(await processZohoSyncOutbox(20)), webhookInbox, priceAlerts, gstCopy, purchaseCopy, bankFeed }, {
            headers: { "cache-control": "no-store" },
          });
        } catch (cause) {
          console.error("Zoho outbound sync worker failed", cause);
          return Response.json({ error: "Zoho sync worker failed" }, { status: 500 });
        }
      },
    },
  },
});
