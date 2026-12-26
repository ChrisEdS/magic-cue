import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#141414",
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-end", gap: 10, height: 96 }}>
          <div style={{ width: 12, height: 40, background: "#e6e2d8" }} />
          <div style={{ width: 12, height: 66, background: "#e6e2d8" }} />
          <div style={{ width: 12, height: 96, background: "#ff4d1a" }} />
          <div style={{ width: 12, height: 72, background: "#e6e2d8" }} />
          <div style={{ width: 12, height: 50, background: "#e6e2d8" }} />
        </div>
      </div>
    ),
    size,
  );
}
