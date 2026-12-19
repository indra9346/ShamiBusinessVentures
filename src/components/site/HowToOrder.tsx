import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Phone, PlayCircle } from "lucide-react";
import { Panel } from "@/components/panel/widgets";
import { useLanguage } from "@/lib/i18n";
import { HOW_TO_ORDER_STEPS, tutorialVideo, type TutorialLanguage } from "@/lib/tutorial-video";

/*
 * The "How to order and pay" video and its steps (13 Nov 2026), shown at /how-to-order for everyone and under Account ›
 * How to order. The video follows the site language and can be switched here without changing the site's language.
 */
export function HowToOrderContent() {
  const { language } = useLanguage();
  const [videoLanguage, setVideoLanguage] = useState<TutorialLanguage>(language === "kn" ? "kn" : "en");
  // A customer who changes the site language here gets the video in that language too.
  useEffect(() => setVideoLanguage(language === "kn" ? "kn" : "en"), [language]);
  const video = tutorialVideo(videoLanguage);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] lg:items-start">
      <Panel id="how-to-order-video">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-navy">Video language</span>
          <div role="group" aria-label="Video language" className="inline-flex overflow-hidden rounded-md border border-gold/50">
            {(["en", "kn"] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                aria-pressed={videoLanguage === lang}
                onClick={() => setVideoLanguage(lang)}
                className={`px-3 py-1.5 text-sm font-semibold transition-colors ${
                  videoLanguage === lang ? "bg-navy text-white" : "bg-ivory text-navy hover:bg-gold/20"
                }`}
              >
                <span translate="no">{lang === "en" ? "English" : "ಕನ್ನಡ"}</span>
              </button>
            ))}
          </div>
        </div>
        <video
          key={video.src}
          controls
          playsInline
          preload="metadata"
          poster={video.poster}
          className="mx-auto aspect-[9/16] w-full max-w-[380px] rounded-lg bg-ivory shadow-card"
        >
          <source src={video.src} type="video/mp4" />
          Your browser can't play this video.
        </video>
        <a
          href={video.src}
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-navy underline"
        >
          <PlayCircle className="h-4 w-4" /> Open the video
        </a>
      </Panel>

      <Panel id="how-to-order-steps" title="The steps">
        <ol className="grid gap-3">
          {HOW_TO_ORDER_STEPS.map((step, i) => (
            <li key={step} className="flex gap-3 rounded-lg border border-gold/30 bg-ivory p-3">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-navy text-sm font-bold text-white">{i + 1}</span>
              <span className="text-sm leading-relaxed text-navy">{step}</span>
            </li>
          ))}
        </ol>
        <div className="mt-4 flex flex-col gap-2 rounded-lg border border-gold/40 bg-gold/10 p-4 sm:flex-row sm:items-center sm:justify-between">
          <span className="min-w-0">
            <span className="block font-bold text-navy">Need help?</span>
            <span className="block text-sm text-slate">Monday to Saturday, 9 am to 6 pm</span>
          </span>
          <a href="tel:+919845966288" className="inline-flex items-center gap-2 self-start rounded-md bg-navy px-4 py-2.5 text-sm font-semibold text-white hover:bg-midnight sm:self-auto">
            <Phone className="h-4 w-4" /> Call +91 98459 66288
          </a>
        </div>
        <Link to="/shop" className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-navy underline">
          Browse products
        </Link>
      </Panel>
    </div>
  );
}

/** Home page: one slim row under the banner that opens the video (client, 19 Dec 2026: "move this to home tab"). */
export function HowToOrderRow() {
  return (
    <Link
      to="/how-to-order"
      data-how-to-order=""
      className="flex items-center gap-3 rounded-xl border border-gold/40 bg-white px-3 py-2 shadow-card transition-colors hover:border-gold sm:px-4"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-navy text-gold">
        <PlayCircle className="h-5 w-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block text-sm font-bold text-navy">How to order and pay</span>
        <span className="mt-0.5 block text-xs text-slate">New here? Watch the short video.</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-navy" aria-hidden />
    </Link>
  );
}
