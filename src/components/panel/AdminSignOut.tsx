import { useState } from "react";
import { toast } from "sonner";
import { LogOut } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { signOutAdminDevice, signOutAdminLogin, signOutWords, signedOutText, type SignOutTarget } from "@/lib/admin-devices";
import { cn } from "@/lib/utils";

/*
 * Sign out any admin device (client, 15 Dec 2026: "admin portal can have access to disconnect any device active account
 * accurately"). The database ends the sign-ins at once and refuses their tokens from that moment (migration
 * 20261215230000_admin_signout_email.sql); an admin page open there goes to the admin login within a minute, saying who
 * signed it out. The device stays allowed: Remove is what keeps it out.
 */

/** The button on a device or a login. */
export function SignOutButton({ label, onClick, disabled, className, ...rest }: {
  label: string; onClick: () => void; disabled?: boolean; className?: string; "data-signout-device"?: string; "data-signout-login"?: string;
}) {
  return (
    <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onClick}
      className={cn("h-auto min-h-8 whitespace-normal py-1.5 text-left text-danger", className)} {...rest}>
      <LogOut className="mr-1 h-3.5 w-3.5 shrink-0" /> {label}
    </Button>
  );
}

/** The confirm box naming the login, the device and its town. `onDone` loads the list again. */
export function SignOutConfirm({ target, onClose, onDone }: { target: SignOutTarget | null; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const words = target ? signOutWords(target) : null;
  const go = async (event: React.MouseEvent) => {
    event.preventDefault();
    if (!target) return;
    setBusy(true);
    try {
      const count = target.kind === "device" ? await signOutAdminDevice(target.id) : await signOutAdminLogin(target.userId);
      const title = target.kind === "device" ? `${target.device} is signed out`
        : target.me ? "Your other devices are signed out" : `${target.login} is signed out on every device`;
      toast.success(title, { description: signedOutText(count), duration: 10000 });
      onClose();
      onDone();
    } catch (cause) {
      toast.error("Could not sign out", { description: cause instanceof Error ? cause.message : undefined });
    } finally {
      setBusy(false);
    }
  };
  return (
    <AlertDialog open={Boolean(target)} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <AlertDialogContent className="max-w-[calc(100vw-2rem)] rounded-lg sm:max-w-lg" data-signout-dialog="">
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words">{words?.title}</AlertDialogTitle>
          <AlertDialogDescription className="break-words leading-relaxed">{words?.body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={busy} onClick={(event) => void go(event)} className="bg-danger text-white hover:bg-danger/90" data-signout-confirm="">
            {busy ? "Signing out…" : words?.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
