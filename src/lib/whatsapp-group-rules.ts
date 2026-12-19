/*
 * What counts as a WhatsApp invite link: a group (chat.whatsapp.com/...) or a channel (whatsapp.com/channel/...).
 * Anything else is refused, so a wrong paste never sends customers to another site.
 */
export function whatsappInviteLink(typed: string): string | null {
  // WhatsApp's "Share link" copies a sentence with the link in it.
  const found = typed.match(/(?:^|[^A-Za-z0-9._/-])(?:https?:\/\/)?(?:www\.)?((?:chat\.whatsapp\.com\/(?:invite\/)?|whatsapp\.com\/channel\/)[A-Za-z0-9_-]{10,64})(?![A-Za-z0-9_-])/i);
  return found ? `https://${found[1]!.replace(/^[^/]+/, (host) => host.toLowerCase())}` : null;
}

export function whatsappInviteKind(link: string): "group" | "channel" | null {
  if (link.startsWith("https://chat.whatsapp.com/")) return "group";
  return link.startsWith("https://whatsapp.com/channel/") ? "channel" : null;
}
