import type { ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Lock, MessageCircle, Phone } from "lucide-react";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { Panel } from "@/components/panel/widgets";
import { AddEmail } from "@/components/site/AddEmail";
import { accountNav } from "@/lib/account-nav";
import { useApp } from "@/lib/store";
import { useSiteDetails } from "@/lib/site-details";
import { telHref } from "@/lib/site-details-rules";
import { useZohoContactNumbers } from "@/hooks/use-zoho-contact-numbers";

export const Route = createFileRoute("/account/profile")({
  head: () => ({
    meta: [
      { title: "My Profile | Shami Business Ventures" },
      { name: "description", content: "Your name, email and phone number on your Shami account." },
      { property: "og:title", content: "My Profile | Shami" },
      { property: "og:description", content: "Manage your personal account details." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AccountProfile,
});

/*
 * Read-only (client, 19 Dec 2026: "we shouldn't allow users to edit email / phone / customer id. Let them reach out to
 * support. Disable edits for all PII details"): the name, email and phone are what orders, invoices and Zoho go by, so
 * the office changes them (Admin › Customers). The database keeps them too (profile_details_locked).
 * One exception (client, 24 Dec 2026: "allow to add email if they skipped it during signup. Add email -> verify -> then it
 * becomes read only"): an account with no email can add one, once, after a code sent to it is entered.
 */
function AccountProfile() {
  const { user } = useApp();
  const { phone: carePhone } = useSiteDetails();
  // The customer number Zoho gave this account, when it has one.
  const customerNumber = useZohoContactNumbers(user?.id).customers.get(user?.id ?? "");

  return (
    <PanelLayout items={accountNav} tone="customer" title="My Profile" subtitle="Your personal account details">
      <Panel title="Personal Information">
        <dl className="divide-y divide-border">
          <Detail label="Full name" value={user?.name} />
          <Detail label="Email" value={user?.email}>{user && !user.guest && !user.email?.trim() && <AddEmail />}</Detail>
          <Detail label="Phone" value={user?.phone} />
          <Detail label="Account type" value="Retail & Bulk Buyer" words />
          {customerNumber && <Detail label="Customer No." value={customerNumber} note="Your number in our accounts. It is printed on your invoices." />}
        </dl>
        <div className="mt-4 rounded-lg border border-gold/40 bg-ivory p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-navy"><Lock className="h-4 w-4 shrink-0 text-gold" aria-hidden /> Need to change these?</p>
          <p className="mt-1 text-sm text-slate">For your safety, only our office can change them. Chat with us or call.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link to="/account/chat" className="inline-flex h-10 items-center gap-2 rounded-md bg-navy px-4 text-sm font-semibold text-white hover:bg-midnight">
              <MessageCircle className="h-4 w-4" aria-hidden /> Chat with us
            </Link>
            {carePhone && (
              <a href={telHref(carePhone)} className="inline-flex h-10 items-center gap-2 rounded-md border border-navy px-4 text-sm font-semibold text-navy hover:bg-navy hover:text-white">
                <Phone className="h-4 w-4" aria-hidden /> Call us
              </a>
            )}
          </div>
        </div>
      </Panel>
    </PanelLayout>
  );
}

/** `words`: our own text, which the language switch may translate; the customer's details never are. */
function Detail({ label, value, note, words, children }: { label: string; value?: string | undefined; note?: string; words?: boolean; children?: ReactNode }) {
  return (
    <div className="py-3 first:pt-0 sm:grid sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-xs font-semibold text-slate sm:text-sm">{label}</dt>
      <dd className="mt-0.5 min-w-0 sm:mt-0">
        {value?.trim()
          ? <span className="text-sm font-semibold break-words text-navy" {...(words ? {} : { "data-no-translate": "" })}>{value}</span>
          : <span className="text-sm text-slate">Not added</span>}
        {children}
        {note && <p className="mt-0.5 text-xs text-slate">{note}</p>}
      </dd>
    </div>
  );
}
