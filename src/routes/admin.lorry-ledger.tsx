import { createFileRoute, redirect } from "@tanstack/react-router";

/** The old address of the Stock ledger (client, 15 Dec 2026: "it is not lorry ledger it is stock ledger"): saved links still open it. */
export const Route = createFileRoute("/admin/lorry-ledger")({
  beforeLoad: () => {
    throw redirect({ to: "/admin/stock-ledger", replace: true });
  },
});
