"use client";

export function BrandMark({
  size = 28,
  title,
}: {
  size?: number;
  title?: string;
}) {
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
      <rect width="64" height="64" fill="#141414" />
      <rect x="12" y="36" width="5" height="16" fill="#e6e2d8" />
      <rect x="21" y="26" width="5" height="26" fill="#e6e2d8" />
      <rect x="30" y="14" width="5" height="38" fill="#ff4d1a" />
      <rect x="39" y="24" width="5" height="28" fill="#e6e2d8" />
      <rect x="48" y="32" width="5" height="20" fill="#e6e2d8" />
    </svg>
  );
}
