import { useEffect, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { BrandLogo } from "@/components/brand/Logo";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { openedAsApp, reportAppInstall } from "@/lib/app-install";
import { INSTALL_DISMISSED_KEY, showsInstallOffer } from "@/lib/pwa";
import { useApp } from "@/lib/store";

type InstallPrompt = Event & { prompt: () => Promise<void> };

/**
 * Shown only when the phone's browser says the shop can be installed: a small window over a dimmed page with Install and
 * Close (29 Dec 2026, reviewer: "Dim the background and make it as a small model with install and close buttons").
 * Closing it is remembered on this device. It waits while another window (the PIN code one, say) is open.
 * It also counts installs (src/lib/app-install.ts).
 */
export function PwaInstallBanner() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const { user } = useApp();
  const userId = user && !user.guest ? user.id ?? user.email ?? user.phone ?? "" : "";
  const [offer, setOffer] = useState<InstallPrompt | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onOffer = (event: Event) => {
      // Always stop the browser's own mini bar: the offer below is the one customers see, and only on browsing pages.
      event.preventDefault();
      try {
        if (window.localStorage.getItem(INSTALL_DISMISSED_KEY) === "1") return;
      } catch {
        /* storage blocked: still offer */
      }
      setOffer(event as InstallPrompt);
    };
    window.addEventListener("beforeinstallprompt", onOffer);
    return () => window.removeEventListener("beforeinstallprompt", onOffer);
  }, []);

  useEffect(() => {
    const onInstalled = () => { setOffer(null); void reportAppInstall("installed", userId); };
    window.addEventListener("appinstalled", onInstalled);
    // Signing in inside the app links it to the account.
    if (openedAsApp()) void reportAppInstall("opened", userId);
    return () => window.removeEventListener("appinstalled", onInstalled);
  }, [userId]);

  const browsing = showsInstallOffer(pathname);
  useEffect(() => {
    if (!offer || !browsing) { setOpen(false); return; }
    // Let the page show first, and never cover another open window.
    const timer = window.setInterval(() => {
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      window.clearInterval(timer);
      setOpen(true);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [offer, browsing]);

  if (!offer) return null;

  const close = () => {
    try {
      window.localStorage.setItem(INSTALL_DISMISSED_KEY, "1");
    } catch {
      /* storage blocked: it simply asks again on the next visit */
    }
    setOffer(null);
  };

  return (
    <Dialog open={open && browsing} onOpenChange={(next) => { if (!next) close(); }}>
      <DialogContent data-install-offer="" className="max-w-[20rem] gap-0 rounded-2xl p-6 text-center">
        <BrandLogo shape="mark" className="mx-auto h-16 w-16" sizes="64px" />
        <DialogTitle className="mt-4 text-lg font-bold text-navy">Install the Grain Bazar app</DialogTitle>
        <DialogDescription className="mt-2 text-sm leading-relaxed text-slate">Open the shop from your home screen for quicker shopping.</DialogDescription>
        <div className="mt-5 grid grid-cols-2 gap-2.5">
          <button type="button" onClick={close} className="h-11 rounded-md border border-border text-sm font-semibold text-navy hover:border-gold">Close</button>
          <button
            type="button"
            onClick={() => {
              const chosen = offer;
              setOffer(null);
              void chosen.prompt().catch(() => undefined);
            }}
            className="inline-flex h-11 items-center justify-center gap-1.5 rounded-md bg-navy text-sm font-bold text-white hover:bg-midnight"
          >
            <Download className="h-4 w-4" aria-hidden /> Install
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
