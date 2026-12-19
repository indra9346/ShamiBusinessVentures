import { WhatsAppMark } from "@/components/site/WhatsAppMark";
import { useWhatsappGroup, whatsappInviteKind } from "@/lib/whatsapp-group";
import { cn } from "@/lib/utils";

/** "Join our WhatsApp group", for someone who just signed up for price updates. Nothing until the office saves the link. */
export function JoinWhatsappGroup({ className }: { className?: string }) {
  const link = useWhatsappGroup();
  const kind = whatsappInviteKind(link);
  if (!kind) return null;
  return (
    <div className={cn("rounded-lg border border-emerald-200 bg-emerald-50 p-3", className)} data-join-whatsapp={kind}>
      <a href={link} target="_blank" rel="noopener noreferrer" className="flex h-11 w-full items-center justify-center gap-2 rounded-md bg-[#128C7E] px-4 text-sm font-bold text-white transition-colors hover:bg-[#0e7468]">
        <WhatsAppMark className="h-5 w-5" /> {kind === "channel" ? "Follow our WhatsApp channel" : "Join our WhatsApp group"}
      </a>
      <p className="mt-2 text-center text-xs text-emerald-900">
        {kind === "channel" ? "Opens WhatsApp. Tap Follow there. Your number stays hidden." : "Opens WhatsApp. Tap Join there. Members of a group can see each other's number."}
      </p>
    </div>
  );
}
