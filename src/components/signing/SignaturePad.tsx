import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Eraser } from "lucide-react";
import { signatureLooksDrawn, type Stroke } from "@/lib/sign-documents";

export type SignaturePadHandle = {
  /** The signature as a PNG data URL, cropped to the ink, or null when nothing real is drawn. */
  toPng: () => string | null;
  clear: () => void;
};

const HEIGHT = 190;
const INK = "#16324f";

/**
 * A box to sign in with a finger, a stylus or the mouse (3 Dec 2026). The strokes are kept as points, so the picture
 * is redrawn sharp at any screen size, and the saved PNG is cropped to the ink with a small margin.
 */
export const SignaturePad = forwardRef<SignaturePadHandle, { onChange?: (drawn: boolean) => void; disabled?: boolean }>(function SignaturePad({ onChange, disabled = false }, ref) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokes = useRef<Stroke[]>([]);
  const drawing = useRef(false);
  const [drawn, setDrawn] = useState(false);

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(HEIGHT * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(HEIGHT * ratio);
    }
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, HEIGHT);
    context.strokeStyle = INK;
    context.lineWidth = 2.4;
    context.lineCap = "round";
    context.lineJoin = "round";
    for (const stroke of strokes.current) {
      context.beginPath();
      stroke.forEach((point, index) => (index === 0 ? context.moveTo(point.x, point.y) : context.lineTo(point.x, point.y)));
      const only = stroke.length === 1 ? stroke[0] : undefined;
      if (only) context.lineTo(only.x + 0.1, only.y + 0.1);
      context.stroke();
    }
  }, []);

  useEffect(() => {
    paint();
    const onResize = () => paint();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [paint]);

  const update = () => {
    const now = signatureLooksDrawn(strokes.current);
    setDrawn(now);
    onChange?.(now);
  };
  const clear = () => {
    strokes.current = [];
    paint();
    update();
  };

  useImperativeHandle(ref, () => ({
    clear,
    toPng: () => {
      if (!signatureLooksDrawn(strokes.current)) return null;
      const points = strokes.current.flat();
      const pad = 8;
      const left = Math.min(...points.map((p) => p.x)) - pad;
      const top = Math.min(...points.map((p) => p.y)) - pad;
      const width = Math.max(...points.map((p) => p.x)) - left + pad;
      const height = Math.max(...points.map((p) => p.y)) - top + pad;
      const scale = Math.min(3, 900 / width, 300 / height);
      const out = document.createElement("canvas");
      out.width = Math.max(1, Math.round(width * scale));
      out.height = Math.max(1, Math.round(height * scale));
      const context = out.getContext("2d");
      if (!context) return null;
      context.scale(scale, scale);
      context.translate(-left, -top);
      context.strokeStyle = INK;
      context.lineWidth = 2.4;
      context.lineCap = "round";
      context.lineJoin = "round";
      for (const stroke of strokes.current) {
        context.beginPath();
        stroke.forEach((point, index) => (index === 0 ? context.moveTo(point.x, point.y) : context.lineTo(point.x, point.y)));
        context.stroke();
      }
      return out.toDataURL("image/png");
    },
  }));

  const at = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: Math.round((event.clientX - box.left) * 10) / 10, y: Math.round((event.clientY - box.top) * 10) / 10 };
  };

  return (
    <div>
      <div className="relative rounded-lg border-2 border-dashed border-navy/30 bg-white">
        <canvas
          ref={canvasRef}
          data-testid="signature-pad"
          aria-label="Sign here with your finger"
          className="block w-full cursor-crosshair touch-none select-none"
          style={{ height: HEIGHT }}
          onPointerDown={(event) => {
            if (disabled) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            drawing.current = true;
            strokes.current.push([at(event)]);
            paint();
          }}
          onPointerMove={(event) => {
            if (!drawing.current || disabled) return;
            const stroke = strokes.current[strokes.current.length - 1];
            const point = at(event);
            const last = stroke?.[stroke.length - 1];
            if (!stroke || !last || Math.abs(point.x - last.x) + Math.abs(point.y - last.y) < 1) return;
            stroke.push(point);
            paint();
          }}
          onPointerUp={() => { if (drawing.current) { drawing.current = false; update(); } }}
          onPointerCancel={() => { if (drawing.current) { drawing.current = false; update(); } }}
        />
        {!drawn && <span className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-sm text-slate/70">Sign here with your finger</span>}
        <span className="pointer-events-none absolute inset-x-6 bottom-8 border-b border-slate/30" />
      </div>
      <div className="mt-1.5 flex items-center justify-between text-xs text-slate">
        <span>{drawn ? "Signature drawn" : "Draw your usual signature in the box"}</span>
        <button type="button" onClick={clear} disabled={disabled} className="inline-flex items-center gap-1 font-semibold text-navy hover:text-gold disabled:opacity-50">
          <Eraser className="h-3.5 w-3.5" /> Clear
        </button>
      </div>
    </div>
  );
});
