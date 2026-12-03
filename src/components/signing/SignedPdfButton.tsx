import { useState } from "react";
import { toast } from "sonner";
import { FileDown, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { canvasTextImage, loadLogoPng } from "@/lib/delivery-note-pdf";
import { DEFAULT_HOUSE_SELLER_NAME } from "@/lib/house-seller";
import { buildSignedPdf } from "@/lib/sign-document-pdf";
import { SIGN_EVENT_COLUMNS, type SignDocument, type SignEvent } from "@/lib/sign-documents";
import { useSiteDetails } from "@/lib/site-details";

/** Downloads the document as a PDF: signed with its certificate, or marked NOT SIGNED / DECLINED / CANCELLED. */
export function SignedPdfButton({ doc, events, label, size = "sm", variant = "outline" }: {
  doc: SignDocument;
  /** The audit trail when the page already has it; read here otherwise. */
  events?: SignEvent[] | undefined;
  label?: string;
  size?: "sm" | "default";
  variant?: "outline" | "default";
}) {
  const site = useSiteDetails();
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      let trail = events;
      if (!trail) {
        const { data, error } = await supabase.from("sign_document_events").select(SIGN_EVENT_COLUMNS).eq("document_id", doc.id).order("at").order("id");
        if (error) throw error;
        trail = (data ?? []) as SignEvent[];
      }
      const [jspdf, logo] = await Promise.all([import("jspdf"), loadLogoPng()]);
      const { pdf, fileName } = buildSignedPdf(
        { doc, events: trail, company: { name: DEFAULT_HOUSE_SELLER_NAME, address: site.address, phone: site.phone, gstin: site.gstin }, origin: window.location.origin },
        { jspdf, logo, textImage: canvasTextImage },
      );
      pdf.save(fileName);
    } catch {
      toast.error("The PDF could not be made. Check your internet and try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button type="button" size={size} variant={variant} onClick={() => void download()} disabled={busy} data-testid="sign-pdf">
      {busy ? <RefreshCw className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
      {label ?? (doc.status === "signed" ? "Download signed PDF" : "Download PDF")}
    </Button>
  );
}
