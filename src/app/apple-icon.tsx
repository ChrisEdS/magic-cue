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
          background: "#161616",
          borderRadius: 40,
        }}
      >
        <div style={{ display: "flex", alignItems: "flex-end", gap: 8, height: 92 }}>
          <div style={{ width: 14, height: 42, borderRadius: 8, background: "#8aa394" }} />
          <div style={{ width: 14, height: 64, borderRadius: 8, background: "#b7cfc0" }} />
          <div style={{ width: 14, height: 88, borderRadius: 8, background: "#d7e4db" }} />
          <div style={{ width: 14, height: 70, borderRadius: 8, background: "#b7cfc0" }} />
          <div style={{ width: 14, height: 48, borderRadius: 8, background: "#8aa394" }} />
        </div>
      </div>
    ),
    size,
  );
}
