"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

type Side = "top" | "bottom";

type HostBox = {
  left: number;
  width: number;
  top: number;
  bottom: number;
};

type TipState = {
  text: string;
  host: HostBox;
  prefer: Side | null;
};

type TipPlace = {
  left: number;
  top: number;
  side: Side;
};

const EDGE = 8;
const GAP = 8;

function hostOf(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  return target.closest("[data-tooltip]");
}

function placeFrom(host: HTMLElement): TipState | null {
  const text = host.getAttribute("data-tooltip")?.trim();
  if (!text) return null;
  const rect = host.getBoundingClientRect();
  if (!(rect.width > 0 || rect.height > 0)) return null;
  const preferAttr = host.getAttribute("data-tooltip-side");
  const prefer: Side | null = preferAttr === "bottom" || preferAttr === "top" ? preferAttr : null;
  return {
    text,
    host: { left: rect.left, width: rect.width, top: rect.top, bottom: rect.bottom },
    prefer,
  };
}

function fitTip(tip: TipState, width: number, height: number): TipPlace {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const spaceAbove = tip.host.top - GAP - EDGE;
  const spaceBelow = vh - tip.host.bottom - GAP - EDGE;
  let side: Side =
    tip.prefer ?? (tip.host.top < 56 ? "bottom" : "top");
  if (side === "top" && height > spaceAbove && spaceBelow > spaceAbove) side = "bottom";
  else if (side === "bottom" && height > spaceBelow && spaceAbove > spaceBelow) side = "top";

  const maxLeft = Math.max(EDGE, vw - EDGE - width);
  const centered = tip.host.left + tip.host.width / 2 - width / 2;
  const left = Math.min(Math.max(EDGE, centered), maxLeft);
  const rawTop = side === "top" ? tip.host.top - GAP - height : tip.host.bottom + GAP;
  const maxTop = Math.max(EDGE, vh - EDGE - height);
  const top = Math.min(Math.max(EDGE, rawTop), maxTop);
  return { left, top, side };
}

function CueTipBubble({ tip }: { tip: TipState }) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<TipPlace | null>(null);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const apply = () => {
      const box = node.getBoundingClientRect();
      setPlace(fitTip(tip, box.width, box.height));
    };
    apply();
    window.addEventListener("resize", apply);
    return () => window.removeEventListener("resize", apply);
  }, [tip]);

  const style: CSSProperties = place
    ? { left: place.left, top: place.top, visibility: "visible" }
    : { left: 0, top: 0, visibility: "hidden" };

  return (
    <div
      ref={ref}
      className={["cue-tip", place?.side === "bottom" ? "is-below" : ""].filter(Boolean).join(" ")}
      aria-hidden="true"
      style={style}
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
  return createPortal(
    <CueTipBubble key={`${tip.text}:${tip.host.left}:${tip.host.top}:${tip.host.width}`} tip={tip} />,
    document.body,
  );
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
