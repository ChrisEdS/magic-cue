"use client";

export default function GlobalError({
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const german =
    typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("de");

  return (
    <html lang={german ? "de" : "en"}>
      <body>
        <main role="alert" style={{ padding: 24, fontFamily: "sans-serif" }}>
          <h1>{german ? "Die Ansicht ist abgestürzt." : "This view crashed."}</h1>
          <p>
            {german
              ? "Magic Cue konnte diesen Bildschirm nicht zeichnen. Erneut versuchen lädt die Ansicht neu."
              : "Magic Cue could not draw this screen. Try again reloads the view."}
          </p>
          <button type="button" onClick={() => retry()}>
            {german ? "Erneut versuchen" : "Try again"}
          </button>
        </main>
      </body>
    </html>
  );
}
