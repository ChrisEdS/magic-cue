"use client";

import { CueTip } from "@/components/CueTip";
import { useI18n } from "@/lib/i18n/react";
import {
  cancelWorkJob,
  moveQueuedWorkJob,
  runningWorkCanCancel,
  type WorkJobSnapshot,
} from "@/lib/work-queue";

function jobTitle(job: WorkJobSnapshot): string {
  return job.target ?? job.label;
}

function progressPct(job: WorkJobSnapshot): number | null {
  const total = job.progress?.total ?? 0;
  if (total <= 0) return null;
  const done = job.progress?.done ?? 0;
  return Math.min(100, Math.round((done / total) * 100));
}

export function WorkQueueList({
  jobs,
  waitingCount,
}: {
  jobs: readonly WorkJobSnapshot[];
  waitingCount: number;
}) {
  const { t } = useI18n();
  if (!jobs.length) return null;

  return (
    <ul className="job-list">
      {jobs.map((job) => {
        const name = jobTitle(job);
        const running = job.status === "running";
        const queued = job.status === "queued";
        const pct = running ? progressPct(job) : null;
        const canCancel = queued || (running && runningWorkCanCancel(job.operation));
        const canMoveUp = queued && job.position > 1;
        const canMoveDown = queued && job.position < waitingCount;
        return (
          <li key={job.id} className={["job-strip", running ? "is-running" : ""].filter(Boolean).join(" ")}>
            <div className="job-strip-main">
              <strong>{name}</strong>
              <span>
                {queued
                  ? `${t("library.stick.jobQueued")} · ${t("library.stick.magicQueueWaiting", { position: job.position })}`
                  : job.cancelling
                    ? t("library.stick.jobCancelling")
                    : t("library.stick.jobRunning")}
                {` · ${job.label}`}
                {running && job.progress && job.progress.total > 0
                  ? ` · ${t("library.stick.jobProgress", { done: job.progress.done, total: job.progress.total })}`
                  : ""}
              </span>
              {running ? (
                <div
                  className="progress job-progress"
                  role="progressbar"
                  aria-label={
                    job.progress && job.progress.total > 0
                      ? t("library.stick.jobProgressAria", {
                          done: job.progress.done,
                          total: job.progress.total,
                        })
                      : t("library.stick.progressAria")
                  }
                  aria-valuemin={0}
                  aria-valuemax={job.progress?.total || 100}
                  aria-valuenow={pct == null ? undefined : job.progress?.done}
                >
                  <div className="progress-track">
                    <div
                      className={["progress-bar", pct == null ? "is-indeterminate" : ""].filter(Boolean).join(" ")}
                      style={pct == null ? undefined : { width: `${pct}%` }}
                    />
                  </div>
                </div>
              ) : null}
            </div>
            <div className="job-strip-actions">
              {queued ? (
                <>
                  <CueTip text={t("library.stick.jobMoveUp")}>
                    <button
                      type="button"
                      className="btn compact"
                      disabled={!canMoveUp}
                      aria-label={t("library.stick.jobMoveUpAria", { name })}
                      onClick={() => moveQueuedWorkJob(job.operation, job.key, -1)}
                    >
                      {t("library.stick.jobMoveUp")}
                    </button>
                  </CueTip>
                  <CueTip text={t("library.stick.jobMoveDown")}>
                    <button
                      type="button"
                      className="btn compact"
                      disabled={!canMoveDown}
                      aria-label={t("library.stick.jobMoveDownAria", { name })}
                      onClick={() => moveQueuedWorkJob(job.operation, job.key, 1)}
                    >
                      {t("library.stick.jobMoveDown")}
                    </button>
                  </CueTip>
                </>
              ) : null}
              {canCancel ? (
                <CueTip text={t("library.stick.jobCancelHint")}>
                  <button
                    type="button"
                    className="btn compact"
                    disabled={Boolean(job.cancelling)}
                    aria-label={t("library.stick.jobCancelAria", { name })}
                    onClick={() => cancelWorkJob(job.operation, job.key)}
                  >
                    {t("library.stick.cancel")}
                  </button>
                </CueTip>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
