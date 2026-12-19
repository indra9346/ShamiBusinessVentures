import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLiveAdBanners, type AdBanner } from "@/lib/ad-banners";
import { isDarkColour, sideTileIndex, sliderBanners } from "@/lib/ad-banner-rules";
import { useFestiveTheme } from "@/lib/festive";
import { DiwaliBackdrop, DiwaliLanterns, DiwaliToran, SideGarlands } from "@/components/site/DiwaliDecor";
import { cn } from "@/lib/utils";
import { responsiveImage, showOriginalImage } from "@/lib/image-url";
import { afterPageLoad } from "@/lib/storefront-snapshot";
import { BrandLogo } from "@/components/brand/Logo";

/*
 * The home page's advertising band (offers, hot deals, new products, festival banners, promo
 * videos), managed in Admin > Ad Banners. A large sliding banner with swipe and auto-play, and the
 * category strip on a frosted card in front of the band. On computers the small banners take turns in a column beside
 * the big one; on phones and tablets they are further slides of the same slider, so the page has one banner, not two
 * rows of them (client, 19 Dec 2026). With no live banners only the category strip shows, as before.
 */

const SLIDE_MS = 3500;
const VIDEO_MAX_MS = 12000;
/** The desktop side column: each of its two places changes every this long (the second half a turn later). */
const SIDE_TURN_MS = 3000;

/** A video shows once it is past its opening frames: most clips fade in from black, which looked like a broken banner. */
const VIDEO_READY_SECONDS = 0.4;

/** Whether a media query matches; `initial` is what the server and the browser's first render assume. */
function useMediaQuery(media: string, initial = false) {
  const [matches, setMatches] = useState(initial);
  useEffect(() => {
    const query = window.matchMedia?.(media);
    if (!query) return;
    setMatches(query.matches);
    const onChange = () => setMatches(query.matches);
    query.addEventListener?.("change", onChange);
    return () => query.removeEventListener?.("change", onChange);
  }, [media]);
  return matches;
}

function usePrefersReducedMotion() {
  return useMediaQuery("(prefers-reduced-motion: reduce)");
}

/** Opens a banner's link: pages on this site without a reload, other sites in a new tab. */
function BannerLink({ banner, className, children, tabIndex }: { banner: AdBanner; className?: string; children: ReactNode; tabIndex?: number | undefined }) {
  const navigate = useNavigate();
  const link = banner.linkUrl;
  if (!link) return <div className={className}>{children}</div>;
  const internal = link.startsWith("/");
  return (
    <a
      href={link}
      tabIndex={tabIndex}
      target={internal ? undefined : "_blank"}
      rel={internal ? undefined : "noopener noreferrer"}
      aria-label={banner.title || banner.ctaLabel || "Offer"}
      onClick={(event) => {
        if (!internal || event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        void navigate({ href: link });
      }}
      className={className}
    >
      {children}
    </a>
  );
}

/** A phone version of a video banner, when the admin uploaded one (a video, not a picture). */
function phoneVideoOf(banner: AdBanner) {
  const url = banner.mobileMediaUrl;
  if (banner.mediaKind !== "video" || !url) return null;
  return /^data:image\//.test(url) || /\.(jpe?g|png|webp|gif|avif)([?#]|$)/i.test(url) ? null : url;
}

/** How wide a banner shows: the big slide, or a tile beside it (desktop). */
const MAIN_SIZES = "(min-width: 1280px) 840px, (min-width: 1024px) 66vw, 100vw";
const TILE_SIZES = "(min-width: 1280px) 420px, (min-width: 1024px) 33vw, (min-width: 640px) 32vw, 46vw";
const BANNER_WIDTHS = [480, 800, 1200, 1600];

/** False until the page has loaded (its first pictures included), or at most 2.5 s, then true. */
function usePageLoaded() {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const done = () => setLoaded(true);
    const cancel = afterPageLoad(done);
    // On a slow connection the page's "load" can take long; the banners should not wait for all of it.
    const timer = window.setTimeout(done, 2500);
    return () => { cancel(); window.clearTimeout(timer); };
  }, []);
  return loaded;
}

/**
 * `later`: a slide not on screen yet, whose picture can wait until the page has loaded, so the
 * first slide and the product pictures get the connection first. Videos always wait for that too
 * (except a video first slide).
 */
function BannerMedia({ banner, active, eager, soon = false, later = false, onVideoEnd, kenBurns, sizes, width, height, className }: {
  banner: AdBanner; active: boolean; eager: boolean; soon?: boolean; later?: boolean; onVideoEnd?: (() => void) | undefined; kenBurns: boolean; sizes: string;
  width: number; height: number; className?: string | undefined;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const pageLoaded = usePageLoaded();
  // The screen size is known in the browser only: a video gets its file once the page is running (the
  // server-rendered page has none), so a phone never starts downloading the large desktop video.
  const [phone, setPhone] = useState<boolean | null>(null);
  useEffect(() => setPhone(!!window.matchMedia?.("(max-width: 639px)").matches), []);
  // 3 Dec 2026 (client: home page over 5 MB): a video downloads only once its slide or tile is first shown, or is the
  // next one to come (`soon`), so it plays the moment its turn comes; never for a slide still waiting its turn.
  const [shownOnce, setShownOnce] = useState(active || eager);
  useEffect(() => { if (active || soon) setShownOnce(true); }, [active, soon]);
  // The video's picture is on screen. Until then its banner colour and the logo show, never a black box.
  const [playing, setPlaying] = useState(false);
  const endRef = useRef(onVideoEnd);
  endRef.current = onVideoEnd;
  const videoSrc = banner.mediaKind !== "video" || phone === null || !(eager || pageLoaded) || !shownOnce
    ? undefined
    : (phone && phoneVideoOf(banner)) || banner.mediaUrl;
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !videoSrc) return;
    if (!active) {
      video.pause();
      return;
    }
    let stopped = false;
    let timer = 0;
    setPlaying(false);
    video.currentTime = 0;
    // A phone in battery saver may refuse to play: the logo stays for one picture's time, then the next slide comes.
    void video.play().catch(() => {
      if (!stopped) timer = window.setTimeout(() => endRef.current?.(), SLIDE_MS);
    });
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [active, videoSrc]);
  const fitClass = cn(banner.fit === "contain" ? "object-contain" : "object-cover", className);
  if (banner.mediaKind === "video") {
    return (
      <span className="relative block h-full w-full">
        <span aria-hidden className={cn("absolute inset-0 grid place-items-center transition-opacity duration-300", playing && "opacity-0")}>
          <BrandLogo shape="wide" onDark={isDarkColour(banner.background)} className="h-auto w-2/5 max-w-56" sizes="224px" />
        </span>
        <video
          ref={videoRef}
          src={videoSrc}
          muted
          playsInline
          disablePictureInPicture
          preload={eager || active || soon ? "auto" : "none"}
          onTimeUpdate={(event) => { if (!playing && event.currentTarget.currentTime >= VIDEO_READY_SECONDS) setPlaying(true); }}
          onEnded={(event) => {
            if (onVideoEnd) return onVideoEnd();
            // Played again from past its opening frames, so a lone video does not blink black at every turn.
            event.currentTarget.currentTime = VIDEO_READY_SECONDS;
            void event.currentTarget.play().catch(() => undefined);
          }}
          aria-label={banner.title || "Offer video"}
          width={width}
          height={height}
          className={cn("relative h-full w-full transition-opacity duration-300", playing ? "opacity-100" : "opacity-0", fitClass)}
        />
      </span>
    );
  }
  const waiting = later && !pageLoaded;
  const image = (
    <img
      {...(waiting ? {} : responsiveImage(banner.mediaUrl, BANNER_WIDTHS, sizes, 80))}
      alt={banner.title || banner.subtitle || "Grain Bazar offer"}
      width={width}
      height={height}
      // Slides and tiles sit off-screen sideways, where lazy loading never starts; the first
      // slide comes first, the rest once the page has loaded, well before they move in.
      loading="eager"
      fetchPriority={eager ? "high" : "low"}
      decoding="async"
      draggable={false}
      onError={showOriginalImage}
      className={cn("h-full w-full select-none", fitClass, kenBurns && active && banner.fit === "cover" && "animate-ad-kenburns")}
    />
  );
  if (!banner.mobileMediaUrl || waiting) return image;
  const phoneImage = responsiveImage(banner.mobileMediaUrl, BANNER_WIDTHS, sizes, 80);
  return (
    <picture className="block h-full w-full">
      <source media="(max-width: 639px)" srcSet={phoneImage.srcSet ?? phoneImage.src} sizes={phoneImage.sizes} />
      {image}
    </picture>
  );
}

function BannerCaption({ banner, large }: { banner: AdBanner; large?: boolean }) {
  if (!banner.title && !banner.subtitle && !banner.ctaLabel) return null;
  return (
    <div className="pointer-events-none absolute inset-0 flex items-end bg-gradient-to-t from-black/55 via-black/10 to-transparent">
      <div className={cn("max-w-[85%] text-white", large ? "p-4 sm:p-7" : "p-3")}>
        {banner.title && (
          <p className={cn("font-bold leading-tight drop-shadow", large ? "text-lg sm:text-3xl" : "text-sm sm:text-base")}>{banner.title}</p>
        )}
        {banner.subtitle && (
          <p className={cn("mt-1 line-clamp-2 text-white/90 drop-shadow", large ? "text-xs sm:text-base" : "text-[11px] sm:text-xs")}>{banner.subtitle}</p>
        )}
        {banner.ctaLabel && banner.linkUrl && (
          <span className={cn("mt-2 inline-flex items-center rounded-full bg-gold font-bold text-midnight shadow", large ? "px-4 py-1.5 text-xs sm:text-sm" : "px-3 py-1 text-[11px]")}>
            {banner.ctaLabel}
          </span>
        )}
      </div>
    </div>
  );
}

/** `small`: the ids of the small (16:9) banners, shown whole on a tablet's wide slider rather than cut. */
function MainCarousel({ banners, small }: { banners: AdBanner[]; small: ReadonlySet<string> }) {
  const reducedMotion = usePrefersReducedMotion();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const count = banners.length;
  const current = banners[index % count];
  const go = useCallback((next: number) => setIndex(((next % count) + count) % count), [count]);

  // Auto-advance: pictures after a few seconds, videos when they end (or at most 20 s).
  useEffect(() => {
    if (count < 2 || paused || reducedMotion) return;
    const wait = current?.mediaKind === "video" ? VIDEO_MAX_MS : SLIDE_MS;
    const timer = window.setTimeout(() => go(index + 1), wait);
    return () => window.clearTimeout(timer);
  }, [index, count, paused, reducedMotion, current?.mediaKind, go]);

  useEffect(() => { if (index >= count) setIndex(0); }, [count, index]);

  // Swipe on touch screens.
  const start = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (event: React.PointerEvent) => { start.current = { x: event.clientX, y: event.clientY }; };
  const onPointerUp = (event: React.PointerEvent) => {
    const from = start.current;
    start.current = null;
    if (!from) return;
    const dx = event.clientX - from.x;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(event.clientY - from.y)) go(index + (dx < 0 ? 1 : -1));
  };

  return (
    <div
      // touch-pan-y: without it the browser claims every finger for scrolling and the swipe never arrives.
      className="group/ad relative h-full touch-pan-y touch-pinch-zoom overflow-hidden rounded-2xl shadow-elevated ring-1 ring-black/5"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={() => { start.current = null; }}
      aria-roledescription="carousel"
      aria-label="Offers"
    >
      <div
        className="flex h-full w-full transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
        style={{ transform: `translateX(-${(index % count) * 100}%)` }}
      >
        {banners.map((banner, i) => (
          <div
            key={banner.id}
            className="relative h-full w-full shrink-0 overflow-hidden"
            style={{ backgroundColor: banner.background }}
            aria-hidden={i !== index}
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${count}`}
          >
            <BannerLink banner={banner} className="block h-full w-full" tabIndex={i === index ? 0 : -1}>
              <BannerMedia
                banner={banner}
                active={i === index}
                eager={i === 0}
                soon={i === (index + 1) % count}
                later={i !== 0 && i !== index}
                className={small.has(banner.id) ? "sm:max-lg:object-contain" : undefined}
                kenBurns={!reducedMotion && !small.has(banner.id)}
                sizes={MAIN_SIZES}
                width={1600}
                height={686}
                onVideoEnd={count > 1 ? () => go(i + 1) : undefined}
              />
              <BannerCaption banner={banner} large />
            </BannerLink>
          </div>
        ))}
      </div>

      {count > 1 && (
        <>
          <button
            type="button"
            onClick={() => go(index - 1)}
            aria-label="Previous offer"
            className="absolute left-2 top-1/2 hidden h-10 w-10 -translate-y-1/2 place-items-center rounded-full bg-white/85 text-navy shadow-md opacity-0 transition-opacity hover:bg-white group-hover/ad:opacity-100 sm:grid"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => go(index + 1)}
            aria-label="Next offer"
            className="absolute right-2 top-1/2 hidden h-10 w-10 -translate-y-1/2 place-items-center rounded-full bg-white/85 text-navy shadow-md opacity-0 transition-opacity hover:bg-white group-hover/ad:opacity-100 sm:grid"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
          {/* Story-style progress: the current bar fills while its slide shows. */}
          <div className="absolute inset-x-0 top-0 flex gap-1 p-2 sm:p-3">
            {banners.map((banner, i) => (
              <button
                key={banner.id}
                type="button"
                onClick={() => go(i)}
                aria-label={`Show offer ${i + 1}`}
                aria-current={i === index}
                className="h-1 flex-1 overflow-hidden rounded-full bg-white/40"
              >
                <span
                  key={i === index ? `on-${index}-${paused}` : "off"}
                  className={cn(
                    "block h-full rounded-full bg-white",
                    i < index ? "w-full" : i === index && !paused && !reducedMotion ? "animate-ad-progress" : i === index ? "w-full" : "w-0",
                  )}
                  style={i === index && !paused && !reducedMotion
                    ? { animationDuration: `${banner.mediaKind === "video" ? VIDEO_MAX_MS : SLIDE_MS}ms` }
                    : undefined}
                />
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * `copy`: a tile faded out in the desktop column, skipped by the keyboard and screen readers. `active`: its video plays
 * (a faded-out tile's video waits).
 */
function SideTile({ banner, className, copy, active = true }: { banner: AdBanner; className?: string; copy?: boolean; active?: boolean }) {
  return (
    <div
      className={cn("relative overflow-hidden rounded-xl shadow-card ring-1 ring-black/5", className)}
      style={{ backgroundColor: banner.background }}
      aria-hidden={copy || undefined}
      // A tap still opens a copy's link, but focus must not land inside something hidden from screen readers.
      onMouseDown={copy ? (event) => event.preventDefault() : undefined}
    >
      <BannerLink banner={banner} className="block h-full w-full" tabIndex={copy ? -1 : undefined}>
        <BannerMedia banner={banner} active={active} eager={false} kenBurns={false} sizes={TILE_SIZES} width={800} height={450} />
        <BannerCaption banner={banner} />
      </BannerLink>
    </div>
  );
}

/**
 * Desktop: up to two tiles stacked beside the big banner, taking turns when there are more. Each place keeps every
 * tile mounted and cross-fades to the next one (3 Dec 2026: rebuilding the tile at each turn made the column flicker
 * while the new picture or video loaded). The two places change a moment apart, so only one moves at a time.
 */
function SideColumn({ banners }: { banners: AdBanner[] }) {
  const reducedMotion = usePrefersReducedMotion();
  // Below desktop width the column is hidden: it would keep rebuilding its tiles and playing their videos unseen.
  const shows = useMediaQuery("(min-width: 1024px)", true);
  const [turn, setTurn] = useState(0);
  const count = banners.length;
  useEffect(() => {
    if (!shows || count <= 2 || reducedMotion) return;
    const timer = window.setInterval(() => setTurn((t) => t + 1), SIDE_TURN_MS);
    return () => window.clearInterval(timer);
  }, [shows, count, reducedMotion]);
  if (!shows) return null;
  if (count <= 2) {
    return (
      <div className="hidden h-full min-h-0 flex-col gap-3 lg:flex">
        {banners.map((banner) => <SideTile key={banner.id} banner={banner} className="min-h-0 flex-1" />)}
      </div>
    );
  }
  return (
    <div className="hidden h-full min-h-0 flex-col gap-3 lg:flex">
      {[0, 1].map((place) => {
        const showing = sideTileIndex(turn, place, count);
        return (
          <div key={place} className="relative min-h-0 flex-1">
            {banners.map((banner, i) => (
              <SideTile
                key={banner.id}
                banner={banner}
                copy={i !== showing}
                active={i === showing}
                className={cn(
                  "absolute inset-0 transition-opacity duration-700 ease-in-out motion-reduce:transition-none",
                  i === showing ? "opacity-100" : "pointer-events-none opacity-0",
                )}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** A soft placeholder the size of the big banner, so the band holds its place until the banners arrive. */
function BandPlaceholder() {
  return <div aria-hidden className="h-full w-full animate-pulse rounded-2xl bg-white/45 ring-1 ring-black/5" />;
}

/** `between`: a slim row under the banner, above the category strip (the home page's "How to order and pay"). */
export function AdShowcase({ between, children }: { between?: ReactNode; children?: ReactNode }) {
  const { main, side, ready } = useLiveAdBanners();
  const festive = useFestiveTheme();
  // The server cannot know the screen: it sends the big banners, and a phone adds the small ones to them.
  const wide = useMediaQuery("(min-width: 1024px)", true);
  const hasAds = main.length > 0 || side.length > 0;
  // Only once the list is known to be empty does the band go away (just the category strip then).
  if (!hasAds && ready) return <>{between && <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6">{between}</div>}{children}</>;
  // Until then (the server render and the first paint) the band keeps its place with placeholders the
  // size of the banners, so the page does not jump down when they arrive.
  const pending = !hasAds;
  const slides = sliderBanners(main, side, wide);
  const tiles = main.length > 0 ? side : [];
  const withTiles = tiles.length > 0 || pending;
  return (
    <section className="relative isolate overflow-hidden">
      {/* Soft moving brand-coloured backdrop behind the banners and the category strip. */}
      {/* (twice the band's size and slid, so the browser moves it without repainting; still while the festival backdrop covers it) */}
      <div aria-hidden className={cn("absolute left-0 top-0 -z-10 h-[200%] w-[200%] bg-gradient-to-br from-[#e9f2ec] via-[#fbf5e6] to-[#eef4ef] motion-reduce:animate-none", !festive.on && "animate-ad-backdrop")} />
      <div aria-hidden className="absolute -left-24 -top-24 -z-10 h-72 w-72 rounded-full bg-gold/20 blur-3xl" />
      <div aria-hidden className="absolute -bottom-24 -right-16 -z-10 h-72 w-72 rounded-full bg-emerald-700/10 blur-3xl" />
      {/* Festival dates: warm Deepavali light and a marigold toran hanging in the band's top padding. */}
      {festive.on && <><DiwaliBackdrop /><DiwaliLanterns place="sides" /><DiwaliToran /></>}

      <div className="mx-auto max-w-7xl px-4 pt-3 sm:px-6 sm:pt-5">
        {/* grid-cols-1 (a column that may not grow): without it the slides, side by side, stretched the banner to four
            screens wide until the page settled, and on phones the page jumped. */}
        <div className={cn("relative grid grid-cols-1 gap-3", withTiles && "lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]")}>
          {festive.on && <SideGarlands />}
          <div className="aspect-[16/9] sm:aspect-[21/9] lg:aspect-auto lg:h-[min(23rem,32vw)]">
            {pending ? <BandPlaceholder /> : <MainCarousel banners={slides} small={new Set(tiles.map((tile) => tile.id))} />}
          </div>
          {pending && (
            <div aria-hidden className="hidden h-[min(23rem,32vw)] flex-col gap-3 lg:flex">
              <div className="min-h-0 flex-1 animate-pulse rounded-xl bg-white/45" />
              <div className="min-h-0 flex-1 animate-pulse rounded-xl bg-white/45" />
            </div>
          )}
          {tiles.length > 0 && <div className="hidden lg:block lg:h-[min(23rem,32vw)]"><SideColumn banners={tiles} /></div>}
        </div>
        {between && <div className="pt-3">{between}</div>}
      </div>

      {/* The category strip on a frosted card in front of the band. */}
      {children && (
        <div className="mx-auto max-w-7xl px-4 pb-1 pt-3 sm:px-6">
          <div className="overflow-hidden rounded-2xl border border-white/70 bg-white/75 shadow-card backdrop-blur-md [&>nav]:border-0 [&>nav]:bg-transparent [&>nav]:shadow-none">{children}</div>
        </div>
      )}
    </section>
  );
}
