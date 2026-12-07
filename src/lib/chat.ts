// In-app chat (owner, 7 Dec 2026: "Chat Box option in app"): customers, guests, channel partners and godown staff chat
// with head office inside the website and the phone app. The database (chat_send, chat_office_reply) decides who is
// writing and keeps the limits; these are the same rules for the page, with no app imports (tests use them as is).

export const CHAT_MAX = 1000;

export type ChatWho = "customer" | "guest" | "partner" | "staff";
export type ChatThread = {
  id: string; user_id: string; who: ChatWho; name: string; phone: string; branch_id: string | null;
  last_message: string; last_from: "user" | "office"; last_message_at: string; user_unread: number; office_unread: number; created_at: string;
};
export type ChatMessage = { id: number; thread_id: string; sender: "user" | "office"; sender_id: string | null; sender_name: string; body: string; created_at: string };

/** Why this message can't be sent, or "". */
export function chatProblem(body: string) {
  const text = body.trim();
  if (!text) return "Type a message";
  if (text.length > CHAT_MAX) return `A message can have at most ${CHAT_MAX} characters`;
  return "";
}

export const CHAT_WHO_LABEL: Record<ChatWho, string> = {
  customer: "Customer", guest: "Guest (no login)", partner: "Channel partner", staff: "Godown staff",
};

const IST = 330 * 60_000;
const istDay = (ms: number) => Math.floor((ms + IST) / 86_400_000);

/** "10:42 am" today, "Yesterday 10:42 am", else "5 Dec, 10:42 am" (India time). */
export function chatTime(iso: string, now = Date.now()) {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const time = new Date(at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).toLowerCase();
  const days = istDay(now) - istDay(at);
  if (days === 0) return time;
  if (days === 1) return `Yesterday ${time}`;
  const day = new Date(at).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  return `${day}, ${time}`;
}

/** Messages from a reload and from live updates together: each once, oldest first. */
export function mergeMessages(current: readonly ChatMessage[], incoming: readonly ChatMessage[]) {
  const byId = new Map<number, ChatMessage>();
  for (const message of [...current, ...incoming]) byId.set(Number(message.id), { ...message, id: Number(message.id) });
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

/** Head office's list: waiting answers first, then the newest. */
export function sortThreads(threads: readonly ChatThread[]) {
  return [...threads].sort((a, b) => (b.office_unread > 0 ? 1 : 0) - (a.office_unread > 0 ? 1 : 0) || Date.parse(b.last_message_at) - Date.parse(a.last_message_at));
}

/** How many conversations wait for head office. */
export function waitingCount(threads: readonly Pick<ChatThread, "office_unread">[]) {
  return threads.filter((thread) => thread.office_unread > 0).length;
}

/** Search head office's list by name, phone or the last message. */
export function threadMatches(thread: Pick<ChatThread, "name" | "phone" | "last_message">, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const digits = q.replace(/\D/g, "");
  return thread.name.toLowerCase().includes(q) || thread.last_message.toLowerCase().includes(q) || (digits.length >= 3 && thread.phone.replace(/\D/g, "").includes(digits));
}
