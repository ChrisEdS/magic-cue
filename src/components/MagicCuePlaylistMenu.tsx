"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { energyMenuGate } from "@/lib/energy-menu";
import { useI18n } from "@/lib/i18n/react";

function Menu({
  label,
  ariaLabel,
  disabled,
  className,
  children,
}: {
  label: ReactNode;
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className={["menu", className].filter(Boolean).join(" ")}>
      <button
        type="button"
        className="menu-trigger"
        aria-label={ariaLabel}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        {label}
      </button>
      {open ? (
        <div className="menu-panel" role="menu" onClick={() => setOpen(false)}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

function MenuItem({
  title,
  hint,
  disabled,
  onClick,
}: {
  title: string;
  hint: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" role="menuitem" className="menu-item" disabled={disabled} onClick={onClick}>
      <strong>{title}</strong>
      <span>{hint}</span>
    </button>
  );
}

export function MagicCuePlaylistMenu({
  busy,
  busyHint,
  stickReady,
  cuesReady = true,
  cuesProgress,
  fileCount,
  missingCount,
  ariaLabel,
  moreAria,
  onChooseStick,
  onRead,
  onMissingMix,
  onMissingOut,
  onAllMix,
  onAllOut,
}: {
  busy?: boolean;
  busyHint?: string;
  stickReady: boolean;
  cuesReady?: boolean;
  cuesProgress?: { done: number; total: number } | null;
  fileCount: number;
  missingCount: number;
  ariaLabel?: string;
  moreAria?: string;
  onChooseStick?: () => void;
  onRead: () => void;
  onMissingMix: () => void;
  onMissingOut: () => void;
  onAllMix: () => void;
  onAllOut: () => void;
}) {
  const { t } = useI18n();
  const gate = energyMenuGate({ stickReady, fileCount, tagsReady: cuesReady });
  const locked = Boolean(busy);
  const loadingText =
    cuesProgress && cuesProgress.total > 0
      ? t("library.stick.magicLoadingProgress", cuesProgress)
      : t("library.stick.magicLoading");
  const title = locked
    ? (busyHint ?? t("library.stick.magicBusy"))
    : cuesReady === false
      ? loadingText
      : t("library.stick.magicTip");
  const actionsReady = gate === "actions" && !locked;

  return (
    <div className="playlist-magic" aria-label={ariaLabel ?? t("library.stick.magic")}>
      {locked ? <p className="playlist-job">{title}</p> : null}
      {gate === "stick" ? (
        <div className="playlist-actions">
          <p className="menu-prereq">{t("library.stick.magicNoStick")}</p>
          {onChooseStick ? (
            <button type="button" className="btn" onClick={onChooseStick}>
              {t("library.stick.choose")}
            </button>
          ) : null}
        </div>
      ) : gate === "files" ? (
        <p className="menu-prereq">{t("library.stick.magicNoFile")}</p>
      ) : (
        <div className="playlist-actions">
          <button
            type="button"
            className="btn primary compact"
            disabled={!actionsReady || missingCount === 0}
            title={t("library.stick.magicMissingMixHint", { count: missingCount })}
            onClick={onMissingMix}
          >
            {t("library.stick.missingMixShort")}
            {missingCount ? ` · ${missingCount}` : ""}
          </button>
          <button
            type="button"
            className="btn compact"
            disabled={!actionsReady || missingCount === 0}
            title={t("library.stick.magicMissingOutHint", { count: missingCount })}
            onClick={onMissingOut}
          >
            {t("library.stick.missingOutShort")}
            {missingCount ? ` · ${missingCount}` : ""}
          </button>
          <Menu
            className="playlist-more"
            label="···"
            ariaLabel={moreAria ?? t("library.stick.magic")}
            disabled={locked}
          >
            <p className="menu-tip">{title}</p>
            <MenuItem
              title={t("library.stick.magicRead")}
              hint={t("library.stick.magicReadHint", { count: fileCount })}
              disabled={fileCount === 0 || gate === "loading"}
              onClick={onRead}
            />
            <MenuItem
              title={t("library.stick.magicAllMix")}
              hint={t("library.stick.magicAllMixHint", { count: fileCount })}
              disabled={!actionsReady || fileCount === 0}
              onClick={onAllMix}
            />
            <MenuItem
              title={t("library.stick.magicAllOut")}
              hint={t("library.stick.magicAllOutHint", { count: fileCount })}
              disabled={!actionsReady || fileCount === 0}
              onClick={onAllOut}
            />
          </Menu>
        </div>
      )}
    </div>
  );
}
