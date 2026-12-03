import { createFileRoute } from "@tanstack/react-router";
import { SignerDocuments } from "@/components/signing/SignerDocuments";

export const Route = createFileRoute("/partner/documents")({
  head: () => ({ meta: [{ title: "Documents to sign | Grain Bazar Partner" }, { name: "robots", content: "noindex" }] }),
  component: Page,
});

/** Agreements and other papers from head office, signed here with a finger (3 Dec 2026). */
function Page() {
  return <SignerDocuments signer="partner" />;
}
