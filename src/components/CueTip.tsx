"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

type Side = "top" | "bottom";

type TipState = {
  text: string;
  x: number;
  y: number;
  side: Side;
};

const EDGE = 8;
const GAP = 6;

function hostOf(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  return target.closest("[data-tooltip]");
}

function placeFrom(host: HTMLElement): TipState | null {
  const text = host.getAttribute("data-tooltip")?.trim();
  if (!text) return null;
  const rect = host.getBoundingClientRect();
  if (!(rect.width > 0 || rect.height > 0)) return null;
  const prefer = host.getAttribute("data-tooltip-side");
  const side: Side =
    prefer === "bottom" || (prefer !== "top" && rect.top < 56) ? "bottom" : "top";
  return {
    text,
    x: rect.left + rect.width / 2,
    y: side === "top" ? rect.top : rect.bottom,
    side,
  };
}

function CueTipBubble({ tip }: { tip: TipState }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const box = node.getBoundingClientRect();
    let dx = 0;
    if (box.left < EDGE) dx = EDGE - box.left;
    else if (box.right > window.innerWidth - EDGE) dx = window.innerWidth - EDGE - box.right;
    setShift(dx);
  }, [tip.text, tip.x, tip.y, tip.side]);

  return (
    <div
      ref={ref}
      className={["cue-tip", tip.side === "bottom" ? "is-below" : ""].filter(Boolean).join(" ")}
      aria-hidden="true"
      style={{
        left: tip.x,
        top: tip.y,
        transform: `translate(calc(-50% + ${shift}px), ${
          tip.side === "bottom" ? `${GAP}px` : `calc(-100% - ${GAP}px)`
        })`,
      }}
    >
      {tip.text}
    </div>
  );
}

/** One floating CUEPRINT tooltip for `[data-tooltip]` hover/focus. */
export function CueTipLayer() {
  const [tip, setTip] = useState<TipState | null>(null);
  const hostRef = useRef<HTMLElement | null>(null);
  const hideTimer = useRef(0);

  useEffect(() => {
    const show = (host: HTMLElement) => {
      window.clearTimeout(hideTimer.current);
      const next = placeFrom(host);
      hostRef.current = next ? host : null;
      setTip(next);
    };
    const hide = () => {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = window.setTimeout(() => {
        hostRef.current = null;
        setTip(null);
      }, 40);
    };
    const onOver = (event: PointerEvent | MouseEvent) => {
      if ("pointerType" in event && event.pointerType === "touch") return;
      const host = hostOf(event.target);
      if (host) show(host);
    };
    const onOut = (event: PointerEvent | MouseEvent) => {
      const host = hostOf(event.target);
      if (!host || host !== hostRef.current) return;
      const next = event.relatedTarget;
      if (next instanceof Node && host.contains(next)) return;
      hide();
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.matches(":focus-visible")) return;
      const host = hostOf(target);
      if (host) show(host);
    };
    const onFocusOut = (event: FocusEvent) => {
      const host = hostOf(event.target);
      if (!host || host !== hostRef.current) return;
      const next = event.relatedTarget;
      if (next instanceof Node && host.contains(next)) return;
      hide();
    };
    const dismiss = () => {
      window.clearTimeout(hideTimer.current);
      hostRef.current = null;
      setTip(null);
    };
    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointerout", onOut);
    document.addEventListener("mouseover", onOver);
    document.addEventListener("mouseout", onOut);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    document.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(hideTimer.current);
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onOut);
      document.removeEventListener("mouseover", onOver);
      document.removeEventListener("mouseout", onOut);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  if (!tip) return null;
  return createPortal(<CueTipBubble tip={tip} />, document.body);
}

/** Wrap disabled controls so the tooltip still has a hover target. */
export function CueTip({
  text,
  className,
  children,
}: {
  text: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={["cue-tip-host", className].filter(Boolean).join(" ")} data-tooltip={text}>
      {children}
    </span>
  );
}
