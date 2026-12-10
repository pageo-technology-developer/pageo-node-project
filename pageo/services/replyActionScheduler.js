/**
 * Polls due PAGEO reply follow-up actions and processes them via existing
 * email generation + Graph send + HubSpot recording flows.
 */

const { processDueFollowUps } = require("./replyActionService");

const DEFAULT_INTERVAL_MS = Number(
  process.env.REPLY_ACTION_SCHEDULER_INTERVAL_MS || 30 * 60 * 1000
);

let schedulerTimer = null;
let runInProgress = false;

async function runDueFollowUpPass(options = {}) {
  if (runInProgress) {
    return { skipped: true, reason: "already_running" };
  }

  runInProgress = true;
  try {
    const summary = await processDueFollowUps({
      limit: options.limit || 10
    });
    if (summary.processed > 0) {
      console.log(
        `[replyActionScheduler] processed ${summary.processed} due follow-up(s)`
      );
    }
    return summary;
  } catch (err) {
    console.error("[replyActionScheduler] pass failed:", err.message);
    return { error: err.message };
  } finally {
    runInProgress = false;
  }
}

function startReplyActionScheduler({
  intervalMs = DEFAULT_INTERVAL_MS,
  runImmediately = true
} = {}) {
  if (schedulerTimer) {
    return { started: false, reason: "already_started" };
  }

  if (process.env.REPLY_ACTION_SCHEDULER_ENABLED === "false") {
    console.log("[replyActionScheduler] disabled via env");
    return { started: false, reason: "disabled" };
  }

  const ms = Math.max(Number(intervalMs) || DEFAULT_INTERVAL_MS, 30 * 1000);

  schedulerTimer = setInterval(() => {
    runDueFollowUpPass().catch((err) => {
      console.error("[replyActionScheduler] interval error:", err.message);
    });
  }, ms);

  // Avoid keeping the process alive solely for this timer in tests.
  if (typeof schedulerTimer.unref === "function") {
    schedulerTimer.unref();
  }

  console.log(
    `[replyActionScheduler] started (interval ${Math.round(ms / 1000)}s)`
  );

  if (runImmediately) {
    runDueFollowUpPass().catch((err) => {
      console.error("[replyActionScheduler] startup pass failed:", err.message);
    });
  }

  return { started: true, intervalMs: ms };
}

function stopReplyActionScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

module.exports = {
  startReplyActionScheduler,
  stopReplyActionScheduler,
  runDueFollowUpPass
};
