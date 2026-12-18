import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { responsiveImage } from "@/lib/image-url";
import { imageAtScroll, stepImage } from "@/lib/product-images";
import { cn } from "@/lib/utils";

/**
 * A product card's pictures (client, 18 Dec 2026: "Have a image carousel here as well. Same as when I click a product"):
 * swipe, arrows and dots when the product has more than one, the single picture as before when it has one. A tap opens
 * the product. Only the first picture loads with the page; the next ones are fetched when the card is on screen or is
 * touched, so a long list of products stays light.
 */
export function CardPictures({ productId, images, alt, sizes, onImageError, className }: {
  productId: string;
  /** All pictures, the main one first (at least one). */
  images: string[];
  alt: string;
  sizes: string;
  /** For a picture that fails to load (puts a fallback in its place). */
  onImageError: (event: SyntheticEvent<HTMLImageElement>) => void;
  /** The shape of the picture box. */
  className: string;
}) {
  const count = images.length;
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  /** Pictures up to this one may load. */
  const [reach, setReach] = useState(0);
  const current = stepImage(active, 0, Math.max(1, count));

  useEffect(() => {
    const box = scroller.current;
    if (count <= 1 || !box || typeof IntersectionObserver === "undefined") return;
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setReach((value) => Math.max(value, 1));
      seen.disconnect();
    }, { threshold: 0.6 });
    seen.observe(box);
    return () => seen.disconnect();
  }, [count]);

  const picture = (src: string, index: number) => (
    <img
      {...responsiveImage(src, [256, 400, 640], sizes)}
      alt={index === 0 ? alt : `${alt}, picture ${index + 1}`}
      loading="lazy"
      width={400}
      height={320}
      onError={onImageError}
      decoding="async"
      draggable={false}
      // The picture fills its box edge to edge, no white border (client, 13 Dec 2026: "use fit image, no white
      // spaces/borders. First half should be just image").
      className="h-full w-full object-cover object-center transition-transform duration-300 group-hover:scale-[1.03]"
    />
  );

  if (count <= 1) {
    return (
      <Link to="/product/$id" params={{ id: productId }} className={cn("block", className)}>
        {picture(images[0] ?? "", 0)}
      </Link>
    );
  }

  const show = (index: number) => {
    const box = scroller.current;
    const next = stepImage(index, 0, count);
    setReach((value) => Math.max(value, next + 1));
    setActive(next);
    const calm = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    box?.scrollTo({ left: next * box.clientWidth, behavior: calm ? "auto" : "smooth" });
  };

  const arrow = (direction: -1 | 1) => {
    const Icon = direction < 0 ? ChevronLeft : ChevronRight;
    const none = direction < 0 ? current === 0 : current === count - 1;
    return (
      <button
        type="button"
        onClick={() => show(current + direction)}
        disabled={none}
        aria-label={direction < 0 ? "Previous picture" : "Next picture"}
        className={cn(
          "absolute top-1/2 grid h-11 w-8 -translate-y-1/2 place-items-center text-navy transition-opacity",
          direction < 0 ? "left-0" : "right-0",
          none && "pointer-events-none opacity-0",
        )}
      >
        <span className="grid h-6 w-6 place-items-center rounded-full bg-white/90 shadow-sm ring-1 ring-black/5">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      </button>
    );
  };

  return (
    <div className={cn("relative", className)} data-card-pictures={count}>
      <div
        ref={scroller}
        onPointerEnter={() => setReach((value) => Math.max(value, current + 1))}
        onTouchStart={() => setReach((value) => Math.max(value, current + 1))}
        onScroll={(event) => {
          const box = event.currentTarget;
          const shown = imageAtScroll(box.scrollLeft, box.clientWidth, count);
          setActive(shown);
          setReach((value) => Math.max(value, shown + 1));
        }}
        role="group"
        aria-roledescription="carousel"
        aria-label={`${alt}: pictures`}
        className="scrollbar-none flex h-full w-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain"
      >
        {images.map((src, index) => (
          <Link
            key={src}
            to="/product/$id"
            params={{ id: productId }}
            tabIndex={index === current ? undefined : -1}
            aria-hidden={index !== current}
            draggable={false}
            className="block h-full w-full shrink-0 snap-center snap-always overflow-hidden bg-ivory"
          >
            {index <= reach ? picture(src, index) : null}
          </Link>
        ))}
      </div>
      {arrow(-1)}
      {arrow(1)}
      <span className="pointer-events-none absolute inset-x-0 bottom-1.5 flex justify-center gap-1" aria-hidden="true">
        {images.map((src, index) => (
          <span
            key={src}
            className={cn("h-1.5 rounded-full shadow-[0_0_2px_rgba(0,0,0,0.45)] transition-all", index === current ? "w-3.5 bg-gold" : "w-1.5 bg-white/90")}
          />
        ))}
      </span>
    </div>
  );
}
