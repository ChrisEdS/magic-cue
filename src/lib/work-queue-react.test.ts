import assert from "node:assert/strict";
import test from "node:test";
import { MAGIC_JOB_LIST_LIMIT, visibleMagicJobs } from "./work-queue-react.ts";

test("a short magic queue stays fully visible", () => {
  const jobs = ["a", "b"];
  assert.deepEqual(visibleMagicJobs(jobs), { shown: jobs, hidden: 0 });
});

test("a long magic queue keeps the first jobs and counts the rest", () => {
  const jobs = Array.from({ length: MAGIC_JOB_LIST_LIMIT + 3 }, (_, index) => index);
  const view = visibleMagicJobs(jobs);
  assert.equal(view.shown.length, MAGIC_JOB_LIST_LIMIT);
  assert.equal(view.hidden, 3);
  assert.deepEqual(view.shown, [0, 1, 2, 3]);
});
