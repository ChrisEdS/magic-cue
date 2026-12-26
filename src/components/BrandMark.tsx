"use client";

import { useId } from "react";

export function BrandMark({
  size = 36,
  title,
}: {
  size?: number;
  title?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const bar = `mc-bar-${uid}`;

  return (
    <svg
      className="brand-mark"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role={title ? "img" : "presentation"}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={bar} x1="32" y1="50" x2="32" y2="16" gradientUnits="userSpaceOnUse">
          <stop stopColor="#6f8b7b" />
          <stop offset="1" stopColor="#d7e4db" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="20" fill="#161616" />
      <rect
        x="1.25"
        y="1.25"
        width="61.5"
        height="61.5"
        rx="18.75"
        fill="none"
        stroke="rgba(255,255,255,0.08)"
      />
      <rect x="12" y="34" width="6" height="16" rx="3" fill={`url(#${bar})`} />
      <rect x="21" y="26" width="6" height="24" rx="3" fill={`url(#${bar})`} />
      <rect x="30" y="16" width="6" height="34" rx="3" fill={`url(#${bar})`} />
      <rect x="39" y="24" width="6" height="26" rx="3" fill={`url(#${bar})`} />
      <rect x="48" y="32" width="6" height="18" rx="3" fill={`url(#${bar})`} />
    </svg>
  );
}
