import { useMemo } from "react";
import { encode } from "uqr";
import { Download } from "lucide-react";
import { Panel } from "@/components/panel/widgets";
import { Button } from "@/components/ui/button";
import { orderQrLink } from "@/lib/guest-checkout";
import { SITE_URL } from "@/lib/seo";

/**
 * "Scan to order" (3 Dec 2026, client): a QR for a product, to print and put on the shelf or the counter. It opens the
 * product page; Buy now leads to checkout, where the customer can order without login and pay.
 */
export function OrderQrPanel({ productId, productName }: { productId: string; productName: string }) {
  const link = orderQrLink(SITE_URL, productId);
  const modules = useMemo(() => encode(link, { ecc: "M", border: 4 }).data, [link]);
  const size = modules.length;
  const path = useMemo(() => {
    let d = "";
    modules.forEach((row, y) => row.forEach((dark, x) => { if (dark) d += `M${x} ${y}h1v1h-1z`; }));
    return d;
  }, [modules]);

  const download = () => {
    const cell = 12;
    const qrSide = size * cell;
    const canvas = document.createElement("canvas");
    canvas.width = qrSide;
    canvas.height = qrSide + 96;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#111111";
    modules.forEach((row, y) => row.forEach((dark, x) => { if (dark) context.fillRect(x * cell, y * cell, cell, cell); }));
    context.textAlign = "center";
    context.font = "bold 26px sans-serif";
    context.fillText("Scan to order · no login needed", qrSide / 2, qrSide + 34, qrSide - 24);
    context.font = "22px sans-serif";
    context.fillText(productName, qrSide / 2, qrSide + 72, qrSide - 24);
    const anchor = document.createElement("a");
    anchor.href = canvas.toDataURL("image/png");
    anchor.download = `order-qr-${productName.replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "product"}.png`;
    anchor.click();
  };

  return (
    <Panel title="Scan to order">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <svg viewBox={`0 0 ${size} ${size}`} className="h-40 w-40 shrink-0 rounded border border-border bg-white" role="img" aria-label={`QR to order ${productName}`} shapeRendering="crispEdges">
          <path d={path} fill="#111" />
        </svg>
        <div className="min-w-0 space-y-2 text-sm">
          <p>Print this QR for the shelf or the counter. A customer scans it, taps Buy now, and can order <span className="font-semibold">without login</span>: they pay first, the invoice is made after the payment, and the godown delivers as usual.</p>
          <p className="break-all text-xs text-slate">{link}</p>
          <Button type="button" variant="outline" onClick={download}><Download className="mr-2 h-4 w-4" /> Download QR (PNG)</Button>
        </div>
      </div>
    </Panel>
  );
}
