import { useEffect, useRef, useState, type HTMLAttributes, type PointerEvent } from "react";
import { cn } from "@/lib/utils";

/*
 * A sideways-scrolling box with a thin bar under it on phones (29 Dec 2026, reviewer: "enable thin horizontal scrolling
 * for the Recent Orders"). A phone hides its own scrollbar until a finger moves it, so a wide table looked cut off.
 * The bar can be dragged; computers keep the browser's own thin scrollbar.
 */
export function ThinScroll({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const box = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState<{ width: number; left: number } | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const hidden = el.scrollWidth - el.clientWidth;
      if (hidden < 2) { setBar(null); return; }
      const width = Math.max(18, (el.clientWidth / el.scrollWidth) * 100);
      setBar({ width, left: (el.scrollLeft / hidden) * (100 - width) });
    };
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const sizes = new ResizeObserver(measure);
    sizes.observe(el);
    if (el.firstElementChild) sizes.observe(el.firstElementChild);
    return () => { el.removeEventListener("scroll", measure); sizes.disconnect(); };
  }, []);

  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const el = box.current, line = track.current;
    if (!el || !line || !bar || (event.type === "pointermove" && event.buttons !== 1)) return;
    if (event.type === "pointerdown") event.currentTarget.setPointerCapture(event.pointerId);
    const { left, width } = line.getBoundingClientRect();
    const at = ((event.clientX - left) / width) * 100 - bar.width / 2;
    el.scrollLeft = (Math.min(Math.max(at / (100 - bar.width), 0), 1)) * (el.scrollWidth - el.clientWidth);
  };

  return (
    <>
      <div ref={box} className={cn("overflow-x-auto", className)} {...rest}>{children}</div>
      {bar && (
        <div aria-hidden="true" data-thin-scroll="" onPointerDown={drag} onPointerMove={drag} className="touch-none py-2 sm:hidden">
          <div ref={track} className="relative h-1 rounded-full bg-border">
            <div className="absolute inset-y-0 rounded-full bg-navy/60" style={{ width: `${bar.width}%`, left: `${bar.left}%` }} />
          </div>
        </div>
      )}
    </>
  );
}
