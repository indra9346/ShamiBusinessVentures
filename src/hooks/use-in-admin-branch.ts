import { useCallback } from "react";
import { useAdminBranch, useBranches } from "@/lib/branches";
import { useApp } from "@/lib/store";

/**
 * Does an order number belong to the godown chosen at the top of the admin panel (2 Dec 2026)? Placed orders: the
 * store already holds only that godown's orders. Checkouts and UTRs not yet an order: by the godown code every order
 * number starts with (CLK-…, HBL-…). "All branches": everything.
 */
export function useInAdminBranch() {
  const [branchId] = useAdminBranch();
  const { branches } = useBranches();
  const { orders } = useApp();
  return useCallback((orderNo: string) => {
    if (branchId === "all") return true;
    const branch = branches.find((candidate) => candidate.id === branchId);
    if (!branch) return true;
    if (orders.some((order) => order.id === orderNo)) return true;
    const code = (branch.code ?? "").trim().toUpperCase();
    return Boolean(code) && orderNo.trim().toUpperCase().startsWith(`${code}-`);
  }, [branchId, branches, orders]);
}
