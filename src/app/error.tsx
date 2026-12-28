"use client";

import { useEffect } from "react";
import { useI18n } from "@/lib/i18n/react";

export default function Error({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const { t } = useI18n();

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="workspace-empty" role="alert">
      <h1>{t("app.crashTitle")}</h1>
      <p>{t("app.crashBody")}</p>
      <button type="button" className="btn primary" onClick={() => retry()}>
        {t("app.crashRetry")}
      </button>
    </main>
  );
}
