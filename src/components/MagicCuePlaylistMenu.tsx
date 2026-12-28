"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CueTip } from "@/components/CueTip";
import { energyMenuGate } from "@/lib/energy-menu";
import { useI18n } from "@/lib/i18n/react";

function fitMenuPanel(node: HTMLElement, panel: HTMLElement) {
  const pane = node.closest(".track-view");
  if (!(pane instanceof HTMLElement)) {
    panel.style.left = "";
    panel.style.right = "";
    panel.style.width = "";
    return;
  }
  const paneBox = pane.getBoundingClientRect();
  const menuBox = node.getBoundingClientRect();
  const gutter = 8;
  const toastMax =
    Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--toast-max")) || 384;
  const available = Math.floor(paneBox.right - menuBox.left - gutter);
  const width = Math.max(180, Math.min(toastMax, available, Math.floor(window.innerWidth * 0.8)));
  panel.style.left = "0px";
  panel.style.right = "auto";
  panel.style.width = `${width}px`;
}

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
  const [up, setUp] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const node = root.current;
      if (!node) return;
      const panel = node.querySelector(".menu-panel");
      if (panel instanceof HTMLElement) fitMenuPanel(node, panel);
      const box = node.getBoundingClientRect();
      const toast = document.querySelector(".toast-stack");
      const floor =
        toast instanceof HTMLElement
          ? Math.min(window.innerHeight, toast.getBoundingClientRect().top)
          : window.innerHeight;
      const gap = 8;
      const below = floor - box.bottom - gap;
      const above = box.top - gap;
      if (panel instanceof HTMLElement) {
        const scrollTop = panel.scrollTop;
        panel.style.maxHeight = "";
        const cssMax = Number.parseFloat(getComputedStyle(panel).maxHeight) || panel.scrollHeight;
        const content = Math.min(panel.scrollHeight, cssMax);
        const openUp = below < content && above > below;
        const available = Math.max(120, openUp ? above : below);
        panel.style.maxHeight = `${Math.min(cssMax, available)}px`;
        panel.scrollTop = scrollTop;
        setUp(openUp);
      } else {
        setUp(below < 360 && above > below);
      }
    };
    const onScroll = (event: Event) => {
      const panel = root.current?.querySelector(".menu-panel");
      if (panel && event.target instanceof Node && panel.contains(event.target)) return;
      place();
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div
      ref={root}
      className={["menu", up ? "menu-up" : "", className].filter(Boolean).join(" ")}
    >
      <button
        type="button"
        className="menu-trigger"
        aria-label={ariaLabel}
        data-tooltip={ariaLabel}
        aria-expanded={open}
        disabled={disabled}
        onClick={() =>
          setOpen((value) => {
            if (value) setUp(false);
            return !value;
          })
        }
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
    <button
      type="button"
      role="menuitem"
      className="menu-item"
      disabled={disabled}
      title={hint}
      onClick={onClick}
    >
      <strong>{title}</strong>
      <span>{hint}</span>
    </button>
  );
}

function CompactPass({
  primary,
  disabled,
  label,
  count,
  showCount,
  tip,
  onClick,
}: {
  primary?: boolean;
  disabled: boolean;
  label: string;
  count: number;
  showCount: boolean;
  tip: string;
  onClick: () => void;
}) {
  return (
    <CueTip text={tip}>
      <button
        type="button"
        className={["btn compact", primary ? "primary" : ""].filter(Boolean).join(" ")}
        disabled={disabled}
        aria-label={tip}
        onClick={onClick}
      >
        {label}
        {showCount && count ? ` · ${count}` : ""}
      </button>
    </CueTip>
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
  selectedCount = 0,
  selectedMissingCount = 0,
  layout = "compact",
  ariaLabel,
  moreAria,
  onChooseStick,
  onRead,
  onMissingPhase,
  onMissingMix,
  onMissingOut,
  onAllPhase,
  onAllMix,
  onAllOut,
  onSelectedMissingPhase,
  onSelectedMissingMix,
  onSelectedMissingOut,
  onSelectedAllPhase,
  onSelectedAllMix,
  onSelectedAllOut,
  learnedReady = false,
  knownCount = 0,
  onLearnFromCues,
  onMissingLearn,
  onAllLearn,
  onSelectedMissingLearn,
  onSelectedAllLearn,
}: {
  busy?: boolean;
  busyHint?: string;
  stickReady: boolean;
  cuesReady?: boolean;
  cuesProgress?: { done: number; total: number } | null;
  fileCount: number;
  missingCount: number;
  selectedCount?: number;
  selectedMissingCount?: number;
  layout?: "compact" | "groups";
  ariaLabel?: string;
  moreAria?: string;
  onChooseStick?: () => void;
  onRead?: () => void;
  onMissingPhase: () => void;
  onMissingMix: () => void;
  onMissingOut: () => void;
  onAllPhase: () => void;
  onAllMix: () => void;
  onAllOut: () => void;
  onSelectedMissingPhase?: () => void;
  onSelectedMissingMix?: () => void;
  onSelectedMissingOut?: () => void;
  onSelectedAllPhase?: () => void;
  onSelectedAllMix?: () => void;
  onSelectedAllOut?: () => void;
  learnedReady?: boolean;
  knownCount?: number;
  onLearnFromCues?: () => void;
  onMissingLearn?: () => void;
  onAllLearn?: () => void;
  onSelectedMissingLearn?: () => void;
  onSelectedAllLearn?: () => void;
}) {
  const { t } = useI18n();
  const gate = energyMenuGate({ stickReady, fileCount, tagsReady: cuesReady });
  const locked = Boolean(busy);
  const selected = selectedCount > 0;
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
  const missingN = selected ? selectedMissingCount : missingCount;
  const replaceN = selected ? selectedCount : fileCount;
  const missingPhase = selected ? onSelectedMissingPhase ?? onMissingPhase : onMissingPhase;
  const missingMix = selected ? onSelectedMissingMix ?? onMissingMix : onMissingMix;
  const missingOut = selected ? onSelectedMissingOut ?? onMissingOut : onMissingOut;
  const missingLearn = selected ? onSelectedMissingLearn ?? onMissingLearn : onMissingLearn;
  const replacePhase = selected ? onSelectedAllPhase ?? onAllPhase : onAllPhase;
  const replaceMix = selected ? onSelectedAllMix ?? onAllMix : onAllMix;
  const replaceOut = selected ? onSelectedAllOut ?? onAllOut : onAllOut;
  const replaceLearn = selected ? onSelectedAllLearn ?? onAllLearn : onAllLearn;
  const learnFromCuesReady = actionsReady && cuesReady !== false && knownCount > 0;
  const showReplace = layout === "groups";
  const missingDisabled = !actionsReady || missingN === 0;
  const replaceDisabled = !actionsReady || replaceN === 0;

  const missingButtons = (
    <>
      <CompactPass
        primary
        disabled={missingDisabled}
        label={t("library.stick.missingPhaseShort")}
        count={missingN}
        showCount
        tip={
          selected
            ? t("library.stick.magicSelectedMissingPhaseHint", { count: missingN })
            : t("library.stick.magicMissingPhaseHint", { count: missingN })
        }
        onClick={missingPhase}
      />
      <CompactPass
        disabled={missingDisabled}
        label={t("library.stick.missingMixShort")}
        count={missingN}
        showCount
        tip={
          selected
            ? t("library.stick.magicSelectedMissingMixHint", { count: missingN })
            : t("library.stick.magicMissingMixHint", { count: missingN })
        }
        onClick={missingMix}
      />
      <CompactPass
        disabled={missingDisabled}
        label={t("library.stick.missingOutShort")}
        count={missingN}
        showCount
        tip={
          selected
            ? t("library.stick.magicSelectedMissingOutHint", { count: missingN })
            : t("library.stick.magicMissingOutHint", { count: missingN })
        }
        onClick={missingOut}
      />
      {learnedReady && missingLearn ? (
        <CompactPass
          disabled={missingDisabled}
          label={t("library.stick.missingLearnShort")}
          count={missingN}
          showCount
          tip={
            selected
              ? t("library.stick.magicSelectedMissingLearnHint", { count: missingN })
              : t("library.stick.magicMissingLearnHint", { count: missingN })
          }
          onClick={missingLearn}
        />
      ) : null}
    </>
  );

  const replaceButtons = (
    <>
      <CompactPass
        disabled={replaceDisabled}
        label={t("library.stick.missingPhaseShort")}
        count={replaceN}
        showCount
        tip={
          selected
            ? t("library.stick.magicSelectedAllPhaseHint", { count: replaceN })
            : t("library.stick.magicAllPhaseHint", { count: replaceN })
        }
        onClick={replacePhase}
      />
      <CompactPass
        disabled={replaceDisabled}
        label={t("library.stick.missingMixShort")}
        count={replaceN}
        showCount
        tip={
          selected
            ? t("library.stick.magicSelectedAllMixHint", { count: replaceN })
            : t("library.stick.magicAllMixHint", { count: replaceN })
        }
        onClick={replaceMix}
      />
      <CompactPass
        disabled={replaceDisabled}
        label={t("library.stick.missingOutShort")}
        count={replaceN}
        showCount
        tip={
          selected
            ? t("library.stick.magicSelectedAllOutHint", { count: replaceN })
            : t("library.stick.magicAllOutHint", { count: replaceN })
        }
        onClick={replaceOut}
      />
      {learnedReady && replaceLearn ? (
        <CompactPass
          disabled={replaceDisabled}
          label={t("library.stick.missingLearnShort")}
          count={replaceN}
          showCount
          tip={
            selected
              ? t("library.stick.magicSelectedAllLearnHint", { count: replaceN })
              : t("library.stick.magicAllLearnHint", { count: replaceN })
          }
          onClick={replaceLearn}
        />
      ) : null}
    </>
  );

  return (
    <div
      className={["playlist-magic", layout === "groups" ? "is-groups" : "is-compact"].join(" ")}
      aria-label={ariaLabel ?? t("library.stick.magic")}
    >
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
        <div className="playlist-magic-groups">
          <div className="playlist-magic-group">
            <span className="playlist-magic-kicker">
              {selected ? t("library.stick.magicGroupSelected") : t("library.stick.magicGroupMissing")}
            </span>
            <div className="playlist-actions">{missingButtons}</div>
          </div>
          {showReplace ? (
            <div className="playlist-magic-group">
              <span className="playlist-magic-kicker">
                {selected ? t("library.stick.magicGroupSelectedAll") : t("library.stick.magicGroupAll")}
              </span>
              <div className="playlist-actions">{replaceButtons}</div>
            </div>
          ) : null}
          <Menu
            className="playlist-more"
            label="···"
            ariaLabel={moreAria ?? t("library.stick.magic")}
            disabled={locked}
          >
            <p className="menu-tip">{title}</p>
            {onRead ? (
              <MenuItem
                title={t("library.stick.magicRead")}
                hint={t("library.stick.magicReadHint", { count: fileCount })}
                disabled={fileCount === 0 || gate === "loading"}
                onClick={onRead}
              />
            ) : null}
            {onLearnFromCues ? (
              <MenuItem
                title={t("library.stick.magicLearnFromCues")}
                hint={t("library.stick.magicLearnFromCuesHint")}
                disabled={!learnFromCuesReady}
                onClick={onLearnFromCues}
              />
            ) : null}
            {selected ? (
              <>
                <MenuItem
                  title={t("library.stick.magicSelectedAllPhase")}
                  hint={t("library.stick.magicSelectedAllPhaseHint", { count: selectedCount })}
                  disabled={!actionsReady || selectedCount === 0}
                  onClick={onSelectedAllPhase ?? onAllPhase}
                />
                <MenuItem
                  title={t("library.stick.magicSelectedAllMix")}
                  hint={t("library.stick.magicSelectedAllMixHint", { count: selectedCount })}
                  disabled={!actionsReady || selectedCount === 0}
                  onClick={onSelectedAllMix ?? onAllMix}
                />
                <MenuItem
                  title={t("library.stick.magicSelectedAllOut")}
                  hint={t("library.stick.magicSelectedAllOutHint", { count: selectedCount })}
                  disabled={!actionsReady || selectedCount === 0}
                  onClick={onSelectedAllOut ?? onAllOut}
                />
                {learnedReady ? (
                  <MenuItem
                    title={t("library.stick.magicSelectedAllLearn")}
                    hint={t("library.stick.magicSelectedAllLearnHint", { count: selectedCount })}
                    disabled={!actionsReady || selectedCount === 0}
                    onClick={() => (onSelectedAllLearn ?? onAllLearn)?.()}
                  />
                ) : null}
              </>
            ) : null}
            <MenuItem
              title={t("library.stick.magicAllPhase")}
              hint={t("library.stick.magicAllPhaseHint", { count: fileCount })}
              disabled={!actionsReady || fileCount === 0}
              onClick={onAllPhase}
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
            {learnedReady && onAllLearn ? (
              <MenuItem
                title={t("library.stick.magicAllLearn")}
                hint={t("library.stick.magicAllLearnHint", { count: fileCount })}
                disabled={!actionsReady || fileCount === 0}
                onClick={onAllLearn}
              />
            ) : null}
          </Menu>
        </div>
      )}
    </div>
  );
}
