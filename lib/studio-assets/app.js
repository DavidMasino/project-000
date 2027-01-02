var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
import { d, u, S, A, _, h, T, R } from "./vendor.js";
class ApiError extends Error {
  constructor(status, body) {
    super(typeof body.error === "string" ? body.error : `HTTP ${status}`);
    __publicField(this, "status");
    __publicField(this, "body");
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}
function rawFetch(method, url, body = {}) {
  const init = method === "GET" ? { method } : {
    method,
    headers: { "X-Project000-Studio": "1", "Content-Type": "application/json" },
    body: JSON.stringify(body)
  };
  return fetch(url, init);
}
async function readObject(res) {
  const data = await res.json().catch(() => null);
  return data !== null && typeof data === "object" && !Array.isArray(data) ? { ...data } : null;
}
async function send(method, url, body) {
  const res = await rawFetch(method, url, body);
  if (res.ok) return res;
  throw new ApiError(res.status, await readObject(res) ?? {});
}
async function request(method, url, body) {
  const res = await send(method, url, body);
  return await res.json();
}
const projectUrl = (id, action) => `/api/projects/${encodeURIComponent(id)}${action ? `/${action}` : ""}`;
const MERGE_RESULT_STATUSES = /* @__PURE__ */ new Set([200, 202, 409, 502, 504]);
const MERGE_STATES = /* @__PURE__ */ new Set(["merged", "pending", "uncertain", "failed", "blocked"]);
async function readMergeResult(res) {
  const data = await readObject(res);
  if (data && MERGE_RESULT_STATUSES.has(res.status)) {
    if (MERGE_STATES.has(data.mergeState)) {
      return {
        ...data,
        httpStatus: res.status,
        ok: data.ok === true,
        // Anything but a clear yes or no is unknown, never "not merged".
        merged: typeof data.merged === "boolean" ? data.merged : null,
        mergeState: data.mergeState,
        synced: data.synced === true
      };
    }
    if (res.status === 409) {
      return {
        httpStatus: 409,
        ok: false,
        merged: false,
        mergeState: "blocked",
        synced: false,
        reasonCode: "project_busy",
        error: typeof data.error === "string" ? data.error : "Project is busy."
      };
    }
  }
  const unreadable = res.ok ? { error: "The merge reply could not be read. Check the pull request on GitHub before trying again." } : {};
  throw new ApiError(res.status, { ...unreadable, ...data });
}
const api = {
  listProjects: () => request("GET", "/api/projects"),
  addProject: (path) => request("POST", "/api/projects", { path }),
  removeProject: (id) => request("DELETE", projectUrl(id)),
  browseFolder: () => request("POST", "/api/browse-folder"),
  getWraps: () => request("GET", "/api/wraps"),
  // Pass the wrap's own `ack_timestamp`, so runs that finished after it was shown stay unseen.
  ackWraps: (timestamp) => request("POST", "/api/wraps/ack", { timestamp }),
  getState: (id, { refresh = false } = {}) => request("GET", `${projectUrl(id, "state")}${refresh ? "?refresh=1" : ""}`),
  sync: (id) => request("POST", projectUrl(id, "sync")),
  // Live check of one pull request on GitHub. Read-only.
  getPrStatus: async (id, prNumber) => {
    if (!Number.isSafeInteger(prNumber) || prNumber <= 0) throw new Error("Invalid pull request number");
    return request("GET", projectUrl(id, `pr/${prNumber}`));
  },
  // `confirm` must come from the Boss's own click. It is checked here and sent as given, never filled in.
  mergePr: async (id, body) => {
    if (body.confirm !== true) throw new Error("Explicit Boss confirmation (confirm: true) is required before merging");
    return readMergeResult(await rawFetch("POST", projectUrl(id, "merge"), {
      number: body.number,
      expectedHeadSha: body.expectedHeadSha,
      ...body.method !== void 0 ? { method: body.method } : {},
      confirm: body.confirm
    }));
  },
  getWorkbook: async (id, theme = "light") => (await send("GET", `${projectUrl(id, "workbook")}?theme=${theme}`)).blob(),
  saveCycles: (id, body) => request("PUT", projectUrl(id, "cycles"), body),
  launch: (id, body) => request("POST", projectUrl(id, "launch"), body),
  planReview: (id, body = {}) => request("POST", projectUrl(id, "plan-review"), body),
  getJob: (id) => request("GET", projectUrl(id, "job")),
  // Naming the job the user saw means a different, newer job is never stopped by mistake.
  cancelJob: (id, jobId) => request("POST", projectUrl(id, "job/cancel"), { jobId }),
  // Keys are the server's own `board.runKey` values, unchanged. At most 100 per request: see chunkDismissKeys.
  dismissRuns: (id, keys) => request("POST", projectUrl(id, "runs/dismiss"), { keys }),
  restoreRun: (id, key) => request("POST", projectUrl(id, "runs/restore"), { key }),
  getKaizen: (id, window2 = "7d") => request("GET", `${projectUrl(id, "kaizen")}?window=${window2}`),
  upgrade: (id, { dryRun = false } = {}) => request("POST", projectUrl(id, "upgrade"), { dryRun }),
  getPlayback: (id, limit) => request("GET", `${projectUrl(id, "playback")}${limit === void 0 ? "" : `?limit=${limit}`}`),
  getGhosts: (id) => request("GET", projectUrl(id, "ghosts")),
  getSettings: (id) => request("GET", projectUrl(id, "settings")),
  saveSettings: (id, body) => request("PUT", projectUrl(id, "settings"), body)
};
function useAction() {
  const [busy, setBusy] = d(null);
  const [message, setMessage] = d(null);
  const run = async (name, work) => {
    setBusy(name);
    setMessage(null);
    try {
      setMessage(await work());
    } catch (err) {
      setMessage({
        text: err instanceof ApiError ? err.message : "Studio could not be reached, so it is not known whether this went through. Refresh before trying again.",
        tone: "err"
      });
    } finally {
      setBusy(null);
    }
  };
  return { busy, message, run };
}
function ActionNote({ message }) {
  return /* @__PURE__ */ u("div", { role: "status", children: message && /* @__PURE__ */ u("p", { class: `note ${message.tone}`, children: message.text }) });
}
const OUTSIDE_RUN_PROBLEM = "A run is already in progress outside Studio. Wait for it to finish before launching here.";
const isOutsideRun = (live, job) => (live == null ? void 0 : live.active) === true && (job == null ? void 0 : job.status) !== "running";
function gearConsequence(gear, pr) {
  if (gear === "queue") return pr ? null : 'Without "Open a pull request on PASS", Gear 2 stops after the first local pass and skips remaining briefs.';
  return gear === "mission" ? "Linked mission commits each passing brick locally on the mission branch, even with PR unchecked." : null;
}
const REFUSED = /refuse to start|queue folder could not be read/;
const UNREADABLE$1 = /^(.+): could not be read safely$/;
const PROTECTED_BRANCHES = ["main", "master", "HEAD"];
function isGitBranch(name) {
  if (/^[-/]|[/.]$|\.\.|@\{|[\x00-\x1f\x7f\s~^:?*[\\]/.test(name)) return false;
  return name.split("/").every((part) => part !== "" && !part.startsWith(".") && !part.endsWith(".lock"));
}
const byFile = (a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0;
function nextBatch(queue) {
  const unreadable = queue.warnings.flatMap((warning) => {
    var _a;
    const file = (_a = UNREADABLE$1.exec(warning)) == null ? void 0 : _a[1];
    return file ? [{ file, title: file, branch: null, eligible: false, previewed: false }] : [];
  });
  const all = [...queue.pending, ...unreadable].sort(byFile);
  return { batch: all.slice(0, queue.maxItems), all };
}
function queueProblem(state, mode) {
  const refusal = state.queue.warnings.find((warning) => REFUSED.test(warning));
  if (refusal) return `The queue would refuse to start: ${refusal}.`;
  const { batch } = nextBatch(state.queue);
  if (batch.length === 0) return "No briefs are queued yet. Your Architect adds them after your GO.";
  const broken = batch.filter((item) => !item.eligible);
  if (broken.length > 0) return `The whole batch would stop before its first step. Fix or remove: ${broken.map((item) => item.title).join(", ")}.`;
  if (mode === "queue") {
    const seen = /* @__PURE__ */ new Set();
    for (const { title, branch } of batch) {
      if (!branch) continue;
      if (PROTECTED_BRANCHES.includes(branch)) return `“${title}” targets ${branch}, which is protected. Give it its own feature branch.`;
      if (!isGitBranch(branch)) return `“${title}” has an invalid branch name (${branch}). Give it a valid one, like feat/my-next-task.`;
      if (seen.has(branch)) return `Two briefs in this batch target the branch ${branch}. Give each brief its own.`;
      seen.add(branch);
    }
  }
  const badModel = state.crewByGear[mode].items.flatMap((item) => [item.builderSlug, item.reviewerSlug]).find((slug) => slug == null ? void 0 : slug.startsWith("-"));
  if (badModel) return `The whole batch would stop before its first step: ${badModel} is not a valid model name.`;
  if (state.crewByGear.queue.unverified) return "A queued brief is too large for Studio to verify. Run this batch from the terminal instead.";
  return null;
}
function hubProjectStatus(project) {
  const eye = project.needsEyeCount;
  if (project.runningJobId !== null || project.liveActive === true) return { label: "Run in progress", tone: "info" };
  if (project.runsStatus === "error" || project.dismissedSettingsStatus === "error") return { label: "History could not be read", tone: "warn" };
  if (!Number.isFinite(eye) || project.statusOk === false) return { label: "Status not fully verified", tone: "muted" };
  if (eye > 0) return { label: `${eye} need${eye === 1 ? "s" : ""} your eye`, tone: "warn" };
  if (project.readyCount > 0) return { label: `${project.readyCount} ready for decision`, tone: "ok" };
  if (project.githubRefreshing === true || project.githubStatus === "loading") return { label: "Checking GitHub…", tone: "info" };
  if (project.activeCount > 0 || project.openPrCount > 0 || (project.staleNeedsEyeCount ?? 0) > 0 || project.dirtyCount > 0) {
    return { label: "Active work", tone: "info" };
  }
  if (project.queuedCount > 0) return { label: `${project.queuedCount} queued`, tone: "info" };
  return project.githubStatus === "ok" ? { label: "No items waiting", tone: "ok" } : { label: "GitHub not verified", tone: "muted" };
}
const BLUEPRINT_SPINE_ANATOMY = [
  {
    id: "01",
    num: "01",
    key: "architect_context",
    title: "Architect Context",
    plainEnglish: "Before writing a single instruction, the Architect maps which files depend on which (1 hop away) and searches real functions offline — zero guessing from memory.",
    realCode: "lib/map.mjs (1-hop import graph + Okapi BM25, max 5,000 files / 512 KiB) · lib/mcp.mjs (5 offline read-only tools, Architect seat ONLY, O_NOFOLLOW + dev/ino root pin).",
    boundary: "Never edits files, never talks to the internet, never wired into Builder or Reviewer."
  },
  {
    id: "02",
    num: "02",
    key: "plan_audit",
    title: "Pre-Build Plan Audit",
    plainEnglish: "Risk-gated (Yellow/Red lanes; skipped on Green). An independent competing model reads the brief cold against the real repo before code is written, blocks genuine [S0]/[S1] flaws, and stamps a cryptographic Brief SHA-256 Acceptance Rubric (3–8 criteria).",
    realCode: "lib/plan-review.mjs (codex exec -s read-only, before/after tamper hash, DEFAULT_MAX_REVISE=3, Architect passes --max-revise 2) → writes .handoff/plan-review.md & .handoff/plan-reviews.jsonl.",
    boundary: "Skipped on Green-lane docs/copy edits. Reviewer is Inspector only — never writes code or rewrites scope without Boss GO."
  },
  {
    id: "03",
    num: "03",
    key: "preflight",
    title: "Preflight & Lock-In",
    plainEnglish: "Before waking the Builder, Project 000 checks the workshop doors: clean branch (never main), exact Brief SHA-256 match, hidden-file baseline, ancestor passing test count, .git config/hooks fingerprint, .codex/config.toml safety, and Push Guard preflight.",
    realCode: "lib/runner.mjs (validateHandoffPaths, validateAttemptLogPath, gitMetaSnapshot, loadTestCountBaseline, loadMatchingAcceptanceRubric, assertSafeProjectCodexConfig, checkBranchPrPushGuard) + lib/queue.mjs batch preflight + macOS caffeinate -i.",
    boundary: "Does not run tests yet; only freezes the clean baseline so nothing can be silently tampered with later."
  },
  {
    id: "04",
    num: "04",
    key: "builder",
    title: "Builder Workbench",
    plainEnglish: "The coding AI builds inside a stripped-down workbench: isolated permissions, zero MCP servers, zero web access, scrubbed environment variables, and Claude's Bash tool locked inside the SawStop OS Sandbox (srt). Outputs a plain-English 30-Second Learning Card.",
    realCode: "lib/runner.mjs (buildClaudeSettings: 72 deny rules, 19 denyRead, 3 allowWrite, 9 denyWrite, deniedDomains: ['*']; scrubbedBuilderEnv; runWithGroupWatchdog).",
    boundary: "srt fences Claude's Bash tool (not the outer claude binary itself); native Read/Edit/Write tools are fenced by the 72 deny rules + post-run guards."
  },
  {
    id: "05",
    num: "05",
    key: "local_fence",
    title: "Local Fence & Deterministic Gates",
    plainEnglish: "Pure deterministic code (zero AI opinion, ~$0) inspects the Builder's work in strict order: .git tamper check → hidden tracked-file check → optional lock_tests → sandboxed project000 check → sandboxed test suite → Test-Skip Radar v2 → Test-Count Delta Guard.",
    realCode: "lib/runner.mjs:4105-4412 (gitTamperReason, inspectHiddenTrackedFiles, runSandboxed, runTestSkipRadar, parseTestCountSummary across node:test, pytest, jest, vitest).",
    boundary: "Radar v2 catches known skip syntax & count drops, not weak assertions that pass vacuously (that's why Node 06 + GHOSTS exist)."
  },
  {
    id: "06",
    num: "06",
    key: "diff_audit",
    title: "Cross-Lab Diff Audit",
    plainEnglish: "A competing lab's model (Codex, strictly read-only) inspects the exact diff, security signals (hidden Unicode/HTML comments, Zone-1 rule edits), and the SHA-256 Acceptance Rubric in one pass — returning VERDICT: PASS or concrete [S0]/[S1] blockers.",
    realCode: "lib/runner.mjs:4414-4665 (codex exec -s read-only --ephemeral --ignore-user-config --ignore-rules --disable hooks/plugins/apps, strict 44-var allowlist env, before/after gitStatusAndDiffHash tamper check).",
    boundary: "Uses Codex's native -s read-only + tamper hash (not srt). Max 2 rounds default (3 hard cap) — never infinite ping-pong."
  },
  {
    id: "07",
    num: "07",
    key: "logbooks",
    title: "Tamper-Locked Logbooks",
    plainEnglish: "Every finished round — including Round-1 catches fixed on Round 2 — is masked for secrets and permanently recorded in the SawStop-locked private Attempt Journal (0600, O_NOFOLLOW, nlink=1), followed by the final summary in the Run Logbook.",
    realCode: ".handoff/attempts.jsonl (per-round record, PR #105) + .handoff/runs.jsonl (per-run summary + Learning Card) + .handoff/live-state.json (live terminal state for Studio SSE).",
    boundary: "Both .handoff/*.jsonl files are local & gitignored (private). Older pre-PR-#105 runs do not have attempts.jsonl rows."
  },
  {
    id: "08",
    num: "08",
    key: "commit_pr",
    title: "Verified Commit, Push Guard & 2-Layer PR",
    plainEnglish: "Only on VERDICT: PASS + --pr. Verifies zero secrets/symlinks/hard-links, confirms the exact reviewed Git tree hash didn't shift (even across pre-commit hooks), confirms no merged/closed PR exists on that branch, pushes the exact full SHA, and opens a 2-Layer PR Learning Card.",
    realCode: "lib/runner.mjs:4667-4847 (SECRET_GUARD_BLOCKED, APPROVED_STATE_CHANGED, git write-tree === approved.tree, checkBranchPrPushGuard, formatTwoLayerPrBody) + lib/queue.mjs:openMissionPr.",
    boundary: "Host-side git commit hooks run outside srt, so Project 000 protects them via pre-run .git fingerprinting + post-commit tree-hash verification."
  },
  {
    id: "09",
    num: "09",
    key: "boss_merge",
    title: "Boss Final Merge GO & Sync",
    plainEnglish: "The human founder reads the 30-Second Learning Card in plain English, checks CI + receipts, clicks Merge on GitHub, and runs project000 sync to pull main, safely prune merged branches, and archive the closed brief.",
    realCode: "Human GitHub Merge + lib/runner.mjs:5300-5417 (project000 sync, archiveClosedBrief, read-only OS/Docs/Milestone INFO nudges).",
    boundary: "Project 000 never merges its own PRs, never pushes directly to main, and never spends money without Boss GO."
  },
  {
    id: "10",
    num: "10",
    key: "compounding_memory",
    title: "Compounding Memory (Kaizen + Ghosts)",
    plainEnglish: "Offline zero-LLM math turns run history into founder wisdom: Wilson 95% CI + Page's CUSUM drift alerts + repeated mistakes + 30-day rule pruning. On demand, 000 / GHOSTS captures fixed bugs and replays them in throwaway sandboxed copies to prove tests still catch them.",
    realCode: "lib/kaizen.mjs (read-only over runs.jsonl + plan-reviews.jsonl) · lib/ghost.mjs + lib/ghost-replay.mjs (capture/list/haunt → PROTECTED / UNPROTECTED / DRIFTED).",
    boundary: 'ghost capture/haunt is currently Standby / On-Demand (not auto-called inside run, queue, or CI yet). v3.0 describes replay honestly as "a selected test failed during replay" until v3.1 Right Alarm.'
  }
];
const STANDBY_SAFEGUARDS = [
  {
    id: "round2_retry",
    name: "Round 2/2 Self-Healing Arc",
    triggersWhen: "Check, test, Radar v2, or Codex Reviewer fails on Round 1",
    rule: "Default max_rounds = 2 (hard cap 3); feeds ≤4,000 test chars or ≤6,000 head-preserved blocker chars back to Builder",
    outcome: "Retries Builder cleanly or escalates to NEEDS_HUMAN"
  },
  {
    id: "watchdog",
    name: "Process-Group Watchdogs",
    triggersWhen: "Idle stdout/disk or wall-clock limit hit",
    rule: "10 min idle (600s) · 60 min step (3600s) · 64 MiB cap · 1500ms PGID reap confirm",
    outcome: "Kills entire process tree (ETIMEDOUT / WATCHDOG_CLEANUP_FAILED)"
  },
  {
    id: "git_tamper",
    name: ".git Metadata Tamper Guard",
    triggersWhen: "Builder or tests alter .git/config, config.worktree, or hooks",
    rule: "2-phase SHA-256 fingerprint (max 5,000 entries, depth 16)",
    outcome: "Immediate BUILDER_GIT_TAMPER with zero further host git calls"
  },
  {
    id: "reviewer_guard",
    name: "Reviewer Tamper & Policy-Refusal Guard",
    triggersWhen: "Read-only Codex alters files (afterHash !== beforeHash) or refuses on policy",
    rule: "Full working-tree SHA-256 + first-person refusal detector outside code fences",
    outcome: "Hard stop (REVIEWER_TAMPER / NEEDS_HUMAN, 0 extra Builder retries)"
  },
  {
    id: "hidden_file_guard",
    name: "Hidden Tracked-File Guard",
    triggersWhen: "--assume-unchanged / --skip-worktree edits or flag toggles",
    rule: "Pure-Node Git blob hashing (≤16 MiB per file) at 6 checkpoints",
    outcome: "Blocks before tests, review, or commit"
  },
  {
    id: "radar_v2",
    name: "Test-Skip Radar v2 & Count Delta Guard",
    triggersWhen: "Undeclared .skip/@pytest.mark.skip, config excludes (-k not), or passing test count drops",
    rule: "10 code patterns + 8 config patterns + ancestor PASS count baseline (node:test/pytest/jest/vitest)",
    outcome: "Hard pre-Codex block unless pre-declared in Brief SHA-256 frontmatter"
  },
  {
    id: "push_guard",
    name: "Merged/Closed-PR Push Guard",
    triggersWhen: "Target branch already has a same-repo MERGED or CLOSED PR",
    rule: "Checked at preflight AND right before git push (timeout 15s)",
    outcome: "Refuses push; directs project000 sync + fresh branch"
  },
  {
    id: "secret_guard",
    name: "SawStop denyWrite & Secret Alias Guard",
    triggersWhen: "Write to .env*, .git/hooks, .git/config, runs.jsonl, attempts.jsonl, or symlink/hard-link",
    rule: "72 Claude deny rules · 19 denyRead · 9 denyWrite · O_NOFOLLOW + nlink === 1",
    outcome: "Kernel EPERM inside srt + preflight SECRET_GUARD_BLOCKED"
  },
  {
    id: "plan_review_loop",
    name: "Plan-Review Loop Breaker",
    triggersWhen: "Repeated REVISE verdicts on the same branch",
    rule: "CLI default DEFAULT_MAX_REVISE = 3 · Architect rule --max-revise 2 (--force override)",
    outcome: "Refuses extra Codex spend; suggests splitting into smaller bricks"
  },
  {
    id: "kaizen_drift",
    name: "Kaizen Drift & Tier 3 Milestone Counter",
    triggersWhen: "Pass rate drops ≥25 pts, duration 2×, CUSUM h ≥ 2.0, or ≥ 15 commits since sweep",
    rule: "Half-split (≥ 6 runs) · CUSUM (k = 0.1, h = 2.0) · Milestone counter (15 commits)",
    outcome: "Calm alert in kaizen, sync, and Studio v3.0"
  },
  {
    id: "os_template_drift",
    name: "Zone-1 OS Template Drift",
    triggersWhen: "Onboarded repo's Zone-1 rules differ from installed CLI template",
    rule: "Offline compare of 5 Zone-1 files (preserving <!-- PROJECT-SPECIFIC --> blocks)",
    outcome: "Calm INFO nudge in check/doctor → project000 upgrade . --commit"
  },
  {
    id: "ghosts",
    name: "000 / GHOSTS On-Demand Fire Drill",
    triggersWhen: "Founder runs project000 ghost haunt (full or --changed 1-hop seams)",
    rule: "Throwaway /tmp snapshot (max 10,000 files / 128 MiB), 30s default timeout, srt enforced",
    outcome: "Green = PROTECTED · Red = UNPROTECTED · Amber = DRIFTED",
    onDemand: true
  }
];
const THREE_WALL_BOUNDARY = [
  {
    wall: "Wall 1 · SawStop OS Sandbox (srt)",
    runsInside: "Claude's Bash tool, Step 2 project000 check & --test-cmd, project000 ghost haunt replays",
    enforces: 'OS kernel denies reading 19 .env*/credential paths, restricts writes to [".", "/tmp", "/private/tmp"] minus 9 denyWrite paths (incl. .git/hooks, runs.jsonl, attempts.jsonl), blocks local port binding & AppleEvents, blocks network unless allow_domains: opt-in.',
    doesNotEnforce: "Does not wrap the outer claude binary itself (fenced by 72 deny rules + env scrub + post-run guards), does not wrap codex exec (uses Codex -s read-only + 44-var allowlist + tamper hash), unavailable on native Windows, and does not protect repos located inside /tmp."
  },
  {
    wall: "Wall 2 · Linux CI (.github/workflows/ci.yml)",
    runsInside: "Fresh ubuntu-latest VM on Node 22 on every PR and push to main",
    enforces: "Runs node bin/project000.mjs check . --strict (Layer 1/2 hygiene, ≤ 200 lines, zero dead paths, zero tracked .env/.handoff/) + full npm test suite on clean Linux.",
    doesNotEnforce: "Does not run srt, ghost haunt, Test-Skip Radar v2, Test-Count Delta Guard, plan-review, or AI code review."
  },
  {
    wall: "Wall 3 · Bare-Host MacBook (Host Process)",
    runsInside: "project000 Node CLI, git (core.fsmonitor=false), gh, studio (127.0.0.1 loopback + CSRF checks), ui-check, mcp, workbook, sync",
    enforces: "Owns .handoff/runs.jsonl, .handoff/attempts.jsonl, verified Git commits (write-tree === approved.tree), exact-SHA git push, gh pr create, and macOS caffeinate -i. Builder never gets commit/push authority; Boss owns GitHub Merge GO.",
    doesNotEnforce: "No OS sandbox around git commit pre-commit hooks (mitigated by 2-phase .git tamper fingerprint + post-commit tree-hash check), studio, ui-check, or explicit --sandbox none runs."
  }
];
const GHOST_REPLAY_DISCLAIMER = "a selected test failed during replay";
const ROUND_HISTORY_MISSING_NOTE = "Round-level history not recorded";
const text = (v) => typeof v === "string" ? v.trim() : "";
const plain = (v) => text(v).replace(/\*\*|`/g, "").trim();
const finite = (v) => typeof v === "number" && Number.isFinite(v) ? v : null;
const listOf = (v) => Array.isArray(v) ? v : [];
const parseMs = (v) => typeof v === "string" ? finite(Date.parse(v)) : null;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
function fmtDuration(ms) {
  const value = finite(ms);
  if (value === null || value < 0) return "—";
  const totalSeconds = Math.floor(value / 1e3);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds % 3600 / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return minutes > 0 ? `${minutes}m ${totalSeconds % 60}s` : `${totalSeconds}s`;
}
function fmtRelative(iso, nowMs) {
  const then = parseMs(iso);
  if (then === null || finite(nowMs) === null) return "—";
  const minutes = Math.floor((nowMs - then) / 6e4);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ago`;
  const days = Math.floor(minutes / (24 * 60));
  return days < 30 ? `${days}d ago` : new Date(then).toISOString().slice(0, 10);
}
const PAUSED_VERDICTS = /* @__PURE__ */ new Set(["DRY_RUN", "STOPPED", "SKIPPED", "STASHED", "PAUSED"]);
const ISSUE_BY_VERDICT = /* @__PURE__ */ new Map([
  ["DRY_RUN", "Practice run only — nothing was changed."],
  ["WATCHDOG_CLEANUP_FAILED", "A background process could not be confirmed stopped. Check for leftover processes before retrying."],
  ["BUILDER_GIT_TAMPER", "Protected Git settings changed during the build, so the run stopped at once for safety."],
  ["REVIEWER_TAMPER", "Files changed during the read-only review, so the result was set aside for safety."],
  ["SECRET_GUARD_BLOCKED", "A safety guard blocked the commit because a protected file was involved."],
  ["PR_ERROR", "The work passed review, but opening the pull request did not succeed."],
  ["APPROVED_STATE_CHANGED", "The code no longer matched what was approved, so this run pushed nothing. Check the branch before running it again."],
  ["BRANCH_INTEGRITY_FAILED", "Something changed underneath the run, so it stopped safely before merging anything."],
  ["QUEUE_BRIEF_CHANGED", "Something changed underneath the run, so it stopped safely before merging anything."]
]);
function plainIssue(run) {
  const verdict = text(run.verdict);
  const issue = text(run.issue);
  const known2 = ISSUE_BY_VERDICT.get(verdict);
  if (known2) return known2;
  if (PAUSED_VERDICTS.has(verdict)) return "This task was paused before it finished. Nothing was merged.";
  if (verdict === "BUILDER_ERROR") {
    return /timed out/i.test(issue) ? "The Builder ran out of time before finishing. Nothing was merged." : "The Builder hit a tool problem before finishing. Nothing was merged.";
  }
  if (/^reviewer policy refusal\b/i.test(issue)) return "The Reviewer declined to review this change, so nothing was approved.";
  if (verdict === "REVIEWER_ERROR" || /^reviewer (?:error|timed out)/i.test(issue)) return "The Reviewer could not finish its check. Nothing was merged — try again.";
  if (/reviewer skipped|test-skip radar|test-count guard|locked test file|local verification|HEAD\/branch moved/i.test(issue)) {
    return "Local checks or safety guards blocked this run before it reached the Reviewer. Nothing was merged.";
  }
  if (/^reviewer FAIL:/i.test(issue) || /^Reviewer still FAIL\b/i.test(issue)) return "The Reviewer found problems that still need fixing. Nothing was merged.";
  return "This run stopped and needs a look. Nothing was merged.";
}
function runTitle(run) {
  var _a;
  const fileName = text(run.brief).split("/").pop() ?? "";
  const brief = fileName.replace(/\.md$/i, "").replace(/^\d+[-_.\s]+/, "").replace(/[-_]+/g, " ").trim();
  const fromBrief = /^(?:builder|brief)$/i.test(brief) ? "" : brief.charAt(0).toUpperCase() + brief.slice(1);
  const title = plain(run.title) || fromBrief || plain((_a = run.learning) == null ? void 0 : _a.what) || text(run.branch) || "Builder run";
  return title.length > 140 ? `${title.slice(0, 139).trimEnd()}…` : title;
}
const GITHUB_PR_URL$1 = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)\/?$/;
const prNumberOf = (url) => {
  var _a;
  return finite(Number(((_a = GITHUB_PR_URL$1.exec(url)) == null ? void 0 : _a[1]) ?? NaN));
};
function cardPr(run) {
  const board = run.board;
  const pr = (board == null ? void 0 : board.pr) ?? null;
  const ownUrl = text(run.pr_url);
  let number = finite(pr == null ? void 0 : pr.number);
  let urls = [text(pr == null ? void 0 : pr.url), ownUrl];
  if ((board == null ? void 0 : board.verifiedMerge) && board.mode === "closed") {
    const mergedMs = parseMs(pr == null ? void 0 : pr.mergedAt);
    const runMs = parseMs(run.timestamp);
    const proves = (pr == null ? void 0 : pr.state) === "MERGED" && mergedMs !== null && runMs !== null && mergedMs > runMs && (!ownUrl || ownUrl === text(pr.url));
    const labelled = /PR #(\d+)$/.exec(text(board.resolvedLabel));
    number = labelled ? Number(labelled[1]) : proves ? number : null;
    if (!proves) urls = urls.filter((url2) => url2 !== text(pr == null ? void 0 : pr.url) || prNumberOf(url2) === number);
  }
  const url = urls.find((u2) => GITHUB_PR_URL$1.test(u2) && (number === null || prNumberOf(u2) === number)) ?? null;
  return { number, url };
}
function presentFace(run) {
  var _a, _b, _c, _d, _e, _f;
  const pr = Number.isInteger((_b = (_a = run.board) == null ? void 0 : _a.pr) == null ? void 0 : _b.number) ? `PR #${(_c = run.board.pr) == null ? void 0 : _c.number}` : "PR";
  const active = (label, tone, summary) => ({ kind: "active", label, tone, summary });
  switch ((_d = run.board) == null ? void 0 : _d.status) {
    case "ready": {
      const ready = (tone, summary) => ({ kind: "ready-to-merge", label: `${pr} Ready for Decision`, tone, summary });
      const unchecked = "Local checks and review passed. Confirm GitHub CI, then merge.";
      const readiness2 = run.board.mergeReadiness;
      if (!readiness2) return ready("ok", unchecked);
      if (readiness2.eligible === true) return ready("ok", plain(readiness2.reason) || "All GitHub CI checks passed and the reviewed commit matches.");
      const broken = readiness2.reasonCode === "ci_failing" || readiness2.reasonCode === "merge_conflict";
      return ready(broken ? "warn" : "info", plain(readiness2.reason) || unchecked);
    }
    case "parked":
      return { kind: "needs-attention", label: "Work Parked · Review Needed", tone: "warn", summary: "Unfinished work from a queue run is parked in a local Git stash on this branch." };
    case "passed_local":
      return active("Passed Locally", "ok", "Checks and review passed on this machine. No pull request is recorded yet.");
    case "pr_unverified":
      return active("Review Passed · PR Unverified", "info", "Review passed, but GitHub could not confirm the pull request right now.");
    case "pr_not_open":
      return active("Review Passed · PR Not Open", "muted", "Review passed, but its pull request is not open on GitHub.");
    case "pr_draft":
      return active(`${pr} Draft`, "muted", "This pull request is still a draft.");
    case "changes_since_review":
      return active(`${pr} Open · Updated Since Last Run`, "info", "New code was pushed after the review, so that review no longer covers it.");
    case "pr_unreviewed":
      return active(`${pr} Open · Not the Reviewed Code`, "warn", "The open pull request is not the code this run reviewed.");
    case "pr_open":
      return active(`${pr} Open`, "muted", "Open on GitHub with no Studio run recorded for it.");
    default:
      if (((_e = run.board) == null ? void 0 : _e.pr) && run.board.codeUpdatedSinceRun) {
        return active(`${pr} Open · Updated Since Last Run`, "info", "New code was pushed after this run stopped, so its result no longer describes the pull request.");
      }
      if (((_f = run.board) == null ? void 0 : _f.stale) === true) return active("Older unresolved", "muted", plainIssue(run));
      return { kind: "needs-attention", label: "Needs Your Eye", tone: "warn", summary: plainIssue(run) };
  }
}
function canMergeBoardItem(item) {
  var _a, _b, _c;
  const board = (_a = item.run) == null ? void 0 : _a.board;
  const head = (_b = board == null ? void 0 : board.pr) == null ? void 0 : _b.headRefOid;
  return item.kind === "ready-to-merge" && (board == null ? void 0 : board.status) === "ready" && ((_c = board.mergeReadiness) == null ? void 0 : _c.eligible) === true && item.prNumber !== null && Number.isSafeInteger(item.prNumber) && item.prNumber > 0 && typeof head === "string" && /^[0-9a-f]{40}$/i.test(head);
}
const PASSED_STATUSES = /* @__PURE__ */ new Map([
  ["passed_local", "Checks and review passed on this machine. No pull request is recorded yet."],
  ["pr_unverified", "Review passed, but GitHub could not confirm the pull request right now."],
  ["pr_not_open", "Review passed, but its pull request is not open on GitHub."],
  ["ready", "Checks and review passed."]
]);
function dismissedSummary(run) {
  var _a;
  const passed = PASSED_STATUSES.get(run.board.originalStatus ?? "");
  if (run.verdict !== "PASS" && passed === void 0) return plainIssue(run);
  return plain((_a = run.learning) == null ? void 0 : _a.what) || (passed ?? "Checks and review passed.");
}
function pastFace(run) {
  var _a;
  const board = run.board;
  if ((board == null ? void 0 : board.mode) === "dismissed" || (board == null ? void 0 : board.dismissed) === true) return { kind: "past", label: "Dismissed", tone: "muted", summary: dismissedSummary(run) };
  const learned = plain((_a = run.learning) == null ? void 0 : _a.what);
  const summary = (fallback) => run.verdict === "PASS" && learned ? learned : fallback;
  const past = (label, tone, fallback) => ({ kind: "past", label, tone, summary: summary(fallback) });
  if ((board == null ? void 0 : board.resolved) && board.verifiedMerge) return past(text(board.resolvedLabel) || "Resolved", "ok", "This run stopped before passing; its branch was merged later.");
  if ((board == null ? void 0 : board.resolved) && board.mode === "superseded") return past(text(board.resolvedLabel) || "Resolved", "ok", "This run stopped before passing; the work on its branch passed or merged later.");
  if (board == null ? void 0 : board.verifiedMerge) {
    const { number } = cardPr(run);
    return past(number === null ? "Merged" : `Merged (PR #${number})`, "ok", "Merged, with proof from Git or GitHub.");
  }
  if ((board == null ? void 0 : board.closedReason) === "pr_closed") return past("Closed without merge", "muted", "The pull request was closed without merging.");
  if ((board == null ? void 0 : board.mergedAfterReview) === true || (board == null ? void 0 : board.status) === "merged_unverified") {
    const { number } = cardPr(run);
    return {
      kind: "past",
      label: number === null ? "Merged · Changed after review" : `PR #${number} Merged · Changed after review`,
      tone: "warn",
      summary: "This pull request merged on GitHub with a different commit than the one Studio reviewed."
    };
  }
  if ((board == null ? void 0 : board.closedReason) === "merged") return past("Closed · Merge not verified", "muted", "The branch looks merged, but this exact run could not be matched to it.");
  if ((board == null ? void 0 : board.mode) === "closed") return past("Branch no longer local", "muted", "The branch is no longer on this machine. No merge was confirmed.");
  if ((board == null ? void 0 : board.mode) === "superseded") return past("Older attempt", "muted", "A newer run exists on this branch.");
  return past("Paused", "muted", plainIssue(run));
}
function boardItem(run, face) {
  var _a, _b, _c;
  const pr = ((_a = run.board) == null ? void 0 : _a.pr) ?? null;
  const shown = cardPr(run);
  const branch = text(run.branch) || null;
  const serverKey = typeof ((_b = run.board) == null ? void 0 : _b.runKey) === "string" && run.board.runKey.length > 0 ? run.board.runKey : "";
  return {
    key: serverKey || (((_c = run.board) == null ? void 0 : _c.kind) === "pr" ? `pr|${(pr == null ? void 0 : pr.url) || run.pr_url || run.branch || ""}` : `${run.branch ?? ""}|${run.timestamp ?? ""}`),
    ...face,
    title: runTitle(run),
    branch,
    prNumber: shown.number,
    prUrl: shown.url,
    timestamp: text(run.timestamp) || null,
    run
  };
}
const PRESENT_ORDER = { running: 0, "needs-attention": 1, "ready-to-merge": 2, active: 3, past: 4 };
function bucketBoardRuns(state) {
  var _a, _b, _c, _d;
  const present = listOf(state == null ? void 0 : state.activeRuns).map((run) => boardItem(run, presentFace(run)));
  const job = state == null ? void 0 : state.job;
  if ((job == null ? void 0 : job.status) === "running") {
    present.push({
      key: `job|${job.jobId}`,
      kind: "running",
      title: job.mode === "plan-review" ? "Plan review in progress" : "Run in progress",
      label: "Running",
      tone: "info",
      summary: job.stopping ? "Stopping safely now." : "Working now. No result is recorded yet.",
      branch: text(job.branch) || null,
      prNumber: null,
      prUrl: null,
      timestamp: text(job.startedAt) || null,
      run: null
    });
  }
  present.sort((a, b) => PRESENT_ORDER[a.kind] - PRESENT_ORDER[b.kind]);
  const future = [];
  const cycles = listOf((_a = state == null ? void 0 : state.cycles) == null ? void 0 : _a.cycles).filter((c) => c.status === "active");
  const cycle = cycles.find((c) => {
    var _a2;
    return c.id === ((_a2 = state == null ? void 0 : state.cycles) == null ? void 0 : _a2.activeCycleId);
  }) ?? cycles[0];
  if (plain(cycle == null ? void 0 : cycle.northStar)) future.push({ key: "north-star", kind: "north-star", title: plain(cycle == null ? void 0 : cycle.northStar), summary: plain(cycle == null ? void 0 : cycle.cycleTitle) || "Current cycle" });
  else if (cycle) future.push({ key: "cycle", kind: "cycle", title: plain(cycle.cycleTitle) || "Current cycle", summary: "Current cycle, no North Star set yet" });
  if (plain(state == null ? void 0 : state.activeTask)) future.push({ key: "next-priority", kind: "next-priority", title: plain(state == null ? void 0 : state.activeTask), summary: "Next priority" });
  listOf((_b = state == null ? void 0 : state.futureTasks) == null ? void 0 : _b.open).forEach((task, i) => {
    if (plain(task)) future.push({ key: `planned|${i}`, kind: "planned", title: plain(task), summary: "Planned, not started" });
  });
  const listed = new Set(future.filter((item) => item.kind === "next-priority" || item.kind === "planned").map((item) => item.title));
  listOf(cycle == null ? void 0 : cycle.weeks).forEach((week, w) => {
    listOf(week.items).forEach((item, i) => {
      const title = plain(item.title);
      if (item.done || !title || listed.has(title)) return;
      future.push({ key: `cycle|${w}|${i}`, kind: "planned", title, summary: `Planned for ${plain(week.label) || "this cycle"}` });
    });
  });
  for (const item of listOf((_c = state == null ? void 0 : state.queue) == null ? void 0 : _c.pending)) {
    future.push({
      key: `queued|${item.file}`,
      kind: "queued",
      title: plain(item.title) || item.file,
      summary: item.eligible ? "Waiting in the queue" : "In the queue, but not ready to run yet"
    });
  }
  const past = listOf(state == null ? void 0 : state.historyRuns).map((run) => boardItem(run, pastFace(run)));
  const count2 = (kind) => present.filter((item) => item.kind === kind).length;
  return {
    present,
    future,
    past,
    counts: {
      running: count2("running"),
      needsAttention: count2("needs-attention"),
      readyToMerge: count2("ready-to-merge"),
      active: count2("active"),
      planned: future.filter((item) => item.kind === "planned" || item.kind === "queued").length,
      // The server sends only the newest history items but counts all of them.
      past: Math.max(past.length, finite((_d = state == null ? void 0 : state.boardSummary) == null ? void 0 : _d.historyCount) ?? 0)
    }
  };
}
function canDismissBoardItem(item, checkingGithub = false) {
  var _a;
  const board = (_a = item.run) == null ? void 0 : _a.board;
  return !checkingGithub && item.kind !== "running" && typeof (board == null ? void 0 : board.runKey) === "string" && board.runKey.length > 0 && board.dismissable === true;
}
function dismissedBoardItems(runs) {
  return listOf(runs).map((run) => boardItem(run, pastFace(run)));
}
const utf8Bytes = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
function chunkDismissKeys(keys, maxCount = 100, maxUtf8Bytes = 48 * 1024) {
  const emptyBytes = utf8Bytes({ keys: [] });
  const chunks = [];
  let chunk = [];
  let bytes = emptyBytes;
  for (const key of new Set(keys)) {
    if (typeof key !== "string" || key.length === 0) continue;
    const keyBytes = utf8Bytes(key);
    if (chunk.length > 0 && (chunk.length >= maxCount || bytes + 1 + keyBytes > maxUtf8Bytes)) {
      chunks.push(chunk);
      chunk = [];
      bytes = emptyBytes;
    }
    bytes += keyBytes + (chunk.length > 0 ? 1 : 0);
    chunk.push(key);
  }
  if (chunk.length > 0) chunks.push(chunk);
  return chunks;
}
const ORPHAN_REASONS = /* @__PURE__ */ new Map([
  ["protected_active", "Now has an open pull request or parked stash"],
  ["closed_or_superseded", "Branch already merged, closed, or superseded"]
]);
function orphanDismissedLabel(orphan) {
  const name = plain(orphan.title) || text(orphan.branch);
  const reason = ORPHAN_REASONS.get(orphan.reason) ?? "Older dismissed item (no longer on the board)";
  return name ? `${name} · ${reason}` : reason;
}
const cleanupUnconfirmed = (job) => Boolean(job && (job.cleanupWarning || job.forcedKill));
function endedUnclean(job) {
  return job !== null && job.status !== "running" && (job.status !== "done" || job.cancelled || cleanupUnconfirmed(job));
}
function evaluatePlanApproval(review, expectedBranch) {
  var _a;
  const not = (label, tone = "warn") => ({ eligible: false, label, tone });
  if (!review) return not("Not checked yet", "muted");
  if (!review.briefHashMatches) return not("Brief changed since its check");
  const verdict = (_a = review.verdict) == null ? void 0 : _a.toUpperCase();
  if (verdict === "REVISE") return not("Changes requested");
  if (verdict !== "APPROVE") return not("Did not finish");
  if (expectedBranch && review.branch !== expectedBranch) return not("Approved for another branch");
  if (!review.rubricEligibleBase || !(review.criteriaCount > 0)) return not("Approved (no acceptance checklist)");
  return { eligible: true, label: "Approved", tone: "ok" };
}
function currentPlanApproval(review, expectedBranch, refreshing) {
  return refreshing ? { eligible: false, label: "Reading the saved result", tone: "muted" } : evaluatePlanApproval(review, expectedBranch);
}
const CONFIDENCE_MIN_RUNS = 10;
function confidenceBadge(tier, runs) {
  const n = finite(runs);
  const supported = tier ? tier === "supported" && (n === null || n >= CONFIDENCE_MIN_RUNS) : n !== null && n >= CONFIDENCE_MIN_RUNS;
  return supported ? { label: "Supported (10+)", tone: "ok" } : { label: "Early Sample (<10)", tone: "warn" };
}
function formatKaizenModelName(slug) {
  const name = text(slug);
  if (!name || name === "(not recorded)") return "Model not recorded";
  const claude = /^claude-(opus|sonnet|fable|haiku)-(\d+)(?:[-.](\d{1,2}))?$/i.exec(name);
  if (claude) return `Claude ${claude[1][0].toUpperCase()}${claude[1].slice(1).toLowerCase()} ${claude[2]}${claude[3] ? `.${claude[3]}` : ""}`;
  const gpt = /^gpt-(\d+(?:\.\d+)?)-([a-z0-9-]+)$/i.exec(name);
  if (gpt) {
    const suffix = gpt[2].split("-").map((p) => /^[a-z]/i.test(p) ? p[0].toUpperCase() + p.slice(1).toLowerCase() : p).join(" ");
    return `GPT-${gpt[1]} ${suffix}`;
  }
  return /\s/.test(name) ? name : "Custom model";
}
function plainCusumSummary(alert) {
  const baseline = finite(alert.baseline_pct);
  const recent = finite(alert.recent_pct);
  const runs = finite(alert.runs) ?? "recorded";
  if (baseline === null || recent === null) return "A shift in first-try approvals was flagged — open Developer View for details.";
  if (recent < baseline) return `First-try approvals fell from a ${baseline}% baseline to ${recent}% across the rest of the ${runs} runs.`;
  return `A drop in first-try approvals was flagged during the ${runs} runs (aggregate ${recent}% after the ${baseline}% baseline — open Developer View for when it triggered).`;
}
function plainDriftAlert(raw) {
  const unknown = "Recent performance shifted compared with earlier runs — open Developer View for details.";
  const alert = /^(builder|reviewer) \((\(not recorded\)|[^)]*)\):\s*(.+)$/.exec(text(raw));
  if (!alert) return { heading: "Crew pace shifted", body: unknown };
  const [, seat, model, detail] = alert;
  const heading = `${seat === "builder" ? "Builder" : "Reviewer"} · ${formatKaizenModelName(model)}`;
  const rate = /^whole-run Round-1 pass rate dropped (\d+%) → (\d+%)/.exec(detail);
  if (rate) return { heading, body: `First-try approvals dropped from ${rate[1]} to ${rate[2]} compared with earlier runs.` };
  const time = /^end-to-end median duration jumped ([^→]+?) → (.+)$/.exec(detail);
  if (time) return { heading, body: `Typical run time jumped from ${time[1].trim()} to ${time[2].trim()}.` };
  return { heading, body: unknown };
}
function plainUpkeepSummary(pruneCheck, milestoneAudit) {
  const size = (value) => Array.isArray(value) ? value.length : 0;
  const lines = finite(pruneCheck.layer1_lines);
  const limit = finite(pruneCheck.layer1_limit);
  const stale = size(pruneCheck.stale_custom_files);
  const unverified = size(pruneCheck.unverified_custom_files);
  const warnings = size(pruneCheck.warnings);
  const rulesFace = () => {
    if (warnings > 0) return { badge: "Needs a check", tone: "warn", plain: "Some project rule files could not be read cleanly — open Developer View for details." };
    if (lines !== null && limit !== null && lines > limit) {
      return { badge: "Over budget", tone: "warn", plain: "Your core project rules have grown past their compact size target — trim older notes to keep AI context sharp." };
    }
    if (stale > 0 || unverified > 0) {
      const plain2 = stale > 0 && unverified > 0 ? "Some custom rule files have not been refreshed in a while, and some are missing renewal info." : stale > 0 ? "Some custom rule files have not been refreshed in a while — worth a quick check." : "Some custom rule files are missing renewal info — worth a quick check.";
      return { badge: "Worth a look", tone: "warn", plain: plain2 };
    }
    if (lines === null) return { badge: "Not known", tone: "", plain: "Core project rules could not be checked for this project." };
    return { badge: "Healthy", tone: "ok", plain: "Core project rules are within their compact size target (no stale-file or reading issues reported)." };
  };
  const extras = [
    stale > 0 ? `, ${stale} stale custom file(s)` : "",
    unverified > 0 ? `, ${unverified} custom file(s) missing renewal info` : "",
    warnings > 0 ? `, ${warnings} warning(s)` : ""
  ].join("");
  const commits = finite(milestoneAudit.commits);
  const auditFace = () => {
    if (milestoneAudit.due === true) return { badge: "Audit due", tone: "warn", plain: "Enough changes have piled up for a full whole-project audit before shipping more features." };
    if (commits !== null) return { badge: "On track", tone: "ok", plain: "On track — no whole-project audit is due yet." };
    return { badge: "Not known", tone: "", plain: "Commit history could not be checked for the next whole-project audit." };
  };
  return {
    rules: { ...rulesFace(), dev: `Core rules use ${lines ?? "—"} of ${limit ?? "—"} lines${extras}.` },
    audit: {
      ...auditFace(),
      dev: commits !== null ? `${commits} of ${finite(milestoneAudit.threshold) ?? "—"} commits toward the next whole-project audit.` : "Commit history could not be checked toward the next whole-project audit."
    }
  };
}
const NODE_TONE = { completed: "ok", blocked: "err", pending: "info", skipped: "muted", unrecorded: "muted" };
const SAFEGUARD_BY_TRIGGER = /* @__PURE__ */ new Map([
  ["round2_retry", "round2_retry"],
  ["watchdog", "watchdog"],
  ["git_tamper", "git_tamper"],
  ["reviewer_tamper", "reviewer_guard"],
  ["policy_refusal", "reviewer_guard"],
  ["hidden_file_guard", "hidden_file_guard"],
  ["radar_v2", "radar_v2"],
  ["test_count_guard", "radar_v2"],
  ["push_guard", "push_guard"],
  ["secret_guard", "secret_guard"]
]);
const STAGE_LABELS = /* @__PURE__ */ new Map([
  ["pre_build", "Before the build"],
  ["builder", "Builder"],
  ["local_verification", "Local checks and tests"],
  ["radar", "Test-skip and test-count guards"],
  ["pre_review", "Before the review"],
  ["reviewer", "Reviewer"]
]);
function roundStep(attempt) {
  const stage = STAGE_LABELS.get(text(attempt.stage)) ?? "Stage not recorded";
  const outcome = text(attempt.outcome) || "Not recorded";
  const passed = outcome === "PASS";
  const stopped = outcome === "FAIL" ? "sent this round back" : outcome === "ERROR" ? "stopped on an error" : "has no clear result recorded";
  return {
    round: finite(attempt.attempt),
    maxRounds: finite(attempt.max_rounds),
    stage,
    outcome,
    tone: passed ? "ok" : outcome === "FAIL" ? "warn" : outcome === "ERROR" ? "err" : "muted",
    summary: passed ? `${stage}: passed` : `${stage}: ${stopped}`,
    duration: fmtDuration(finite(attempt.duration_ms)),
    timestamp: text(attempt.timestamp) || null
  };
}
const PLAN_REVISE_LIMIT = 3;
function firstPlanReviseLimitIndex(reviews) {
  const localStreaks = /* @__PURE__ */ new Map();
  return listOf(reviews).findIndex((review) => {
    const revise = review.verdict === "REVISE";
    if (review.branch_revise_streak !== void 0) return revise && (finite(review.branch_revise_streak) ?? 0) >= PLAN_REVISE_LIMIT;
    const branch = text(review.branch);
    if (!branch) return false;
    if (revise) localStreaks.set(branch, (localStreaks.get(branch) ?? 0) + 1);
    else if (review.verdict === "APPROVE") localStreaks.set(branch, 0);
    return revise && (localStreaks.get(branch) ?? 0) >= PLAN_REVISE_LIMIT;
  });
}
const planReviseLimitReached = (reviews) => firstPlanReviseLimitIndex(reviews) !== -1;
function summarizePlaybackItem(item) {
  const steps = new Map(listOf(item == null ? void 0 : item.spine_nodes).map((step) => [step.id, step]));
  const nodes = BLUEPRINT_SPINE_ANATOMY.map(({ id, num: num2, key, title }) => {
    const step = steps.get(id);
    const status = step && Object.hasOwn(NODE_TONE, step.status) ? step.status : "unrecorded";
    return { id, num: num2, key, title, status, tone: NODE_TONE[status], detail: text(step == null ? void 0 : step.detail) || "Not recorded" };
  });
  const fired = new Set(listOf(item == null ? void 0 : item.standby_triggered).map((trigger) => SAFEGUARD_BY_TRIGGER.get(trigger)));
  if ((item == null ? void 0 : item.verdict) === "BUILDER_GIT_TAMPER") fired.add("git_tamper");
  if (planReviseLimitReached(item == null ? void 0 : item.plan_reviews)) fired.add("plan_review_loop");
  const hasRoundHistory = (item == null ? void 0 : item.has_round_history) === true;
  return {
    nodes,
    activeStandbyIds: STANDBY_SAFEGUARDS.map((s) => s.id).filter((id) => fired.has(id)),
    hasRoundHistory,
    // Partial history keeps the server's own note, such as "Only 1 of 2 rounds recorded".
    roundHistoryNote: hasRoundHistory ? text(item == null ? void 0 : item.round_history_note) || null : ROUND_HISTORY_MISSING_NOTE,
    rounds: hasRoundHistory ? listOf(item == null ? void 0 : item.attempts).map(roundStep) : []
  };
}
const WATCHDOG_ISSUE_RE = /^(?:builder|reviewer|local verification) (?:timed out|watchdog cleanup failed)|^(?:working tree changed during|incomplete tamper snapshot).* AND watchdog could not confirm/i;
const HIDDEN_FILE_ISSUE_RE = /^hidden tracked-file guard blocked/i;
const RADAR_ISSUE_RE = /^(?:test-skip radar|test-count guard) blocked/i;
const POST_BUILD_GUARDS$1 = /* @__PURE__ */ new Set(["HIDDEN_FILE_GUARD", "LOCK_TESTS_ERROR", "LOCKED_TESTS_MODIFIED"]);
const STAGE_NODE$1 = /* @__PURE__ */ new Map([
  ["pre_build", "04"],
  ["builder", "04"],
  ["local_verification", "05"],
  ["radar", "05"],
  ["pre_review", "06"],
  ["reviewer", "06"]
]);
const roundNodeId = (attempt) => attempt.stage === "builder" && POST_BUILD_GUARDS$1.has(attempt.reason_code) ? "05" : STAGE_NODE$1.get(attempt.stage) ?? "04";
function attemptSafeguards(attempt, index) {
  const code = String(attempt.reason_code ?? "");
  const issue = String(attempt.issue ?? "");
  const round = attempt.attempt === null ? NaN : Number(attempt.attempt);
  const proof = [
    ["round2_retry", Number.isFinite(round) ? round >= 2 : index >= 1],
    ["watchdog", /^WATCHDOG_CLEANUP_FAILED$|_TIMEOUT$/.test(code) || WATCHDOG_ISSUE_RE.test(issue)],
    ["reviewer_guard", /^REVIEWER_TAMPER$|^REVIEWER_POLICY_REFUSAL$/.test(code)],
    ["hidden_file_guard", code === "HIDDEN_FILE_GUARD" || HIDDEN_FILE_ISSUE_RE.test(issue)],
    ["radar_v2", /^TEST_SKIP_RADAR$|^TEST_COUNT_GUARD$/.test(code) || RADAR_ISSUE_RE.test(issue)],
    ["git_tamper", code === "BUILDER_GIT_TAMPER"],
    ["secret_guard", code === "SECRET_GUARD_BLOCKED"]
  ];
  return proof.filter(([, proven]) => proven).map(([id]) => id);
}
function fallbackStation(id, nodes) {
  var _a, _b;
  const statusOf = (nodeId) => {
    var _a2;
    return (_a2 = nodes.find((node) => node.id === nodeId)) == null ? void 0 : _a2.status;
  };
  const usual = () => {
    switch (id) {
      case "plan_review_loop":
        return "02";
      case "radar_v2":
        return "05";
      case "reviewer_guard":
        return "06";
      case "watchdog":
        return ["06", "05", "04"].find((nodeId) => statusOf(nodeId) === "blocked") ?? "04";
      // Local checks passed and the commit step stopped: the guard fired after the review.
      case "hidden_file_guard":
        return statusOf("05") === "completed" && statusOf("08") === "blocked" ? "08" : "05";
      case "push_guard":
        return "08";
      case "secret_guard":
        return statusOf("08") === "skipped" ? "05" : "08";
      default:
        return "04";
    }
  };
  const station = usual();
  if (statusOf(station) !== "skipped") return station;
  return ((_a = nodes.find((node) => node.status === "blocked")) == null ? void 0 : _a.id) ?? ((_b = nodes.filter((node) => node.id <= "07" && node.status !== "skipped").at(-1)) == null ? void 0 : _b.id) ?? "07";
}
const REPLAY_STATE = {
  completed: "passed",
  blocked: "blocked",
  pending: "waiting",
  skipped: "skipped",
  unrecorded: "unrecorded"
};
const NOT_REACHED = { state: "waiting", detail: "Not reached yet in this replay." };
function recordedReplayFace(item, node) {
  var _a, _b;
  const state = REPLAY_STATE[node.status];
  if (node.id === "09" && ((_a = item.linked_pr) == null ? void 0 : _a.merged_after_review) === true) {
    return { state, label: "Merged · Changed after review", detail: "Merged on GitHub with a different commit than Studio reviewed." };
  }
  return node.id === "09" && ((_b = item.linked_pr) == null ? void 0 : _b.pr_state) === "MERGED" ? { state, label: "Merged", detail: "Merged on GitHub (local Sync not verified from logs)." } : { state, detail: node.detail };
}
function planReviewFace(verdict) {
  if (verdict === "APPROVE") return { state: "passed", detail: "This plan review approved the plan." };
  if (verdict === "REVISE") return { state: "blocked", label: "Changes requested", detail: "This plan review asked for changes." };
  return { state: "unrecorded", detail: "This plan review has no clear result." };
}
function buildPlaybackReplay(item, summary) {
  const reviews = listOf(item.plan_reviews);
  const attempts = listOf(item.attempts).slice(0, summary.rounds.length);
  const steps = summary.nodes.flatMap(({ id }) => {
    const station = { kind: "station", nodeId: id };
    if (id === "02") return [station, ...reviews.map((_2, index) => ({ kind: "plan_review", nodeId: "02", index }))];
    if (id === "03") return [station, ...attempts.map((attempt, index) => ({ kind: "round", nodeId: roundNodeId(attempt), index }))];
    return [station];
  });
  const lastStep = steps.length - 1;
  const clamp = (i) => Number.isNaN(i) ? 0 : Math.min(lastStep, Math.max(0, Math.trunc(i)));
  const stationStep = (nodeId) => steps.findIndex((step) => step.kind === "station" && step.nodeId === nodeId);
  const entryStep = (kind, index) => steps.findIndex((step) => step.kind === kind && step.index === index);
  const firstStep = /* @__PURE__ */ new Map();
  const place = (id, step) => {
    if (summary.activeStandbyIds.includes(id) && !firstStep.has(id)) firstStep.set(id, step);
  };
  const limitIndex = firstPlanReviseLimitIndex(reviews);
  if (limitIndex !== -1) place("plan_review_loop", entryStep("plan_review", limitIndex));
  attempts.forEach((attempt, index) => {
    for (const id of attemptSafeguards(attempt, index)) place(id, entryStep("round", index));
  });
  for (const id of summary.activeStandbyIds) place(id, stationStep(fallbackStation(id, summary.nodes)));
  const idsWhere = (match) => STANDBY_SAFEGUARDS.map((s) => s.id).filter((id) => {
    const step = firstStep.get(id);
    return step !== void 0 && match(step);
  });
  const recorded = new Map(summary.nodes.map((node) => [node.id, recordedReplayFace(item, node)]));
  const facesAt = (i) => {
    const faces = new Map(summary.nodes.map(({ id }) => [id, { ...NOT_REACHED }]));
    for (const step of steps.slice(0, clamp(i) + 1)) {
      if (step.kind === "round") {
        const { outcome, summary: result } = summary.rounds[step.index];
        const state = outcome === "PASS" ? "passed" : outcome === "FAIL" || outcome === "ERROR" ? "blocked" : "unrecorded";
        for (const id of ["04", "05", "06"]) {
          faces.set(id, id < step.nodeId ? { state: "passed", detail: "Finished earlier in this round." } : id === step.nodeId ? { state, detail: `${result}.` } : { ...NOT_REACHED });
        }
      } else if (step.kind === "plan_review" && step.index < reviews.length - 1) {
        faces.set("02", planReviewFace(reviews[step.index].verdict));
      } else if (step.kind === "station" && step.nodeId === "02" && reviews.length > 0) {
        faces.set("02", { state: "active", label: "Checking", detail: "Checking recorded plan reviews." });
      } else {
        faces.set(step.nodeId, { ...recorded.get(step.nodeId) ?? NOT_REACHED });
      }
    }
    return faces;
  };
  const logbookStep = stationStep("07");
  const stopStep = () => {
    const blocked = summary.nodes.find((node) => node.id >= "03" && node.id <= "09" && node.status === "blocked");
    if (blocked) return stationStep(blocked.id);
    const finalRound = attempts.map((attempt) => Number.isInteger(attempt.attempt) && Number(item.rounds) > 0 && attempt.attempt === item.rounds && (attempt.outcome === "FAIL" || attempt.outcome === "ERROR")).lastIndexOf(true);
    return finalRound === -1 ? logbookStep : entryStep("round", finalRound);
  };
  const needsHumanStep = item.verdict === "NEEDS_HUMAN" ? stopStep() : Infinity;
  const noteStep = summary.roundHistoryNote ? logbookStep : Infinity;
  return {
    steps,
    firedIdsAt: (i) => idsWhere((step) => step <= clamp(i)),
    newlyFiredIdsAt: (i) => idsWhere((step) => step === clamp(i)),
    facesAt,
    disclosuresAt: (i) => ({ showNeedsHumanBadge: clamp(i) >= needsHumanStep, showRoundHistoryNote: clamp(i) >= noteStep })
  };
}
function liveStandbyIds(live) {
  if (!live || live.active !== true || live.stale || live.phase === "idle") return [];
  const fired = new Set(listOf(live.standby_triggered).map((trigger) => SAFEGUARD_BY_TRIGGER.get(trigger)));
  if (live.verdict === "BUILDER_GIT_TAMPER") fired.add("git_tamper");
  return STANDBY_SAFEGUARDS.map((s) => s.id).filter((id) => fired.has(id));
}
const GEAR_BADGES = /* @__PURE__ */ new Map([
  ["gear1", { label: "Gear 1 · Single Run", tone: "info" }],
  ["gear2", { label: "Gear 2 · Queue", tone: "info" }],
  ["gear3", { label: "Gear 3 · Mission", tone: "info" }]
]);
const LANE_BADGES = /* @__PURE__ */ new Map([
  ["green", { label: "Green Lane", tone: "ok" }],
  ["yellow", { label: "Yellow Lane", tone: "warn" }],
  ["red", { label: "Red Lane", tone: "err" }]
]);
const gearBadge = (gear) => GEAR_BADGES.get(gear) ?? null;
const laneBadge = (lane) => LANE_BADGES.get(lane) ?? null;
const OS_EXECUTION_GEARS = Object.freeze([
  Object.freeze({
    id: "adaptive",
    label: "Adaptive Builder",
    short: "Architect direct (chat)",
    detail: "Boss-approved small edit executed directly in chat (Self-verified or Codex-reviewed; not logged by the CLI runner)."
  }),
  Object.freeze({
    id: "gear1",
    label: "Gear 1 · Single Run",
    short: "1 brief · 1 PR",
    detail: "One brief on one feature branch with SawStop checks and Codex diff review."
  }),
  Object.freeze({
    id: "gear2",
    label: "Gear 2 · Queue",
    short: "Independent PRs",
    detail: "Multiple independent briefs, each on its own fresh branch and PR."
  }),
  Object.freeze({
    id: "gear3",
    label: "Gear 3 · Mission",
    short: "Linked chain",
    detail: "Dependent bricks on one shared mission branch and one combined PR."
  })
]);
function activeExecutionGear(item, live) {
  const recorded = (gear) => gear && gearBadge(gear) ? gear : null;
  if (item) return recorded(item.gear);
  if (!live || live.stale || live.phase === "idle" || !live.active && live.queue !== null) return null;
  return recorded(live.gear);
}
function passCounterLabel(live) {
  if (!live || !live.active && live.queue !== null) return null;
  const round = live.round;
  if (typeof round !== "number" || !Number.isInteger(round) || round <= 0) return null;
  const max = live.max_rounds;
  const hasMax = typeof max === "number" && Number.isInteger(max) && max > 0;
  const planning = live.phase === "plan_audit" || live.phase === "needs_human" && live.stage === "plan_audit";
  return `${planning ? "Plan Pass" : "Round"} ${round}${hasMax ? `/${max}` : ""}`;
}
const ACK_SETTLE_MS = 6e4;
function evaluateWrapAck(wraps, nowMs) {
  const blocked = (reason) => ({ canAck: false, reason, timestamp: null });
  if (!wraps) return blocked("The wrap has not loaded yet.");
  const errors = finite(wraps.read_errors_count) ?? 0;
  if (wraps.incomplete || errors > 0) {
    const what = errors > 0 ? plural(errors, "project record") : "Some project records";
    return blocked(`${what} could not be read, so this wrap may be missing something. Fix that before marking it as seen.`);
  }
  const latestMs = parseMs(wraps.latest_observed_at);
  if (latestMs === null) return blocked("There is no recorded activity to mark as seen yet.");
  if (!(nowMs - latestMs >= ACK_SETTLE_MS)) return blocked("New activity landed less than a minute ago. Give it a moment to settle, then mark this wrap as seen.");
  const timestamp = wraps.ack_timestamp === void 0 ? wraps.latest_observed_at : wraps.ack_timestamp;
  if (parseMs(timestamp) === null) return blocked("This wrap was taken while activity was still settling. Refresh it, then mark it as seen.");
  return { canAck: true, reason: null, timestamp: timestamp ?? null };
}
const WRAP_ACK_DELTA_ONLY = 'Switch to "Since You Were Away" to review all unseen activity before marking it as seen.';
function wrapAckForView(view, ack) {
  return view === "delta" ? ack : { canAck: false, reason: WRAP_ACK_DELTA_ONLY, timestamp: null };
}
function ghostBadgeState(spec) {
  const badge = (code, label, tone) => ({ code, label, tone, disclaimer: GHOST_REPLAY_DISCLAIMER });
  const verdict = spec == null ? void 0 : spec.last_verdict;
  if (verdict === null || verdict === void 0) return badge("CAPTURED", "Captured · Replay status not recorded", "muted");
  switch (verdict) {
    case "PROTECTED":
      return badge("PROTECTED", "Protected", "ok");
    case "UNPROTECTED":
      return badge("UNPROTECTED", "Unprotected", "err");
    case "DRIFTED":
      return badge("DRIFTED", "Drifted", "warn");
    default:
      return badge("UNKNOWN", "Replay result not recognized", "muted");
  }
}
const FIXED_REVIEWER = "gpt-6.3-astra";
const BUILDER_OPTIONS = [
  { value: null, label: "Project Default" },
  { value: "claude-sonnet-5-6", label: "Sonnet 5.6" },
  { value: "claude-opus-5-6", label: "Opus 5.6" },
  { value: "claude-fable-5-2", label: "Fable 5.2" }
];
function describeModelSettings(modelSettings) {
  var _a;
  const selected = text((_a = modelSettings == null ? void 0 : modelSettings.settings) == null ? void 0 : _a.modelBuild) || null;
  const options = BUILDER_OPTIONS.map((option) => ({ ...option }));
  if (!options.some((option) => option.value === selected)) options.push({ value: selected, label: `${selected} (saved)` });
  return {
    options,
    selected,
    architectLabel: "Antigravity (Gemini)",
    architectNote: "Plans and reviews briefs in chat before work starts.",
    builderLabel: "Builder (Studio launches only)",
    reviewerLabel: FIXED_REVIEWER,
    reviewerLocked: true,
    reviewerBadge: "Fixed in v3.0",
    reviewerNote: `Fixed to ${FIXED_REVIEWER} in Studio settings. A brief or environment override can still change the Reviewer at launch.`
  };
}
function describeLaunchScope(builderLabel, { crew, crewByGear }) {
  const queue = crewByGear == null ? void 0 : crewByGear.queue;
  const queueDiffers = Boolean(queue && queue.batchSize > 0 && (queue.mixed || queue.unverified || builderLabel !== null && queue.builderLabel !== builderLabel));
  const overridden = Boolean(crew && (crew.reviewerSlug && crew.reviewerSlug !== FIXED_REVIEWER || crew.reviewerSource === "brief" || crew.reviewerSource === "auto"));
  return {
    queueNote: queueDiffers ? "Queued briefs pin their own models (see Developer View → Control Room)." : null,
    activeReviewer: overridden && crew ? crew.reviewerLabel : null
  };
}
const ORBIT_OUTER = "M 7.8,34.4 C 15.6,12.2 35.8,2.4 55.8,4.0 C 73.6,5.4 84.4,20.8 81.8,38.4 C 81.0,44.2 77.6,47.0 75.0,45.6 C 72.8,44.4 72.4,40.0 70.8,35.4 C 66.2,22.0 52.6,15.8 37.4,18.2 C 24.4,20.3 15.2,27.0 10.0,35.2 C 8.8,37.0 7.1,36.2 7.8,34.4 Z";
const ORBIT_FOLD = "M 8.8,34.8 C 16.5,20.5 34.0,15.0 51.5,17.8 C 58.6,19.0 64.0,22.4 66.8,26.8 C 60.5,24.8 53.2,24.6 45.2,25.8 C 32.2,27.6 20.6,30.2 10.8,35.8 C 9.4,36.6 8.2,35.8 8.8,34.8 Z";
function FlagshipIcon({ size = 32, idPrefix }) {
  const p = idPrefix ?? `ms-${size}`;
  return /* @__PURE__ */ u("svg", { class: "flagship", width: size, height: size, viewBox: "0 0 100 100", fill: "none", "aria-hidden": "true", focusable: "false", children: [
    /* @__PURE__ */ u("defs", { children: [
      /* @__PURE__ */ u("radialGradient", { id: `${p}-core`, cx: "40%", cy: "34%", r: "68%", children: [
        /* @__PURE__ */ u("stop", { offset: "0%", "stop-color": "#6EE7B7" }),
        /* @__PURE__ */ u("stop", { offset: "46%", "stop-color": "#10B981" }),
        /* @__PURE__ */ u("stop", { offset: "100%", "stop-color": "#059669" })
      ] }),
      /* @__PURE__ */ u("linearGradient", { id: `${p}-blue`, gradientUnits: "userSpaceOnUse", x1: "10", y1: "30", x2: "80", y2: "26", children: [
        /* @__PURE__ */ u("stop", { offset: "0%", "stop-color": "#3B82F6" }),
        /* @__PURE__ */ u("stop", { offset: "44%", "stop-color": "#60A5FA" }),
        /* @__PURE__ */ u("stop", { offset: "100%", "stop-color": "#2563EB" })
      ] }),
      /* @__PURE__ */ u("linearGradient", { id: `${p}-blue-f`, gradientUnits: "userSpaceOnUse", x1: "10", y1: "34", x2: "64", y2: "24", children: [
        /* @__PURE__ */ u("stop", { offset: "0%", "stop-color": "#1D4ED8" }),
        /* @__PURE__ */ u("stop", { offset: "55%", "stop-color": "#2563EB" }),
        /* @__PURE__ */ u("stop", { offset: "100%", "stop-color": "#1E40AF" })
      ] }),
      /* @__PURE__ */ u("linearGradient", { id: `${p}-coral`, gradientUnits: "userSpaceOnUse", x1: "10", y1: "30", x2: "80", y2: "26", children: [
        /* @__PURE__ */ u("stop", { offset: "0%", "stop-color": "#C2583A" }),
        /* @__PURE__ */ u("stop", { offset: "46%", "stop-color": "#F2A082" }),
        /* @__PURE__ */ u("stop", { offset: "100%", "stop-color": "#D97757" })
      ] }),
      /* @__PURE__ */ u("linearGradient", { id: `${p}-coral-f`, gradientUnits: "userSpaceOnUse", x1: "10", y1: "34", x2: "64", y2: "24", children: [
        /* @__PURE__ */ u("stop", { offset: "0%", "stop-color": "#9A3412" }),
        /* @__PURE__ */ u("stop", { offset: "55%", "stop-color": "#B84F32" }),
        /* @__PURE__ */ u("stop", { offset: "100%", "stop-color": "#7C2D12" })
      ] }),
      /* @__PURE__ */ u("linearGradient", { id: `${p}-silver`, gradientUnits: "userSpaceOnUse", x1: "10", y1: "30", x2: "80", y2: "26", children: [
        /* @__PURE__ */ u("stop", { offset: "0%", class: "flagship-s3" }),
        /* @__PURE__ */ u("stop", { offset: "46%", class: "flagship-s1" }),
        /* @__PURE__ */ u("stop", { offset: "100%", class: "flagship-s2" })
      ] }),
      /* @__PURE__ */ u("linearGradient", { id: `${p}-silver-f`, gradientUnits: "userSpaceOnUse", x1: "10", y1: "34", x2: "64", y2: "24", children: [
        /* @__PURE__ */ u("stop", { offset: "0%", class: "flagship-sf2" }),
        /* @__PURE__ */ u("stop", { offset: "55%", class: "flagship-sf1" }),
        /* @__PURE__ */ u("stop", { offset: "100%", class: "flagship-sf2" })
      ] })
    ] }),
    /* @__PURE__ */ u("g", { transform: "rotate(0 50 50)", children: [
      /* @__PURE__ */ u("path", { d: ORBIT_FOLD, fill: `url(#${p}-blue-f)` }),
      /* @__PURE__ */ u("path", { d: ORBIT_OUTER, fill: `url(#${p}-blue)` })
    ] }),
    /* @__PURE__ */ u("g", { transform: "rotate(120 50 50)", children: [
      /* @__PURE__ */ u("path", { d: ORBIT_FOLD, fill: `url(#${p}-coral-f)` }),
      /* @__PURE__ */ u("path", { d: ORBIT_OUTER, fill: `url(#${p}-coral)` })
    ] }),
    /* @__PURE__ */ u("g", { transform: "rotate(240 50 50)", children: [
      /* @__PURE__ */ u("path", { d: ORBIT_FOLD, fill: `url(#${p}-silver-f)` }),
      /* @__PURE__ */ u("path", { d: ORBIT_OUTER, fill: `url(#${p}-silver)` })
    ] }),
    /* @__PURE__ */ u("circle", { cx: "50", cy: "50", r: "16.2", fill: `url(#${p}-core)` })
  ] });
}
const LAB_PATHS = {
  gemini: ["M8 1.75 9.8 6.2 14.25 8 9.8 9.8 8 14.25 6.2 9.8 1.75 8 6.2 6.2 Z"],
  claude: ["M8 2v12", "M2 8h12", "M3.75 3.75l8.5 8.5", "M12.25 3.75l-8.5 8.5"],
  codex: ["M8 1.75 13.4 4.88v6.24L8 14.25l-5.4-3.13V4.88Z", "M8 8h.01"]
};
function LabMark({ lab, size = 16 }) {
  return /* @__PURE__ */ u(
    "svg",
    {
      class: "lab-mark",
      width: size,
      height: size,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.5",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      focusable: "false",
      children: LAB_PATHS[lab].map((d2) => /* @__PURE__ */ u("path", { d: d2 }, d2))
    }
  );
}
const PATHS = {
  board: ["M4 4h6v9H4z", "M14 4h6v5h-6z", "M14 13h6v7h-6z", "M4 17h6v3H4z"],
  engine: ["M13 2.5 4 14h7l-1 7.5L20 10h-7z"],
  cycles: ["M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z", "M4 10h16", "M8 3v4", "M16 3v4"],
  queue: ["M9 6h11", "M9 12h11", "M9 18h11", "M4.5 6h.01", "M4.5 12h.01", "M4.5 18h.01"],
  whitepaper: ["M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z", "M14 3v5h5", "M9.5 13h6", "M9.5 17h6"],
  kaizen: ["M4 4v16h16", "M8 15l4-5 3 3 5-6"],
  setup: ["M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M12 3v3", "M12 18v3", "M3 12h3", "M18 12h3", "M5.6 5.6l2.2 2.2", "M16.2 16.2l2.2 2.2", "M5.6 18.4l2.2-2.2", "M16.2 7.8l2.2-2.2"],
  guide: ["M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5z", "M12 6.5v13"],
  wraps: ["M4 13l2.5-8h11L20 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z", "M4 13h4.5l1.5 2.5h4l1.5-2.5H20"],
  ghost: ["M5 21V11a7 7 0 0 1 14 0v10l-2.4-2-2.3 2-2.3-2-2.3 2-2.3-2z", "M9.5 11h.01", "M14.5 11h.01"],
  sliders: ["M4 7h9", "M17 7h3", "M15 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4z", "M4 17h3", "M11 17h9", "M9 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"],
  sun: ["M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M12 2.5v2", "M12 19.5v2", "M2.5 12h2", "M19.5 12h2", "M5.3 5.3l1.4 1.4", "M17.3 17.3l1.4 1.4", "M5.3 18.7l1.4-1.4", "M17.3 6.7l1.4-1.4"],
  moon: ["M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"],
  eye: ["M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"],
  "panel-left": ["M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z", "M9.5 4v16"],
  "panel-right": ["M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z", "M14.5 4v16"],
  help: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M9.5 9.5a2.5 2.5 0 0 1 5 .5c0 1.7-2.5 2-2.5 3.7", "M12 17h.01"],
  play: ["M7 4.5v15l12-7.5z"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  alert: ["M12 4 2.5 20h19z", "M12 10v4.5", "M12 17.3h.01"],
  shield: ["M12 21c4.5-2 7.5-5 7.5-9.5V6L12 3 4.5 6v5.5C4.5 16 7.5 19 12 21z", "M9 11.8l2.2 2.2 4-4.2"],
  close: ["M6 6l12 12", "M18 6 6 18"]
};
function Icon({ name, size = 18, tile, tileSize = 32 }) {
  const svg = /* @__PURE__ */ u(
    "svg",
    {
      class: "ico",
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.75",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      focusable: "false",
      children: PATHS[name].map((d2) => /* @__PURE__ */ u("path", { d: d2 }, d2))
    }
  );
  return tile ? /* @__PURE__ */ u("span", { class: `icon-tile ${tile}${tileSize === 40 ? " lg" : ""}`, "aria-hidden": "true", children: svg }) : svg;
}
function Row({ title, badge, tone = "muted", children, actions }) {
  return /* @__PURE__ */ u("div", { class: "row krow", children: [
    /* @__PURE__ */ u("div", { class: "grow", children: [
      /* @__PURE__ */ u("strong", { children: title }),
      badge && /* @__PURE__ */ u(S, { children: [
        " ",
        /* @__PURE__ */ u("span", { class: `badge ${tone}`, children: badge })
      ] }),
      children
    ] }),
    actions && /* @__PURE__ */ u("div", { class: "controls", children: actions })
  ] });
}
function osFace(update) {
  if (update.updateAvailable) return { label: "Update ready", tone: "info" };
  return update.repoVersion ? { label: "Up to date", tone: "ok" } : { label: "Version not recorded", tone: "warn" };
}
const onVersion = (update) => update.repoVersion ? `v${update.repoVersion}` : "an unrecorded version";
function ReleaseNotes({ update }) {
  if (update.pendingReleases.length === 0) return null;
  return /* @__PURE__ */ u("details", { children: [
    /* @__PURE__ */ u("summary", { children: "What is new" }),
    update.pendingReleases.map((release) => /* @__PURE__ */ u("div", { class: "release", children: [
      /* @__PURE__ */ u("strong", { children: [
        "v",
        release.version,
        " · ",
        release.title
      ] }),
      /* @__PURE__ */ u("ul", { children: release.highlights.map((line) => /* @__PURE__ */ u("li", { children: line }, line)) })
    ] }, release.version))
  ] });
}
const GEARS = {
  single: { name: "Gear 1 · Single Run", desc: "One brief, one branch, one reviewed pull request" },
  queue: { name: "Gear 2 · Queue", desc: "Unrelated briefs, each on its own branch" },
  mission: { name: "Gear 3 · Linked Mission", desc: "Dependent briefs stacked in order on one branch" }
};
const GEAR_IDS = ["single", "queue", "mission"];
function singleProblem(project) {
  if (!project.hasBuilderBrief) return "No brief is waiting. Approve one with your Architect first.";
  if (project.briefClosedReason) return "The last brief already ran and its branch is closed. Gear 1 unlocks with a fresh brief.";
  if (project.builderBriefUnverifiable) return "This brief is too large for Studio to verify. Run it from the terminal instead.";
  return null;
}
const STEPS$1 = [["sync", "Sync"], ["build", "Build"], ["check", "Checks"], ["test", "Tests"], ["review", "Review"], ["pr", "Pull request"]];
const STEP_TONE = /* @__PURE__ */ new Map([["done", "ok"], ["running", "info"], ["failed", "err"], ["unknown", "warn"]]);
function jobOutcome(job, approval) {
  if (job.status === "running") return job.cancelled || job.stopping ? { label: "Stopping", tone: "warn" } : { label: "Running", tone: "info" };
  if (cleanupUnconfirmed(job)) return { label: "Cleanup not confirmed", tone: "err" };
  if (job.cancelled) return { label: "Stopped", tone: "muted" };
  if (job.status !== "done") return { label: "Needs your eye", tone: "warn" };
  if (job.dryRun) return { label: "Dry run finished", tone: "ok" };
  if (job.mode === "plan-review") {
    if (job.planVerdict === "APPROVE" && job.exitCode === 0) {
      if (!job.planSaved) return { label: "Plan approved (not saved)", tone: "warn" };
      return approval.eligible ? { label: "Plan approved", tone: "ok" } : approval;
    }
    return { label: "Plan review did not finish", tone: "warn" };
  }
  if (job.prUrl) return { label: "Pull request ready", tone: "ok" };
  return job.pr ? { label: "Finished, no pull request confirmed", tone: "warn" } : { label: "Passed locally", tone: "ok" };
}
function JobPanel({ projectId, job, approval, onJob }) {
  const { busy, message, run } = useAction();
  const outcome = jobOutcome(job, approval);
  const stopping = job.cancelled || job.stopping;
  const cancel = () => run("cancel", async () => {
    const { job: next } = await api.cancelJob(projectId, job.jobId);
    onJob(projectId, next);
    return null;
  });
  return /* @__PURE__ */ u("div", { class: "stack", children: [
    /* @__PURE__ */ u("div", { class: "controls", children: [
      /* @__PURE__ */ u("span", { class: `badge ${outcome.tone}`, children: outcome.label }),
      /* @__PURE__ */ u("span", { class: "meta num", children: [
        job.mode === "plan-review" ? "Plan review" : GEARS[job.mode].name,
        " · started ",
        fmtRelative(job.startedAt, Date.now())
      ] }),
      job.branch && /* @__PURE__ */ u("span", { class: "mono muted", children: job.branch }),
      /* @__PURE__ */ u("span", { class: "spacer" }),
      job.status === "running" && /* @__PURE__ */ u("button", { type: "button", id: "stopbtn", class: "btn", disabled: busy !== null || stopping, onClick: () => void cancel(), children: stopping ? "Stopping" : "Cancel run" })
    ] }),
    job.stepStatus && !job.dryRun && /* @__PURE__ */ u("div", { class: "controls", children: STEPS$1.map(([key, label]) => {
      var _a;
      const status = ((_a = job.stepStatus) == null ? void 0 : _a[key]) ?? "unknown";
      return /* @__PURE__ */ u("span", { class: `badge ${STEP_TONE.get(status) ?? ""}`, children: [
        label,
        " · ",
        status
      ] }, key);
    }) }),
    /* @__PURE__ */ u(ActionNote, { message }),
    /* @__PURE__ */ u("pre", { id: "joblog", "aria-label": "Run log", children: job.logTail.length > 0 ? job.logTail.join("\n") : "No output yet." })
  ] });
}
function RunEngine({ projectId, state, live, job, approval, singleValue, onSingleValue, onJob }) {
  const { project, queue } = state;
  const running = (job == null ? void 0 : job.status) === "running";
  const freshBrief = project.hasBuilderBrief && !project.briefClosedReason;
  const [gear, setGear] = d("single");
  const [missionBranch, setMissionBranch] = d("");
  const [pr, setPr] = d(false);
  const [dryRun, setDryRun] = d(false);
  const { busy, message, run } = useAction();
  const branch = (gear === "single" ? singleValue : missionBranch).trim();
  const shownJob = (job == null ? void 0 : job.mode) === "plan-review" && !running && gear !== "single" ? null : job;
  const consequence = gearConsequence(gear, pr);
  const problem = running ? "A run is already in progress for this project." : isOutsideRun(live, job) ? OUTSIDE_RUN_PROBLEM : (gear === "single" ? singleProblem(project) : queueProblem(state, gear)) ?? (gear !== "queue" && !branch ? "Enter a branch name first." : null);
  const launch = () => run("launch", async () => {
    const { job: started } = await api.launch(projectId, {
      mode: gear,
      pr,
      dryRun,
      ...gear === "queue" ? {} : { branch },
      // The run refuses to start if the brief changed after this page showed it.
      ...gear === "single" ? { expectedBriefSha256: project.builderBriefSha256 } : {}
    });
    onJob(projectId, started);
    return null;
  });
  return /* @__PURE__ */ u("section", { class: "panel stack launcher-panel", "data-control-section": "run", "aria-labelledby": "launcher-title", children: [
    /* @__PURE__ */ u("h3", { id: "launcher-title", class: "panel-title", children: "Run Engine" }),
    /* @__PURE__ */ u("div", { class: "gears", role: "group", "aria-label": "Gear", children: GEAR_IDS.map((id) => /* @__PURE__ */ u("button", { type: "button", class: id === gear ? "gear sel" : "gear", "aria-pressed": id === gear, onClick: () => setGear(id), children: [
      /* @__PURE__ */ u("strong", { children: GEARS[id].name }),
      /* @__PURE__ */ u("span", { class: "gdesc", children: GEARS[id].desc })
    ] }, id)) }),
    /* @__PURE__ */ u("p", { class: "meta", children: gear === "single" ? freshBrief ? `Next brief: ${project.builderBriefTitle ?? "Untitled brief"}` : "No fresh brief" : `Waiting in the queue: ${queue.pending.map((item) => item.title).join(", ") || "nothing yet"}` }),
    /* @__PURE__ */ u("div", { class: "controls", children: [
      gear === "single" && /* @__PURE__ */ u("input", { type: "text", class: "mono", "aria-label": "Gear 1 branch name", placeholder: "feat/my-next-task", maxLength: 200, value: singleValue, onInput: (e) => onSingleValue(e.currentTarget.value) }),
      gear === "mission" && /* @__PURE__ */ u("input", { type: "text", class: "mono", "aria-label": "Gear 3 mission branch name", placeholder: "feat/my-mission", maxLength: 200, value: missionBranch, onInput: (e) => setMissionBranch(e.currentTarget.value) }),
      /* @__PURE__ */ u("label", { class: "check", children: [
        /* @__PURE__ */ u("input", { type: "checkbox", checked: pr, onChange: (e) => setPr(e.currentTarget.checked) }),
        "Open a pull request on PASS"
      ] }),
      /* @__PURE__ */ u("label", { class: "check", children: [
        /* @__PURE__ */ u("input", { type: "checkbox", checked: dryRun, onChange: (e) => setDryRun(e.currentTarget.checked) }),
        "Dry run"
      ] })
    ] }),
    consequence && /* @__PURE__ */ u("p", { class: "meta", children: consequence }),
    /* @__PURE__ */ u("div", { class: "controls", children: [
      /* @__PURE__ */ u("button", { type: "button", id: "runbtn", class: "btn primary", disabled: busy !== null || problem !== null, onClick: () => void launch(), children: busy ? "Starting" : `Run ${GEARS[gear].name}` }),
      problem && /* @__PURE__ */ u("span", { class: "meta grow", children: problem })
    ] }),
    /* @__PURE__ */ u(ActionNote, { message }),
    shownJob && /* @__PURE__ */ u(JobPanel, { projectId, job: shownJob, approval, onJob })
  ] });
}
function newestPlanJob(job, review) {
  if (!job || job.mode !== "plan-review" || job.status === "running") return null;
  if (!review) return job;
  const jobAt = Date.parse(job.finishedAt ?? job.startedAt ?? "");
  const savedAt = Date.parse(review.timestamp ?? "");
  return (job.planSaved ? jobAt > savedAt : !(jobAt < savedAt)) ? job : null;
}
function planJobFace(job, approval) {
  if (job.cancelled || job.cleanupWarning || job.forcedKill) return { label: "Did not finish", tone: "warn" };
  if (job.planVerdict === "REVISE" && job.exitCode === 1) return { label: job.planSaved ? "Changes requested" : "Changes requested (not saved)", tone: "warn" };
  if (job.planVerdict !== "APPROVE" || job.exitCode !== 0) return { label: "Did not finish", tone: "warn" };
  if (!job.planSaved) return { label: "Approved (not saved)", tone: "warn" };
  return approval;
}
function PlanReviewSection({ projectId, state, job, approval, busyOutside, onJob }) {
  const { busy, message, run } = useAction();
  const { project } = state;
  const running = (job == null ? void 0 : job.status) === "running";
  const checking = running && job.mode === "plan-review";
  const ready = project.hasBuilderBrief && !project.briefClosedReason;
  const latest = ready ? newestPlanJob(job, state.planReview) : null;
  const readyFace = latest ? planJobFace(latest, approval) : approval;
  const face = checking ? { label: "Checking now", tone: "info" } : ready ? readyFace : { label: "No brief waiting", tone: "muted" };
  const start = () => run("plan", async () => {
    const { job: started } = await api.planReview(projectId);
    onJob(projectId, started);
    return null;
  });
  return /* @__PURE__ */ u(Row, { title: "Check the plan first", badge: face.label, tone: face.tone, actions: /* @__PURE__ */ u("button", { type: "button", id: "planbtn", class: "btn", disabled: busy !== null || running || busyOutside || !ready, onClick: () => void start(), children: busy ? "Starting" : "Check plan" }), children: [
    /* @__PURE__ */ u("p", { class: "meta", children: ready ? `The Reviewer reads “${project.builderBriefTitle ?? "the current brief"}” and looks for problems before any code is written.` : "This unlocks when your Architect writes a fresh brief." }),
    latest && !latest.planSaved && /* @__PURE__ */ u("p", { class: "note warn", children: [
      "The latest check did not save its result to .handoff/plan-review.md.",
      state.planReview ? " The file there is from an earlier check." : "",
      " Run the check again before you rely on it."
    ] }),
    /* @__PURE__ */ u(ActionNote, { message })
  ] });
}
function QueuePreview({ state }) {
  const { queue } = state;
  const { batch, all } = nextBatch(queue);
  const crew = new Map(state.crewByGear.queue.items.map((item) => [item.file, item]));
  return /* @__PURE__ */ u("section", { class: "panel stack", "data-control-section": "queue", "aria-labelledby": "control-queue-title", children: [
    /* @__PURE__ */ u("div", { class: "phead", children: [
      /* @__PURE__ */ u("h3", { id: "control-queue-title", class: "panel-title", children: "Queued briefs" }),
      /* @__PURE__ */ u("span", { class: "spacer" }),
      /* @__PURE__ */ u("span", { class: "badge", children: [
        all.length,
        " waiting"
      ] }),
      /* @__PURE__ */ u("span", { class: "badge", children: [
        queue.doneCount,
        " done"
      ] }),
      /* @__PURE__ */ u("span", { class: `badge ${queue.failedCount > 0 ? "warn" : ""}`, children: [
        queue.failedCount,
        " parked"
      ] })
    ] }),
    /* @__PURE__ */ u("p", { class: "meta", children: [
      "Approved briefs waiting to run, in order. Gear 2 above takes up to ",
      queue.maxItems,
      " per batch. Dependent briefs belong in Gear 3."
    ] }),
    /* @__PURE__ */ u("div", { class: "list", children: [
      all.length === 0 && /* @__PURE__ */ u("div", { class: "row", children: /* @__PURE__ */ u("div", { class: "grow muted", children: "Nothing is waiting. Your Architect queues approved briefs here." }) }),
      all.map((item, i) => {
        const who = crew.get(item.file);
        const next = batch.includes(item);
        return /* @__PURE__ */ u("div", { class: "row krow", children: [
          /* @__PURE__ */ u("span", { class: "badge", children: i + 1 }),
          /* @__PURE__ */ u("div", { class: "grow", children: [
            /* @__PURE__ */ u("strong", { children: item.title }),
            /* @__PURE__ */ u("p", { class: "mono muted", children: [
              item.branch ?? "No branch named",
              " · ",
              item.file
            ] }),
            /* @__PURE__ */ u("p", { class: "meta", children: who ? `${who.builderLabel} builds · ${who.reviewerLabel} reviews` : "Crew not known yet" })
          ] }),
          /* @__PURE__ */ u("div", { class: "kstats", children: item.eligible ? /* @__PURE__ */ u("span", { class: `badge ${next ? "info" : ""}`, children: next ? "Next batch" : "Later batch" }) : /* @__PURE__ */ u("span", { class: "badge warn", children: "Will be refused" }) })
        ] }, item.file);
      })
    ] }),
    queue.warnings.map((warning) => /* @__PURE__ */ u("p", { class: "note warn", children: warning }, warning)),
    queue.lastDigest && /* @__PURE__ */ u("details", { children: [
      /* @__PURE__ */ u("summary", { children: "Last queue run" }),
      /* @__PURE__ */ u("pre", { children: queue.lastDigest })
    ] })
  ] });
}
function SyncRow({ projectId, running, busyOutside, onChanged }) {
  const { busy, message, run } = useAction();
  const [output, setOutput] = d("");
  const sync = () => run("sync", async () => {
    setOutput("");
    const reply = await api.sync(projectId);
    setOutput(reply.output);
    await onChanged();
    return reply.ok ? { text: "Synced. You have the latest merged work, and finished branches are tidied up.", tone: "ok" } : { text: reply.reason ?? "Sync stopped before finishing. The details are below.", tone: "warn" };
  });
  return /* @__PURE__ */ u(Row, { title: "Sync and clean up", actions: /* @__PURE__ */ u("button", { type: "button", id: "syncbtn", class: "btn", disabled: busy !== null || running || busyOutside, onClick: () => void sync(), children: busy ? "Syncing" : "Sync" }), children: [
    /* @__PURE__ */ u("p", { class: "meta", children: "After you merge a pull request: downloads the merged work, removes merged branches and archives the finished brief." }),
    /* @__PURE__ */ u(ActionNote, { message }),
    output && /* @__PURE__ */ u("pre", { children: output })
  ] });
}
function upgradeMessage({ ok, dryRun, result, changedFiles }) {
  if (ok && dryRun) {
    const files = Array.isArray(result == null ? void 0 : result.files) ? result.files : [];
    const pending = files.flatMap((file) => file !== null && typeof file === "object" && !Array.isArray(file) && file.action !== "up-to-date" && typeof file.rel === "string" ? [file.rel] : []);
    return { text: pending.length > 0 ? `Preview only, nothing changed. The upgrade would update: ${pending.join(", ")}.` : "Preview only. The rule files already match this version.", tone: "ok" };
  }
  if (ok) {
    if (changedFiles === null) return { text: "The upgrade finished, but Studio could not confirm which files changed. Look through the rule files before you commit.", tone: "warn" };
    return { text: changedFiles.length > 0 ? `Upgraded: ${changedFiles.join(", ")}. Nothing was committed, so review the changes first.` : "Already up to date. No file changed.", tone: "ok" };
  }
  if (changedFiles === null) return { text: "The upgrade failed, and Studio could not confirm whether any rule file changed. Look through them before going on.", tone: "err" };
  if (changedFiles.length > 0) return { text: `The upgrade stopped partway. Already changed: ${changedFiles.join(", ")}. Review them, then run it again.`, tone: "err" };
  return { text: "The upgrade stopped before changing any file. The usual cause is unsaved edits, or custom rules outside the protected blocks.", tone: "warn" };
}
function UpgradeRow({ projectId, update, running, busyOutside, onChanged }) {
  const { busy, message, run } = useAction();
  const [output, setOutput] = d("");
  const [asking, setAsking] = d(false);
  const { label, tone } = osFace(update);
  const upgrade = (dryRun) => run(dryRun ? "preview" : "upgrade", async () => {
    setOutput("");
    if (!dryRun) setAsking(false);
    const reply = await api.upgrade(projectId, { dryRun });
    setOutput(reply.output);
    if (!dryRun) await onChanged();
    return upgradeMessage(reply);
  });
  return /* @__PURE__ */ u(
    Row,
    {
      title: "Project 000 rules",
      badge: label,
      tone,
      actions: /* @__PURE__ */ u(S, { children: [
        /* @__PURE__ */ u("button", { type: "button", class: "btn", disabled: busy !== null || running || busyOutside, onClick: () => void upgrade(true), children: busy === "preview" ? "Checking" : "Preview" }),
        /* @__PURE__ */ u("button", { type: "button", class: update.updateAvailable ? "btn primary" : "btn", disabled: busy !== null || running || busyOutside || asking, onClick: () => setAsking(true), children: busy === "upgrade" ? "Upgrading" : "Upgrade" })
      ] }),
      children: [
        /* @__PURE__ */ u("p", { class: "meta", children: [
          "This project is on ",
          onVersion(update),
          ". Installed: v",
          update.cliVersion,
          ". Upgrading updates the shared rule files only and commits nothing."
        ] }),
        asking && /* @__PURE__ */ u("div", { class: "note warn stack", role: "group", "aria-label": "Confirm upgrade", children: [
          /* @__PURE__ */ u("p", { children: "This updates the 5 shared rule files: AGENTS.md, PROFILE.md, GEMINI.md, CLAUDE.md and .github/pull_request_template.md. SECURITY.md is not touched. Your custom project-specific blocks are preserved, and nothing is committed." }),
          /* @__PURE__ */ u("div", { class: "controls", children: [
            /* @__PURE__ */ u("button", { type: "button", class: "btn primary", disabled: busy !== null || running || busyOutside, onClick: () => void upgrade(false), children: "Confirm upgrade" }),
            /* @__PURE__ */ u("button", { type: "button", class: "btn", disabled: busy !== null, onClick: () => setAsking(false), children: "Cancel" })
          ] })
        ] }),
        /* @__PURE__ */ u(ReleaseNotes, { update }),
        /* @__PURE__ */ u(ActionNote, { message }),
        output && /* @__PURE__ */ u("pre", { children: output })
      ]
    }
  );
}
function ControlRoomDrawer({ projectId, state, live, job, jobRefreshing, onJob, onChanged, onClose }) {
  const dialog = A(null);
  _(() => {
    var _a;
    return (_a = dialog.current) == null ? void 0 : _a.showModal();
  }, []);
  const close = () => {
    var _a;
    if (typeof ((_a = dialog.current) == null ? void 0 : _a.close) === "function" && dialog.current.open) dialog.current.close();
    else onClose();
  };
  const { project } = state;
  const running = (job == null ? void 0 : job.status) === "running";
  const busyOutside = isOutsideRun(live, job);
  const freshBrief = project.hasBuilderBrief && !project.briefClosedReason;
  const briefId = freshBrief ? `${project.builderBriefSha256}|${project.builderBriefBranch}` : null;
  const [typedBranch, setTypedBranch] = d(null);
  const singleValue = (typedBranch == null ? void 0 : typedBranch.briefId) === briefId ? typedBranch.value : freshBrief && project.builderBriefBranch || "";
  const effectiveSingleBranch = singleValue.trim() || project.builderBriefBranch;
  const approval = currentPlanApproval(state.planReview, effectiveSingleBranch, jobRefreshing);
  return /* @__PURE__ */ u(
    "dialog",
    {
      ref: dialog,
      id: "control-room",
      class: "control-room",
      "aria-labelledby": "control-room-title",
      onClose,
      onClick: (e) => {
        if (e.target === dialog.current) close();
      },
      children: /* @__PURE__ */ u("div", { class: "control-room-body", children: [
        /* @__PURE__ */ u("div", { class: "phead", children: [
          /* @__PURE__ */ u(Icon, { name: "sliders", tile: "info" }),
          /* @__PURE__ */ u("h2", { id: "control-room-title", children: "Control Room" }),
          /* @__PURE__ */ u("button", { type: "button", id: "control-room-close", class: "icon-btn", "aria-label": "Close Control Room", onClick: close, children: /* @__PURE__ */ u(Icon, { name: "close" }) })
        ] }),
        /* @__PURE__ */ u("p", { class: "meta", children: [
          "Everything that runs a command for ",
          project.name,
          ", in one place."
        ] }),
        running && /* @__PURE__ */ u("p", { class: "note", children: "Plan check, sync and upgrade unlock when the current run ends." }),
        busyOutside && /* @__PURE__ */ u("p", { class: "note", children: "A run is in progress outside Studio. Plan check, sync and upgrade unlock when it ends." }),
        /* @__PURE__ */ u(
          RunEngine,
          {
            projectId,
            state,
            live,
            job,
            approval,
            singleValue,
            onSingleValue: (value) => setTypedBranch({ briefId, value }),
            onJob
          }
        ),
        /* @__PURE__ */ u("section", { class: "list", "data-control-section": "plan", "aria-label": "Check the plan first", children: /* @__PURE__ */ u(PlanReviewSection, { projectId, state, job, approval, busyOutside, onJob }) }),
        /* @__PURE__ */ u(QueuePreview, { state }),
        /* @__PURE__ */ u("section", { class: "list", "data-control-section": "sync", "aria-label": "Sync and clean up", children: /* @__PURE__ */ u(SyncRow, { projectId, running, busyOutside, onChanged }) }),
        /* @__PURE__ */ u("section", { class: "list", "data-control-section": "upgrade", "aria-label": "Project 000 rules", children: /* @__PURE__ */ u(UpgradeRow, { projectId, update: project.osUpdate, running, busyOutside, onChanged }) })
      ] })
    }
  );
}
const TAB_GROUPS = [
  {
    title: "Plan & Command",
    tabs: [
      { id: "board", label: "Mission Board", icon: "board" },
      { id: "engine", label: "Live Engine", icon: "engine" }
    ]
  },
  {
    title: "Deliver & Health",
    tabs: [
      { id: "health", label: "Health", icon: "kaizen" },
      { id: "workbooks", label: "Whitepaper", icon: "whitepaper" },
      { id: "setup", label: "Setup & Updates", icon: "setup" }
    ]
  }
];
const TABS = TAB_GROUPS.flatMap((group) => group.tabs);
function readSaved(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save$1(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
  }
}
function readSavedTab() {
  var _a;
  const saved = readSaved("p000-tab");
  if (saved === "cycles" || saved === "queue") return "board";
  if (saved === "kaizen") return "health";
  if (saved === "guide") return "guide";
  return ((_a = TABS.find((tab) => tab.id === saved)) == null ? void 0 : _a.id) ?? "board";
}
function usePref(key, on, off) {
  const [value, setValue] = d(() => document.documentElement.dataset[key] === on);
  return [value, (next) => {
    document.documentElement.dataset[key] = next ? on : off;
    save$1(`p000-${key}`, next ? on : off);
    setValue(next);
  }];
}
function monogram(name) {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters = words.length >= 2 ? words.slice(0, 2).map((word) => [...word][0]) : [...words[0] ?? ""].slice(0, 2);
  return letters.join("").toUpperCase() || "•";
}
function RepoMark({ name, logoId }) {
  const [failed, setFailed] = d(false);
  if (logoId === null || failed) return /* @__PURE__ */ u("span", { class: "repo-mono", "aria-hidden": "true", children: monogram(name) });
  return /* @__PURE__ */ u("img", { class: "repo-logo", src: `/api/projects/${encodeURIComponent(logoId)}/logo`, alt: "", decoding: "async", onError: () => setFailed(true) });
}
const logoIdOf = (project) => (project == null ? void 0 : project.hasLogo) ? project.id : null;
function projectStatus(project) {
  if (project.runningJobId || project.liveActive) return { dot: "run", label: "A run is in progress" };
  if (project.runsStatus === "error" || project.dismissedSettingsStatus === "error") return { dot: "warn", label: "History could not be read" };
  if (!Number.isFinite(project.needsEyeCount)) return { dot: "", label: "Status not known yet" };
  const n = project.needsEyeCount;
  if (n > 0) return { dot: "warn", label: `${n} need${n === 1 ? "s" : ""} your eye` };
  if (project.githubRefreshing === true || project.githubStatus === "loading") return { dot: "run", label: "Checking GitHub…" };
  return { dot: "ok", label: "Nothing needs your eye" };
}
const known = (n) => Number.isFinite(n) ? n : "—";
function HubStatus({ projects }) {
  const eyes = projects.map((project) => project.needsEyeCount);
  return /* @__PURE__ */ u("dl", { class: "facts", children: [
    /* @__PURE__ */ u("div", { children: [
      /* @__PURE__ */ u("dt", { children: "Projects listed" }),
      /* @__PURE__ */ u("dd", { class: "num", children: projects.length })
    ] }),
    /* @__PURE__ */ u("div", { children: [
      /* @__PURE__ */ u("dt", { children: "Needing your eye" }),
      /* @__PURE__ */ u("dd", { class: "num", children: eyes.every(Number.isFinite) ? eyes.reduce((sum, n) => sum + n, 0) : "—" })
    ] }),
    /* @__PURE__ */ u("div", { children: [
      /* @__PURE__ */ u("dt", { children: "Active runs" }),
      /* @__PURE__ */ u("dd", { class: "num", children: projects.filter((project) => project.runningJobId !== null || project.liveActive === true).length })
    ] })
  ] });
}
function OsStatus({ project }) {
  if (!project) return /* @__PURE__ */ u("p", { class: "muted", children: "Choose a project to see its status here." });
  const update = project.osUpdate;
  return /* @__PURE__ */ u("dl", { class: "facts", children: [
    /* @__PURE__ */ u("div", { children: [
      /* @__PURE__ */ u("dt", { children: "Project 000" }),
      /* @__PURE__ */ u("dd", { children: project.osVersion ?? "Not recorded" })
    ] }),
    /* @__PURE__ */ u("div", { children: [
      /* @__PURE__ */ u("dt", { children: "Update" }),
      /* @__PURE__ */ u("dd", { children: (update == null ? void 0 : update.updateAvailable) ? `v${update.cliVersion} is ready` : "None waiting" })
    ] }),
    /* @__PURE__ */ u("div", { children: [
      /* @__PURE__ */ u("dt", { children: "Unsaved files" }),
      /* @__PURE__ */ u("dd", { class: "num", children: project.statusOk ? known(project.dirtyCount) : "Git status could not be read" })
    ] }),
    /* @__PURE__ */ u("div", { children: [
      /* @__PURE__ */ u("dt", { children: "Needs your eye" }),
      /* @__PURE__ */ u("dd", { class: "num", children: known(project.needsEyeCount) })
    ] }),
    /* @__PURE__ */ u("div", { children: [
      /* @__PURE__ */ u("dt", { children: "Queued next" }),
      /* @__PURE__ */ u("dd", { class: "num", children: known(project.queuedCount) })
    ] }),
    /* @__PURE__ */ u("div", { class: "dev-only", children: [
      /* @__PURE__ */ u("dt", { children: "Branch" }),
      /* @__PURE__ */ u("dd", { class: "mono", children: project.branch ?? "Not known" })
    ] })
  ] });
}
function Shell(props) {
  var _a;
  const { activeProjectId, tab, onSelectTab, onSelectProject, dev, controlRoomOpen, inspectorKey = null } = props;
  const [dark, setDark] = usePref("theme", "dark", "light");
  const [railOpen, setRailOpen] = usePref("rail", "open", "closed");
  const [inspOpen, setInspOpen] = usePref("insp", "open", "closed");
  const [menuOpen, setMenuOpen] = d(false);
  const projects = props.projects ?? [];
  const project = projects.find((p) => p.id === activeProjectId) ?? null;
  const onHub = activeProjectId === null && tab !== "guide";
  const title = onHub ? "Mission Hub" : activeProjectId === null ? "Mission Studio" : (project == null ? void 0 : project.name) ?? "No project selected";
  h(() => save$1("p000-tab", tab), [tab]);
  h(() => {
    if (inspectorKey !== null) setInspOpen(true);
  }, [inspectorKey]);
  return /* @__PURE__ */ u("div", { class: "app", children: [
    /* @__PURE__ */ u("header", { class: "top", children: [
      /* @__PURE__ */ u("button", { type: "button", id: "menu", class: "icon-btn", "aria-label": "Toggle projects and navigation", "aria-expanded": menuOpen, "aria-controls": "rail", onClick: () => setMenuOpen(!menuOpen), children: /* @__PURE__ */ u(Icon, { name: "queue" }) }),
      /* @__PURE__ */ u("button", { type: "button", id: "toggle-rail", class: "icon-btn", "aria-label": "Left rail", "aria-pressed": railOpen, title: "Show or hide the left rail", onClick: () => setRailOpen(!railOpen), children: /* @__PURE__ */ u(Icon, { name: "panel-left" }) }),
      /* @__PURE__ */ u("div", { class: "title", children: [
        /* @__PURE__ */ u("span", { id: "plogo", class: "plogo", "aria-hidden": "true", children: activeProjectId === null ? /* @__PURE__ */ u(FlagshipIcon, { size: 24, idPrefix: "top" }) : /* @__PURE__ */ u(RepoMark, { name: title, logoId: logoIdOf(project) }, `${activeProjectId}|${logoIdOf(project)}`) }),
        /* @__PURE__ */ u("h1", { id: "ptitle", title, children: title })
      ] }),
      /* @__PURE__ */ u("span", { class: "spacer" }),
      /* @__PURE__ */ u("button", { type: "button", id: "guidebtn", class: "icon-btn", "aria-label": "Open Mission Studio Guide", "aria-pressed": tab === "guide", title: "Mission Studio Guide", onClick: () => onSelectTab("guide"), children: /* @__PURE__ */ u(Icon, { name: "help" }) }),
      dev && activeProjectId !== null && tab !== "guide" && /* @__PURE__ */ u("button", { type: "button", id: "control-room-btn", class: "pill dev-only", "aria-label": "Control Room", "aria-expanded": controlRoomOpen, "aria-controls": "control-room", title: "Run, check plans, sync, and upgrade", onClick: props.onOpenControlRoom, children: [
        /* @__PURE__ */ u(Icon, { name: "sliders", size: 16 }),
        /* @__PURE__ */ u("span", { class: "pill-text", children: "Control Room" })
      ] }),
      /* @__PURE__ */ u("button", { type: "button", id: "devbtn", class: "pill", "aria-label": "Developer View", "aria-pressed": dev, title: "Show branches, models, and raw commands", onClick: props.onToggleDev, children: [
        /* @__PURE__ */ u(Icon, { name: "eye", size: 16 }),
        /* @__PURE__ */ u("span", { class: "pill-text", children: "Developer View" })
      ] }),
      /* @__PURE__ */ u("button", { type: "button", id: "themebtn", class: "pill", "aria-label": "Dark theme", "aria-pressed": dark, title: "Switch Day / Dark", onClick: () => setDark(!dark), children: [
        /* @__PURE__ */ u(Icon, { name: dark ? "moon" : "sun", size: 16 }),
        /* @__PURE__ */ u("span", { class: "pill-text", children: dark ? "Dark" : "Day" })
      ] }),
      /* @__PURE__ */ u("button", { type: "button", id: "toggle-insp", class: "icon-btn", "aria-label": "Inspector", "aria-pressed": inspOpen, title: "Show or hide the inspector", onClick: () => setInspOpen(!inspOpen), children: /* @__PURE__ */ u(Icon, { name: "panel-right" }) })
    ] }),
    /* @__PURE__ */ u("div", { class: "body", children: [
      /* @__PURE__ */ u("nav", { id: "rail", class: menuOpen ? "rail open" : "rail", "aria-label": "Projects and navigation", children: [
        /* @__PURE__ */ u("div", { class: "brand", children: [
          /* @__PURE__ */ u(FlagshipIcon, { idPrefix: "rail" }),
          /* @__PURE__ */ u("span", { children: "Mission Studio" })
        ] }),
        /* @__PURE__ */ u("button", { type: "button", id: "hubbtn", class: onHub ? "tab active" : "tab", "data-nav": "hub", "aria-current": onHub ? "page" : void 0, onClick: props.onOpenHub, children: [
          /* @__PURE__ */ u(Icon, { name: "wraps" }),
          /* @__PURE__ */ u("span", { children: "Mission Hub" })
        ] }),
        /* @__PURE__ */ u("h2", { class: "rail-label", children: "Projects" }),
        /* @__PURE__ */ u("ul", { id: "plist", class: "plist", children: projects.map((p) => {
          const { dot, label } = projectStatus(p);
          const active = p.id === activeProjectId;
          return /* @__PURE__ */ u("li", { children: /* @__PURE__ */ u("button", { type: "button", class: active ? "pitem active" : "pitem", "aria-current": active ? "true" : void 0, title: p.path, onClick: () => onSelectProject(p.id), children: [
            /* @__PURE__ */ u(RepoMark, { name: p.name, logoId: logoIdOf(p) }, String(logoIdOf(p))),
            /* @__PURE__ */ u("span", { class: "name", children: p.name }),
            /* @__PURE__ */ u("span", { class: `dot ${dot}`, role: "img", "aria-label": label, title: label })
          ] }) }, p.id);
        }) }),
        ((_a = props.projects) == null ? void 0 : _a.length) === 0 && /* @__PURE__ */ u("p", { class: "meta rail-empty", children: "No projects yet. Add one on Mission Hub." }),
        activeProjectId !== null && TAB_GROUPS.map((group) => /* @__PURE__ */ u("div", { children: [
          /* @__PURE__ */ u("h2", { class: "rail-label", children: group.title }),
          /* @__PURE__ */ u("ul", { class: "tabs", children: group.tabs.map((t) => /* @__PURE__ */ u("li", { children: /* @__PURE__ */ u("button", { type: "button", class: t.id === tab ? "tab active" : "tab", "data-tab": t.id, "aria-current": t.id === tab ? "page" : void 0, onClick: () => onSelectTab(t.id), children: [
            /* @__PURE__ */ u(Icon, { name: t.icon }),
            /* @__PURE__ */ u("span", { children: t.label })
          ] }) }, t.id)) })
        ] }, group.title)),
        props.onStartTour && /* @__PURE__ */ u("button", { type: "button", id: "tourbtn", class: "btn quiet", onClick: props.onStartTour, children: [
          /* @__PURE__ */ u(Icon, { name: "play", size: 16 }),
          "Take the tour"
        ] })
      ] }),
      /* @__PURE__ */ u("main", { id: "canvas", class: "canvas", "data-active-tab": onHub ? "hub" : tab, children: props.children }),
      /* @__PURE__ */ u("aside", { id: "insp", class: "insp", "aria-label": "Inspector", children: [
        /* @__PURE__ */ u("div", { class: "insp-head", children: [
          /* @__PURE__ */ u("h2", { children: props.inspector ? "Details" : "Quick status" }),
          /* @__PURE__ */ u("button", { type: "button", class: "icon-btn", "aria-label": "Close inspector", onClick: () => setInspOpen(false), children: /* @__PURE__ */ u(Icon, { name: "close" }) })
        ] }),
        props.inspector ?? (onHub && props.projects ? /* @__PURE__ */ u(HubStatus, { projects: props.projects }) : /* @__PURE__ */ u(OsStatus, { project }))
      ] })
    ] })
  ] });
}
const LONG_BRIEF = 220;
const UNREADABLE = "Could not be read";
function CoffeeBrief({ brief }) {
  const [open, setOpen] = d(false);
  if (!brief) return /* @__PURE__ */ u("p", { class: "muted", children: "No Coffee Brief recorded in STATUS.md yet." });
  const long = brief.length > LONG_BRIEF;
  return /* @__PURE__ */ u(S, { children: [
    /* @__PURE__ */ u("p", { id: "insp-brief", class: long && !open ? "insp-text insp-clamp" : "insp-text", children: brief }),
    long && /* @__PURE__ */ u("button", { type: "button", class: "btn quiet", "aria-expanded": open, "aria-controls": "insp-brief", onClick: () => setOpen(!open), children: open ? "Show less" : "Show more" })
  ] });
}
function ScopeFence({ items }) {
  if (!(items == null ? void 0 : items.length)) return /* @__PURE__ */ u("p", { class: "muted", children: "No Scope Fence recorded in STATUS.md yet." });
  return /* @__PURE__ */ u("ul", { class: "insp-fence", children: items.map(({ label, text: text2 }, i) => /* @__PURE__ */ u("li", { children: [
    label && /* @__PURE__ */ u(S, { children: [
      /* @__PURE__ */ u("strong", { class: "badge", children: plain(label) }),
      " "
    ] }),
    plain(text2)
  ] }, i)) });
}
function liveFact(job, live, interrupted) {
  if ((job == null ? void 0 : job.status) === "running") return "Run in progress";
  if (interrupted) return "Live updates interrupted";
  if (live == null ? void 0 : live.stale) return "Last signal went quiet";
  return (live == null ? void 0 : live.active) ? "Run in progress" : "No run in progress";
}
const SHOWING = {
  live: "Live view",
  recorded: "Recorded run",
  playing: "Recorded run · playing",
  paused: "Recorded run · paused"
};
function openPrs({ github, boardSummary }) {
  if (github.status === "loading" || github.refreshing) return "Checking GitHub…";
  if (github.status !== "ok") return "GitHub not available";
  const count2 = known(boardSummary.openPrCount);
  return github.incompleteOpen && typeof count2 === "number" ? `${count2} or more` : count2;
}
function readiness({ ok, checks }) {
  if (checks.some((check) => check.pending)) return "Checking…";
  return ok ? "Ready to run" : "Needs attention";
}
function builderName({ modelSettings }) {
  var _a, _b;
  if (modelSettings.status === "error") return UNREADABLE;
  const { options, selected } = describeModelSettings(modelSettings);
  return ((_a = modelSettings.presets.find((preset) => preset.slug === selected)) == null ? void 0 : _a.label) ?? ((_b = options.find((option) => option.value === selected)) == null ? void 0 : _b.label) ?? "Not known";
}
function contextOf({ tab, state, job, live, interrupted, showing }) {
  const { project, playback, doctor, ghosts } = state;
  switch (tab) {
    case "engine":
      return {
        title: "Live Engine",
        facts: [
          ["Showing", SHOWING[showing]],
          ["Right now", liveFact(job, live, interrupted)],
          ["Recorded runs", playback.runsStatus === "error" ? UNREADABLE : known(playback.counts.totalRuns)]
        ]
      };
    case "health":
      return {
        title: "Health",
        facts: [
          ["Readiness", readiness(doctor)],
          ["Checks passed", `${doctor.checks.filter((check) => check.status === "PASS" && !check.pending).length} of ${doctor.checks.length}`],
          ["Ghosts captured", ghosts.status === "error" ? UNREADABLE : ghosts.count]
        ]
      };
    case "workbooks":
      return {
        title: "Whitepaper",
        facts: [
          ["Whitepaper", project.hasWorkbook ? "Ready to download" : "Not written yet"],
          ["Built from", "WORKBOOK.md"]
        ]
      };
    case "setup":
      return {
        title: "Setup",
        facts: [
          ["This project", project.osUpdate.repoVersion ? `v${project.osUpdate.repoVersion}` : "Not recorded"],
          ["Installed", `v${project.osUpdate.cliVersion}`],
          ["Studio Builder", builderName(state)]
        ]
      };
    default:
      return {
        title: "Mission Board",
        facts: [
          ["Active task", plain(state.activeTask) || "None recorded"],
          ["Needs your eye", known(state.boardSummary.needsEyeCount)],
          ["Open pull requests", openPrs(state)]
        ]
      };
  }
}
function Section$1({ id, title, children }) {
  return /* @__PURE__ */ u("section", { "data-insp-section": id, "aria-labelledby": `insp-${id}`, children: [
    /* @__PURE__ */ u("h3", { id: `insp-${id}`, children: title }),
    children
  ] });
}
function InspectorPanel(props) {
  const { state } = props;
  const context = contextOf(props);
  return /* @__PURE__ */ u("div", { class: "insp-sections", children: [
    /* @__PURE__ */ u(Section$1, { id: "coffee-brief", title: "Coffee Brief", children: /* @__PURE__ */ u(CoffeeBrief, { brief: plain(state.coffeeBrief) }) }),
    /* @__PURE__ */ u(Section$1, { id: "scope-fence", title: "Scope Fence", children: /* @__PURE__ */ u(ScopeFence, { items: state.scopeFence }) }),
    /* @__PURE__ */ u(Section$1, { id: "context", title: context.title, children: /* @__PURE__ */ u("dl", { class: "facts", children: context.facts.map(([label, value]) => /* @__PURE__ */ u("div", { children: [
      /* @__PURE__ */ u("dt", { children: label }),
      /* @__PURE__ */ u("dd", { class: "num", children: value })
    ] }, label)) }) }),
    /* @__PURE__ */ u(Section$1, { id: "status", title: "Quick status", children: /* @__PURE__ */ u(OsStatus, { project: { ...state.project, needsEyeCount: state.boardSummary.needsEyeCount } }) })
  ] });
}
const TOUR_KEY = "p000-tour-done";
const STEPS = [
  {
    icon: "board",
    title: "Your calm Mission Board",
    body: "Present shows what is waiting on you now, Future holds your cycle plan and North Star, and Past shows what already shipped.",
    targets: ['.tab[data-tab="board"]']
  },
  {
    icon: "engine",
    title: "The 10-node Live Engine and PR playback",
    body: "Watch real work move through the 10 stations, or replay a finished pull request step by step. Anything that was not recorded says so.",
    targets: ['.tab[data-tab="engine"]']
  },
  {
    icon: "wraps",
    title: "Since You Were Away",
    body: "One wrap covers every project: what passed, what was fixed on a second try, and what needs you. Mark it as seen once activity has settled.",
    targets: ['[data-tour="wraps"]', "#hubbtn", '.tab[data-tab="board"]']
  },
  {
    icon: "setup",
    title: "Setup & Model Picker",
    body: "Setup saves which Builder model each project uses, and shows whether Project 000 is up to date.",
    targets: ['[data-tour="models"]', '.tab[data-tab="setup"]']
  },
  {
    icon: "kaizen",
    title: "Project Health",
    body: "Health brings together Weekly Kaizen, which compares AI pairings and warns of slow slides early, plus upkeep, the captured bug replays in 000 / GHOSTS, and machine readiness — advisory only, never blocks a run.",
    targets: ['.tab[data-tab="health"]', '[data-tour="ghosts"]']
  }
];
function markTourDone() {
  try {
    localStorage.setItem(TOUR_KEY, "true");
  } catch {
  }
}
const RING_GAP = 6;
const CARD_WIDTH = 360;
const EDGE = 16;
function findTarget(targets) {
  for (const selector of targets) {
    const el = document.querySelector(selector);
    if (!el) continue;
    el.scrollIntoView({ block: "nearest" });
    const r = el.getBoundingClientRect();
    const onScreen = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
    if (onScreen) return { top: r.top - RING_GAP, left: r.left - RING_GAP, width: r.width + 2 * RING_GAP, height: r.height + 2 * RING_GAP };
  }
  return null;
}
function cardPosition(box, cardHeight) {
  if (!box) return void 0;
  const left = box.left + box.width + EDGE;
  if (left + CARD_WIDTH + EDGE > innerWidth) return void 0;
  return { left: `${left}px`, top: `${Math.max(EDGE, Math.min(box.top, innerHeight - cardHeight - EDGE))}px` };
}
function SpotlightTour({ open, onClose }) {
  return open ? /* @__PURE__ */ u(TourDialog, { onClose }) : null;
}
function TourDialog({ onClose }) {
  const [index, setIndex] = d(0);
  const [box, setBox] = d(null);
  const [cardHeight, setCardHeight] = d(0);
  const dialog = A(null);
  const card = A(null);
  const heading = A(null);
  const step = STEPS[index];
  const last = index === STEPS.length - 1;
  _(() => {
    var _a;
    (_a = dialog.current) == null ? void 0 : _a.showModal();
  }, []);
  _(() => {
    const place = () => {
      var _a;
      setBox(findTarget(step.targets));
      setCardHeight(((_a = card.current) == null ? void 0 : _a.offsetHeight) ?? 0);
    };
    place();
    addEventListener("resize", place);
    return () => removeEventListener("resize", place);
  }, [step]);
  h(() => {
    var _a;
    return (_a = heading.current) == null ? void 0 : _a.focus();
  }, [index]);
  const finish = () => {
    var _a;
    return (_a = dialog.current) == null ? void 0 : _a.close();
  };
  const move = (by) => setIndex((i) => Math.max(0, Math.min(STEPS.length - 1, i + by)));
  return /* @__PURE__ */ u(
    "dialog",
    {
      ref: dialog,
      class: "tour",
      "aria-labelledby": "tour-title",
      "aria-describedby": "tour-body",
      onClose: () => {
        markTourDone();
        onClose();
      },
      onKeyDown: (e) => {
        if (e.key === "ArrowRight") move(1);
        else if (e.key === "ArrowLeft") move(-1);
      },
      children: [
        box ? /* @__PURE__ */ u("div", { class: "tour-ring", "aria-hidden": "true", style: { top: `${box.top}px`, left: `${box.left}px`, width: `${box.width}px`, height: `${box.height}px` } }) : /* @__PURE__ */ u("div", { class: "tour-shade", "aria-hidden": "true" }),
        /* @__PURE__ */ u("div", { ref: card, class: `tour-card${cardPosition(box, cardHeight) ? "" : " centered"}`, style: cardPosition(box, cardHeight) ?? { top: "", left: "" }, children: [
          /* @__PURE__ */ u("div", { class: "tour-head", children: [
            /* @__PURE__ */ u(Icon, { name: step.icon, tile: "info", tileSize: 40 }),
            /* @__PURE__ */ u("span", { class: "meta num", children: [
              "Step ",
              index + 1,
              " of ",
              STEPS.length
            ] })
          ] }),
          /* @__PURE__ */ u("h2", { id: "tour-title", ref: heading, tabIndex: -1, children: step.title }),
          /* @__PURE__ */ u("p", { id: "tour-body", children: step.body }),
          /* @__PURE__ */ u("div", { class: "tour-actions", children: [
            !last && /* @__PURE__ */ u("button", { type: "button", class: "btn quiet", onClick: finish, children: "Skip tour" }),
            /* @__PURE__ */ u("span", { class: "spacer" }),
            index > 0 && /* @__PURE__ */ u("button", { type: "button", class: "btn", onClick: () => move(-1), children: "Back" }),
            /* @__PURE__ */ u("button", { type: "button", class: "btn primary", onClick: () => last ? finish() : move(1), children: last ? "Done" : "Next" })
          ] })
        ] })
      ]
    }
  );
}
const METHODS = [
  { value: "merge", label: "Create a merge commit" },
  { value: "squash", label: "Squash and merge" },
  { value: "rebase", label: "Rebase and merge" }
];
const CHECKS_SHOWN = 8;
const BUCKETS = {
  failed: { order: 0, label: "Failed", tone: "err" },
  pending: { order: 1, label: "Pending", tone: "info" },
  unknown: { order: 2, label: "Unclear", tone: "warn" },
  passed: { order: 3, label: "Passed", tone: "ok" },
  neutral: { order: 4, label: "Neutral", tone: "muted" }
};
const checkLabel = ({ bucket, state }) => bucket === "neutral" && state === "SKIPPED" ? "Skipped" : BUCKETS[bucket].label;
const liveHeadOf = ({ pr }) => typeof pr.headRefOid === "string" && /^[0-9a-f]{40}$/i.test(pr.headRefOid) ? pr.headRefOid : null;
function blockReasonOf(precheck) {
  if (precheck.externalRunActive) return "An external project000 run is active — wait for it to finish before merging.";
  if (!precheck.gitClean) {
    return precheck.dirtyCount > 0 ? "Your local working tree has unsaved changes — commit or stash before merging." : "Local Git status could not be verified — check your repository before merging.";
  }
  if (!precheck.baseBranch) return "No local main or master base branch was found.";
  if (precheck.runsStatus === "error" || precheck.runsMalformed > 0) return "Local Studio run history could not be read cleanly.";
  if (!precheck.mergeReadiness.eligible) return precheck.mergeReadiness.reason || "This pull request is not ready to merge.";
  return liveHeadOf(precheck) ? null : "GitHub did not report a full 40-character head commit SHA.";
}
function receiptOf(result, prNumber) {
  if (result.merged === true) {
    const commit = result.mergeCommitOid;
    return result.synced ? { tone: "ok", merged: true, commit, text: `Merged PR #${prNumber} on GitHub and synced your local base branch.` } : {
      tone: "warn",
      merged: true,
      commit,
      text: `Merged PR #${prNumber} on GitHub — local sync not confirmed.`,
      detail: result.syncReason || "Check your local repository status before syncing."
    };
  }
  switch (result.mergeState) {
    case "pending":
      return { tone: "info", merged: false, text: `GitHub accepted the merge request, but PR #${prNumber} is still open (for example, waiting in a merge queue). Local sync did not run.` };
    case "blocked":
      return { tone: "warn", merged: false, text: result.error || "Merge was blocked by a safety check." };
    case "failed":
      return { tone: "err", merged: false, text: result.error || "GitHub refused to merge the pull request." };
    default:
      return { tone: "warn", merged: false, text: result.error || "The merge outcome could not be confirmed automatically. Check GitHub before retrying or running project000 sync." };
  }
}
function errorReceipt(err) {
  const refused = err instanceof ApiError && (err.status < 500 || err.body.merged === false);
  return {
    tone: "err",
    merged: false,
    text: err instanceof ApiError ? err.message : "Studio could not be reached.",
    detail: refused ? void 0 : "It is not known whether the pull request was merged. Check GitHub before trying again."
  };
}
function CheckList({ checks }) {
  const items = [...checks.items].sort((a, b) => BUCKETS[a.bucket].order - BUCKETS[b.bucket].order).slice(0, CHECKS_SHOWN);
  return /* @__PURE__ */ u("div", { class: "merge-checks", children: [
    /* @__PURE__ */ u("p", { children: [
      checks.passed,
      " passed · ",
      checks.failed,
      " failed · ",
      checks.pending,
      " pending",
      checks.unknown > 0 && ` · ${checks.unknown} unclear`,
      checks.neutral > 0 && ` · ${checks.neutral} neutral or skipped`
    ] }),
    checks.truncated && /* @__PURE__ */ u("p", { class: "meta", children: "GitHub may not have listed every check." }),
    items.length > 0 && /* @__PURE__ */ u("ul", { children: items.map((item, i) => /* @__PURE__ */ u("li", { children: [
      /* @__PURE__ */ u("span", { children: item.name }),
      /* @__PURE__ */ u("span", { class: `badge ${BUCKETS[item.bucket].tone}`, children: checkLabel(item) })
    ] }, i)) }),
    checks.total > items.length && /* @__PURE__ */ u("p", { class: "meta", children: [
      "Showing ",
      items.length,
      " of ",
      checks.total,
      " checks."
    ] })
  ] });
}
function Facts({ precheck, initialHeadSha }) {
  const { pr, baseBranch } = precheck;
  const headChanged = typeof pr.headRefOid === "string" && pr.headRefOid.toLowerCase() !== initialHeadSha.toLowerCase();
  const workingTree = precheck.gitClean ? "Clean" : precheck.dirtyCount > 0 ? `${precheck.dirtyCount} unsaved file(s)` : "Status could not be read";
  return /* @__PURE__ */ u("dl", { class: "merge-facts", children: [
    /* @__PURE__ */ u("dt", { children: "Repository" }),
    /* @__PURE__ */ u("dd", { children: precheck.originSlug }),
    /* @__PURE__ */ u("dt", { children: "Merges into" }),
    /* @__PURE__ */ u("dd", { children: pr.baseRefName ?? "Unknown" }),
    /* @__PURE__ */ u("dt", { children: "Local base branch" }),
    /* @__PURE__ */ u("dd", { children: [
      baseBranch ?? "Not found",
      pr.baseRefName && baseBranch && pr.baseRefName !== baseBranch && /* @__PURE__ */ u(S, { children: [
        " ",
        /* @__PURE__ */ u("span", { class: "badge warn", children: "Differs from the pull request target" })
      ] })
    ] }),
    /* @__PURE__ */ u("dt", { children: "Exact commit" }),
    /* @__PURE__ */ u("dd", { children: [
      /* @__PURE__ */ u("span", { class: "mono", children: pr.headRefOid ?? "Not reported" }),
      headChanged && /* @__PURE__ */ u(S, { children: [
        " ",
        /* @__PURE__ */ u("span", { class: "badge warn", children: "Changed since you opened this card" })
      ] })
    ] }),
    /* @__PURE__ */ u("dt", { children: "GitHub CI checks" }),
    /* @__PURE__ */ u("dd", { children: /* @__PURE__ */ u(CheckList, { checks: precheck.mergeReadiness.checks }) }),
    /* @__PURE__ */ u("dt", { children: "Working tree" }),
    /* @__PURE__ */ u("dd", { children: workingTree }),
    /* @__PURE__ */ u("dt", { children: "External runs" }),
    /* @__PURE__ */ u("dd", { children: precheck.externalRunActive ? "Active run detected" : "None active" }),
    /* @__PURE__ */ u("dt", { children: "Run history" }),
    /* @__PURE__ */ u("dd", { children: precheck.runsStatus === "ok" && precheck.runsMalformed === 0 ? "Readable" : "Unreadable or damaged" })
  ] });
}
function MergeModal({ target, onSettled, onClose }) {
  const { projectId, prNumber } = target;
  const dialog = A(null);
  const [phase, setPhase] = d("checking");
  const [precheck, setPrecheck] = d(null);
  const [checkError, setCheckError] = d("");
  const [method, setMethod] = d("merge");
  const [receipt, setReceipt] = d(null);
  const inFlight = A(false);
  const checkSeq = A(0);
  const check = async () => {
    if (inFlight.current) return;
    const seq = ++checkSeq.current;
    setPhase("checking");
    setPrecheck(null);
    setCheckError("");
    setReceipt(null);
    try {
      const reply = await api.getPrStatus(projectId, prNumber);
      if (seq !== checkSeq.current) return;
      setPrecheck(reply);
      setPhase("ready");
    } catch (err) {
      if (seq !== checkSeq.current) return;
      setCheckError(err instanceof ApiError ? err.message : "Studio could not be reached.");
      setPhase("failed");
    }
  };
  _(() => {
    var _a;
    return (_a = dialog.current) == null ? void 0 : _a.showModal();
  }, []);
  h(() => {
    void check();
    return () => {
      checkSeq.current++;
    };
  }, []);
  const merging = phase === "merging";
  const close = () => {
    var _a;
    if (inFlight.current) return;
    if (typeof ((_a = dialog.current) == null ? void 0 : _a.close) === "function" && dialog.current.open) dialog.current.close();
    else onClose();
  };
  const closed = () => {
    var _a;
    if (inFlight.current) (_a = dialog.current) == null ? void 0 : _a.showModal();
    else onClose();
  };
  const liveHeadSha = precheck && liveHeadOf(precheck);
  const blockReason = precheck && blockReasonOf(precheck);
  const canConfirm = phase === "ready" && blockReason === null && liveHeadSha !== null;
  const confirm = async () => {
    if (!canConfirm || inFlight.current) return;
    inFlight.current = true;
    setPhase("merging");
    let next;
    try {
      next = receiptOf(await api.mergePr(projectId, { number: prNumber, expectedHeadSha: liveHeadSha, method, confirm: true }), prNumber);
    } catch (err) {
      next = errorReceipt(err);
    }
    inFlight.current = false;
    setReceipt(next);
    setPhase("settled");
    void onSettled();
  };
  return /* @__PURE__ */ u(
    "dialog",
    {
      ref: dialog,
      id: "merge-modal",
      class: "merge-modal",
      "aria-labelledby": "merge-modal-title",
      onClose: closed,
      onCancel: (e) => {
        if (inFlight.current) e.preventDefault();
      },
      onClick: (e) => {
        if (e.target === dialog.current) close();
      },
      children: /* @__PURE__ */ u("div", { class: "merge-modal-body", children: [
        /* @__PURE__ */ u("div", { class: "phead", children: [
          /* @__PURE__ */ u("h2", { id: "merge-modal-title", children: [
            "Merge PR #",
            prNumber
          ] }),
          /* @__PURE__ */ u("button", { type: "button", id: "merge-modal-close", class: "icon-btn", "aria-label": "Close merge dialog", disabled: merging, onClick: close, children: /* @__PURE__ */ u(Icon, { name: "close" }) })
        ] }),
        /* @__PURE__ */ u("div", { class: "merge-modal-scroll", children: [
          /* @__PURE__ */ u("div", { children: [
            /* @__PURE__ */ u("p", { class: "meta", children: [
              target.projectName,
              " · Pull Request #",
              prNumber
            ] }),
            /* @__PURE__ */ u("p", { class: "merge-title", children: (precheck == null ? void 0 : precheck.pr.title) || target.prTitle }),
            target.prUrl && /* @__PURE__ */ u("a", { href: target.prUrl, target: "_blank", rel: "noopener noreferrer", children: [
              "Open PR #",
              prNumber,
              " on GitHub"
            ] })
          ] }),
          precheck && !receipt && /* @__PURE__ */ u(Facts, { precheck, initialHeadSha: target.initialHeadSha }),
          /* @__PURE__ */ u("div", { class: "merge-method", children: [
            /* @__PURE__ */ u("label", { class: "field-label", for: "merge-method", children: "Merge strategy" }),
            /* @__PURE__ */ u(
              "select",
              {
                id: "merge-method",
                "aria-label": "Merge strategy",
                value: method,
                disabled: merging || phase === "settled",
                onChange: (e) => setMethod(e.currentTarget.value),
                children: METHODS.map(({ value, label }) => /* @__PURE__ */ u("option", { value, children: label }, value))
              }
            )
          ] })
        ] }),
        /* @__PURE__ */ u("div", { role: "status", children: [
          phase === "checking" && /* @__PURE__ */ u("p", { class: "note", children: "Checking live GitHub CI and local Git status…" }),
          merging && /* @__PURE__ */ u("p", { class: "note", children: "Merging on GitHub and syncing local base branch…" }),
          phase === "ready" && blockReason !== null && /* @__PURE__ */ u("p", { class: "note warn", children: blockReason })
        ] }),
        phase === "failed" && /* @__PURE__ */ u("p", { class: "note err", role: "alert", children: checkError }),
        receipt && /* @__PURE__ */ u("div", { class: `note ${receipt.tone} merge-receipt`, "data-merge-receipt": receipt.tone, role: receipt.tone === "ok" || receipt.tone === "info" ? "status" : "alert", children: [
          /* @__PURE__ */ u("p", { children: /* @__PURE__ */ u("strong", { children: receipt.text }) }),
          receipt.detail && /* @__PURE__ */ u("p", { children: receipt.detail }),
          receipt.commit && /* @__PURE__ */ u("p", { children: [
            "Merge commit ",
            /* @__PURE__ */ u("span", { class: "mono", children: receipt.commit })
          ] })
        ] }),
        /* @__PURE__ */ u("div", { class: "controls merge-actions", children: (receipt == null ? void 0 : receipt.merged) ? /* @__PURE__ */ u("button", { type: "button", class: "btn primary", onClick: close, children: "Done" }) : /* @__PURE__ */ u(S, { children: [
          !receipt && /* @__PURE__ */ u("button", { type: "button", class: "btn primary", "data-action": "confirm-merge", disabled: !canConfirm, onClick: () => void confirm(), children: "Confirm Merge & Sync" }),
          /* @__PURE__ */ u("button", { type: "button", class: "btn", "data-action": "recheck-pr", disabled: merging || phase === "checking", onClick: () => void check(), children: "Re-check GitHub" }),
          /* @__PURE__ */ u("button", { type: "button", class: "btn", disabled: merging, onClick: close, children: receipt || phase === "failed" ? "Close" : "Cancel" })
        ] }) })
      ] })
    }
  );
}
const MAX_CYCLES = 24;
const MAX_WEEKS = 4;
const MAX_ITEMS = 30;
const drafts = /* @__PURE__ */ new Map();
const watchers = /* @__PURE__ */ new Set();
function putDraft(projectId, draft) {
  if (draft) drafts.set(projectId, draft);
  else drafts.delete(projectId);
  for (const notify of watchers) notify();
}
addEventListener("beforeunload", (event) => {
  if ([...drafts.values()].some((draft) => draft.edits.length > 0)) event.preventDefault();
});
const MAX_ID = 40;
function separateIds(entries) {
  const total = /* @__PURE__ */ new Map();
  for (const { id } of entries) total.set(id, (total.get(id) ?? 0) + 1);
  const taken = new Set(total.keys());
  const seen = /* @__PURE__ */ new Map();
  for (const entry of entries) {
    const shared = entry.id;
    const size = total.get(shared) ?? 1;
    if (size === 1) continue;
    const nth = (seen.get(shared) ?? 0) + 1;
    seen.set(shared, nth);
    for (let retry = 0; taken.has(entry.id); retry++) {
      const suffix = `~${nth}of${size}${retry > 0 ? `.${retry}` : ""}`;
      entry.id = shared.slice(0, MAX_ID - suffix.length) + suffix;
    }
    taken.add(entry.id);
  }
}
function withDistinctIds(saved) {
  const doc = structuredClone(saved);
  for (const cycle of doc.cycles) {
    separateIds(cycle.weeks);
    separateIds(cycle.weeks.flatMap((week) => week.items));
  }
  return doc;
}
function replay(base, edits) {
  const doc = structuredClone(base);
  const missed = edits.filter((edit) => !edit.apply(doc)).length;
  return { doc, missed };
}
const uid = (prefix) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
function today() {
  const now = /* @__PURE__ */ new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
function onCycle(cycleId, key, change) {
  return {
    key: key && `${cycleId}|${key}`,
    apply: (doc) => {
      const cycle = doc.cycles.find((c) => c.id === cycleId);
      return cycle !== void 0 && cycle.status === "active" && change(cycle);
    }
  };
}
const setText = (cycleId, field, value) => onCycle(cycleId, field, (cycle) => {
  cycle[field] = value;
  return true;
});
function addItem(cycleId, weekId, title) {
  const id = uid("o");
  return onCycle(cycleId, null, (cycle) => {
    if (cycle.weeks.some((w) => w.items.some((i) => i.id === id))) return true;
    const week = cycle.weeks.find((w) => w.id === weekId);
    if (!week || week.items.length >= MAX_ITEMS) return false;
    week.items.push({ id, title, done: false });
    return true;
  });
}
function onItem(cycleId, { id, title }, key, change, missing = () => false) {
  return onCycle(cycleId, key, (cycle) => {
    for (const week of cycle.weeks) {
      const item = week.items.find((i) => i.id === id && i.title === title);
      if (item) return change(week, item, cycle);
    }
    return missing(cycle);
  });
}
const setDone = (cycleId, target, done) => onItem(cycleId, target, `done|${target.id}`, (_week, item) => {
  item.done = done;
  return true;
});
const removeItem = (cycleId, target) => {
  const { id, title } = target;
  const gone = (cycle) => !cycle.weeks.some((week) => week.items.some((i) => i.id === id || i.title === title));
  return onItem(cycleId, target, null, (week, item) => {
    week.items = week.items.filter((i) => i !== item);
    return true;
  }, gone);
};
const moveItem = (cycleId, target, toId) => onItem(cycleId, target, null, (from, item, cycle) => {
  const to = cycle.weeks.find((w) => w.id === toId);
  if (!to) return false;
  if (to === from) return true;
  if (to.items.length >= MAX_ITEMS) return false;
  from.items = from.items.filter((i) => i !== item);
  to.items.push(item);
  return true;
});
function addWeek(cycleId) {
  const id = uid("w");
  return onCycle(cycleId, null, (cycle) => {
    if (cycle.weeks.some((w) => w.id === id)) return true;
    if (cycle.weeks.length >= MAX_WEEKS) return false;
    cycle.weeks.push({ id, label: `Week ${cycle.weeks.length + 1}`, items: [] });
    return true;
  });
}
function archiveActive(doc, date) {
  for (const cycle of doc.cycles) {
    if (cycle.status !== "active") continue;
    cycle.status = "archived";
    cycle.endedAt = date;
  }
}
function newCycle(id) {
  const date = today();
  return {
    key: null,
    apply: (doc) => {
      if (doc.cycles.some((c) => c.id === id)) return true;
      if (doc.cycles.length >= MAX_CYCLES) return false;
      const previous = doc.cycles.find((c) => c.id === doc.activeCycleId);
      archiveActive(doc, date);
      doc.cycles.push({
        id,
        cycleTitle: `Cycle ${doc.cycles.length + 1}`,
        northStar: (previous == null ? void 0 : previous.northStar) ?? "",
        status: "active",
        startedAt: date,
        endedAt: null,
        weeks: [1, 2, 3, 4].map((n) => ({ id: `w${n}`, label: `Week ${n}`, items: [] }))
      });
      doc.activeCycleId = id;
      return true;
    }
  };
}
function setActive(cycleId, active) {
  const date = today();
  return {
    key: null,
    apply: (doc) => {
      const cycle = doc.cycles.find((c) => c.id === cycleId);
      if (!cycle) return false;
      if (!active) {
        if (cycle.status === "active") archiveActive(doc, date);
        return true;
      }
      if (cycle.status !== "active") archiveActive(doc, date);
      cycle.status = "active";
      cycle.endedAt = null;
      doc.activeCycleId = cycleId;
      return true;
    }
  };
}
const isCyclesDocument = (value) => value !== null && typeof value === "object" && Array.isArray(value.cycles);
async function save(projectId, draft, onSaved) {
  const { doc } = replay(draft.base.doc, draft.edits);
  putDraft(projectId, { ...draft, saving: true, message: null });
  const keep = (text2, tone, conflict = null) => putDraft(projectId, { ...draft, saving: false, conflict, message: { text: text2, tone } });
  try {
    const saved = await api.saveCycles(projectId, { ...doc, ...draft.base.version === null ? {} : { expectedVersion: draft.base.version } });
    putDraft(projectId, null);
    onSaved(projectId, saved.cycles, saved.cyclesVersion);
  } catch (err) {
    if (!(err instanceof ApiError)) return keep("Studio could not be reached, so this may not have been saved. Your edits are still here.", "err");
    const { cycles, cyclesVersion, cyclesStatus } = err.body;
    if (err.status !== 409) return keep(`Not saved: ${err.message}. Your edits are still here.`, "err");
    if (cyclesStatus === "unreadable" || !isCyclesDocument(cycles)) {
      return keep("The saved cycle file could not be read safely, so nothing was written. Your edits are still here.", "err");
    }
    keep("Not saved yet. Nothing was overwritten, and your edits are still here.", "warn", { doc: withDistinctIds(cycles), version: typeof cyclesVersion === "string" ? cyclesVersion : null });
  }
}
function WeekCard({ cycleId, week, previous, next, now, locked, embedded, onEdit }) {
  const [title, setTitle] = d("");
  const full = week.items.length >= MAX_ITEMS;
  const add = (e) => {
    e.preventDefault();
    if (!title.trim() || full || locked) return;
    onEdit(addItem(cycleId, week.id, title.trim()));
    setTitle("");
  };
  return /* @__PURE__ */ u("section", { class: "week", "aria-label": week.label, children: [
    /* @__PURE__ */ u("div", { class: "phead", children: [
      embedded ? /* @__PURE__ */ u("h5", { class: "panel-title", children: week.label }) : /* @__PURE__ */ u("h3", { class: "panel-title", children: week.label }),
      now && /* @__PURE__ */ u("span", { class: "badge info", children: "This week" }),
      /* @__PURE__ */ u("span", { class: "spacer" }),
      /* @__PURE__ */ u("span", { class: "meta num", children: [
        week.items.filter((item) => item.done).length,
        " of ",
        week.items.length,
        " done"
      ] })
    ] }),
    week.items.length === 0 && /* @__PURE__ */ u("p", { class: "meta", children: "No outcomes yet." }),
    /* @__PURE__ */ u("ul", { class: "items", children: week.items.map((item) => /* @__PURE__ */ u("li", { children: [
      /* @__PURE__ */ u("label", { class: "check grow", children: [
        /* @__PURE__ */ u("input", { type: "checkbox", checked: item.done, disabled: locked, onChange: (e) => onEdit(setDone(cycleId, item, e.currentTarget.checked)) }),
        /* @__PURE__ */ u("span", { class: item.done ? "grow muted" : "grow", children: item.title })
      ] }),
      !locked && /* @__PURE__ */ u("span", { class: "item-acts", children: [
        previous && /* @__PURE__ */ u("button", { type: "button", class: "icon-btn", title: `Move to ${previous.label}`, "aria-label": `Move “${item.title}” to ${previous.label}`, onClick: () => onEdit(moveItem(cycleId, item, previous.id)), children: "←" }),
        next && /* @__PURE__ */ u("button", { type: "button", class: "icon-btn", title: `Move to ${next.label}`, "aria-label": `Move “${item.title}” to ${next.label}`, onClick: () => onEdit(moveItem(cycleId, item, next.id)), children: "→" }),
        /* @__PURE__ */ u("button", { type: "button", class: "icon-btn", title: "Delete", "aria-label": `Delete “${item.title}”`, onClick: () => onEdit(removeItem(cycleId, item)), children: "×" })
      ] })
    ] }, item.id)) }),
    !locked && /* @__PURE__ */ u("form", { class: "additem", onSubmit: add, children: [
      /* @__PURE__ */ u("input", { type: "text", maxLength: 160, placeholder: full ? "This week is full" : "Add an outcome", "aria-label": `Add an outcome to ${week.label}`, disabled: full, value: title, onInput: (e) => setTitle(e.currentTarget.value) }),
      /* @__PURE__ */ u("button", { type: "submit", class: "btn", disabled: full || !title.trim(), children: "Add" })
    ] })
  ] });
}
function currentWeek(cycle) {
  const start = Date.parse(`${cycle.startedAt ?? ""}T00:00:00Z`);
  if (cycle.status !== "active" || !Number.isFinite(start)) return -1;
  return Math.min(cycle.weeks.length - 1, Math.max(0, Math.floor((Date.now() - start) / (7 * 864e5))));
}
function ConflictNote({ projectId, draft, conflict, onUseSaved }) {
  const replaced = conflict.doc.cycles.flatMap((cycle) => {
    const before = draft.base.doc.cycles.find((c) => c.id === cycle.id);
    const typed = draft.edits.some((edit) => edit.key === `${cycle.id}|northStar`);
    return typed && before && before.northStar !== cycle.northStar ? [cycle.northStar] : [];
  });
  const rebase = () => {
    const { missed } = replay(conflict.doc, draft.edits);
    putDraft(projectId, {
      base: conflict,
      edits: draft.edits,
      saving: false,
      conflict: null,
      message: missed > 0 ? { text: `${missed} of your edits no longer fit the newer version and will be left out. Check the page, then Save.`, tone: "warn" } : { text: "Your edits now sit on top of the newer version. Check the page, then Save.", tone: "ok" }
    });
  };
  return /* @__PURE__ */ u("div", { class: "note warn block stack", role: "alert", children: [
    /* @__PURE__ */ u("p", { children: [
      /* @__PURE__ */ u("strong", { children: "These cycles were saved somewhere else first." }),
      " Your edits are safe, and nothing was overwritten."
    ] }),
    replaced.map((text2) => /* @__PURE__ */ u("p", { children: [
      "The North Star saved there reads: “",
      text2 || "empty",
      "”. Keeping your edits replaces it."
    ] }, text2)),
    /* @__PURE__ */ u("div", { class: "controls", children: [
      /* @__PURE__ */ u("button", { type: "button", class: "btn primary", onClick: rebase, children: "Keep my edits" }),
      /* @__PURE__ */ u("button", { type: "button", class: "btn", onClick: onUseSaved, children: "Use the saved version" })
    ] })
  ] });
}
function CyclesView({ projectId, state, onSaved, embedded = false }) {
  const [, redraw] = d(0);
  const [viewId, setViewId] = d(null);
  h(() => {
    const notify = () => redraw((n) => n + 1);
    watchers.add(notify);
    return () => {
      watchers.delete(notify);
    };
  }, []);
  const saved = T(() => withDistinctIds(state.cycles), [state.cycles]);
  const draft = drafts.get(projectId) ?? null;
  const conflict = (draft == null ? void 0 : draft.conflict) ?? null;
  const doc = draft ? replay(draft.base.doc, draft.edits).doc : saved;
  const cycle = doc.cycles.find((c) => c.id === viewId) ?? doc.cycles.find((c) => c.id === doc.activeCycleId) ?? doc.cycles[0];
  const unreadable = state.cyclesStatus === "unreadable";
  const frozen = unreadable || (draft == null ? void 0 : draft.saving) === true || conflict !== null;
  const locked = frozen || cycle.status === "archived";
  const dirty = draft !== null && draft.edits.length > 0;
  const untitled = doc.cycles.some((c) => !c.cycleTitle.trim());
  const items = cycle.weeks.flatMap((week) => week.items);
  const nowIndex = currentWeek(cycle);
  const edit = (next) => {
    const current = drafts.get(projectId) ?? { base: { doc: saved, version: state.cyclesVersion }, edits: [], saving: false, conflict: null, message: null };
    if (current.saving || current.conflict) return;
    const last = current.edits.at(-1);
    const edits = next.key !== null && (last == null ? void 0 : last.key) === next.key ? current.edits.slice(0, -1) : current.edits;
    putDraft(projectId, { ...current, edits: [...edits, next], message: null });
  };
  const startCycle = () => {
    const id = uid("c");
    edit(newCycle(id));
    setViewId(id);
  };
  return /* @__PURE__ */ u(S, { children: [
    /* @__PURE__ */ u("div", { class: "phead", children: [
      embedded ? /* @__PURE__ */ u("h4", { class: "panel-title", children: "Cycles & Weeks" }) : /* @__PURE__ */ u("h2", { children: "Cycles & Weeks" }),
      /* @__PURE__ */ u("span", { class: "spacer" }),
      dirty && !draft.saving && /* @__PURE__ */ u("button", { type: "button", class: "btn quiet", disabled: frozen, onClick: () => putDraft(projectId, null), children: "Discard edits" }),
      /* @__PURE__ */ u(
        "button",
        {
          type: "button",
          id: "cy-save",
          class: "btn primary",
          disabled: !dirty || frozen || untitled,
          onClick: () => {
            if (draft) void save(projectId, draft, onSaved);
          },
          children: (draft == null ? void 0 : draft.saving) ? "Saving" : dirty ? "Save" : "Saved"
        }
      )
    ] }),
    /* @__PURE__ */ u("p", { class: "lede", children: "One North Star, four weeks, and the outcomes that get you there." }),
    unreadable && /* @__PURE__ */ u("p", { class: "note err block", role: "alert", children: [
      "The saved cycle file could not be read safely, so editing is off to protect it. ",
      state.cyclesError
    ] }),
    draft && conflict && /* @__PURE__ */ u(
      ConflictNote,
      {
        projectId,
        draft,
        conflict,
        onUseSaved: () => {
          onSaved(projectId, conflict.doc, conflict.version);
          putDraft(projectId, null);
        }
      }
    ),
    !conflict && (draft == null ? void 0 : draft.message) && /* @__PURE__ */ u("div", { class: "block", children: /* @__PURE__ */ u(ActionNote, { message: draft.message }) }),
    untitled && /* @__PURE__ */ u("p", { class: "note warn block", role: "status", children: "Give every cycle a title before saving." }),
    /* @__PURE__ */ u("div", { class: "controls block", children: [
      /* @__PURE__ */ u("select", { "aria-label": "Cycle", value: cycle.id, onChange: (e) => setViewId(e.currentTarget.value), children: doc.cycles.map((c) => /* @__PURE__ */ u("option", { value: c.id, children: [
        c.cycleTitle || "Untitled cycle",
        c.status === "archived" ? " (archived)" : ""
      ] }, c.id)) }),
      /* @__PURE__ */ u("span", { class: `badge ${cycle.status === "active" ? "ok" : ""}`, children: cycle.status === "active" ? "Active" : "Archived, read-only" }),
      /* @__PURE__ */ u("span", { class: "meta num", children: [
        items.filter((item) => item.done).length,
        " of ",
        items.length,
        " outcomes done"
      ] }),
      /* @__PURE__ */ u("span", { class: "spacer" }),
      cycle.status === "active" ? /* @__PURE__ */ u("button", { type: "button", class: "btn", disabled: frozen, onClick: () => edit(setActive(cycle.id, false)), children: "Archive" }) : /* @__PURE__ */ u("button", { type: "button", class: "btn", disabled: frozen, onClick: () => edit(setActive(cycle.id, true)), children: "Make active" }),
      /* @__PURE__ */ u("button", { type: "button", class: "btn", disabled: frozen || doc.cycles.length >= MAX_CYCLES, title: "Archives the active cycle and starts four fresh weeks", onClick: startCycle, children: "New cycle" })
    ] }),
    /* @__PURE__ */ u("section", { class: "panel stack", "aria-label": "Cycle goal", children: [
      /* @__PURE__ */ u("label", { class: "field-label", for: "cy-northstar", children: "North Star" }),
      /* @__PURE__ */ u("textarea", { id: "cy-northstar", rows: 3, maxLength: 300, placeholder: "What does winning this cycle look like?", disabled: locked, value: cycle.northStar, onInput: (e) => edit(setText(cycle.id, "northStar", e.currentTarget.value)) }),
      /* @__PURE__ */ u("label", { class: "field-label", for: "cy-title", children: "Cycle title" }),
      /* @__PURE__ */ u("input", { id: "cy-title", type: "text", maxLength: 120, disabled: locked, value: cycle.cycleTitle, onInput: (e) => edit(setText(cycle.id, "cycleTitle", e.currentTarget.value)) })
    ] }),
    /* @__PURE__ */ u("div", { class: "weeks", children: cycle.weeks.map((week, i) => /* @__PURE__ */ u(WeekCard, { cycleId: cycle.id, week, previous: cycle.weeks[i - 1], next: cycle.weeks[i + 1], now: i === nowIndex, locked, embedded, onEdit: edit }, `${cycle.id}|${week.id}`)) }),
    !locked && cycle.weeks.length < MAX_WEEKS && /* @__PURE__ */ u("button", { type: "button", class: "btn block", onClick: () => edit(addWeek(cycle.id)), children: "Add week" }),
    /* @__PURE__ */ u("section", { class: "panel stack", "aria-label": "Reflection", children: [
      /* @__PURE__ */ u("label", { class: "field-label", for: "cy-reflection", children: "Reflection" }),
      /* @__PURE__ */ u("textarea", { id: "cy-reflection", rows: 2, maxLength: 500, placeholder: "What shipped well, and what changes next cycle?", disabled: locked, value: cycle.reflection ?? "", onInput: (e) => edit(setText(cycle.id, "reflection", e.currentTarget.value)) })
    ] })
  ] });
}
function fixPrompt(item, projectName) {
  var _a;
  return [
    `Project: ${projectName}`,
    `Task: ${item.title}`,
    `Branch: ${item.branch ?? "(not recorded)"}`,
    `Status on the Mission Board: ${item.label}`,
    ...item.prUrl ? [`Pull request: ${item.prUrl}`] : [],
    `What happened: ${item.summary}`,
    "",
    ((_a = item.run) == null ? void 0 : _a.board.status) === "parked" ? "Inspect the parked stash and branch read-only, tell me whether this work is still needed, and propose the cleanest way to resolve it safely." : "Inspect this branch and its latest run receipt read-only, explain the root cause in plain English, and propose the cleanest next brick or fix."
  ].join("\n");
}
function CopyFixPrompt({ prompt }) {
  const [note, setNote] = d("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setNote("Copied. Paste it to your Architect.");
    } catch {
      setNote("The browser blocked copying.");
    }
  };
  return /* @__PURE__ */ u(S, { children: [
    /* @__PURE__ */ u("button", { type: "button", class: "btn", "data-action": "copy-fix-prompt", onClick: () => void copy(), children: "Copy Fix Prompt" }),
    /* @__PURE__ */ u("span", { class: "meta", role: "status", children: note })
  ] });
}
function RunCard({ item, projectName, busy, onDismiss, onRestore, onMerge }) {
  var _a;
  const { run } = item;
  const took = typeof (run == null ? void 0 : run.duration_ms) === "number" ? ` · took ${fmtDuration(run.duration_ms)}` : "";
  const learning = run == null ? void 0 : run.learning;
  const needsEye = item.kind === "needs-attention";
  const fixable = needsEye || item.kind === "active" && ((_a = run == null ? void 0 : run.board) == null ? void 0 : _a.stale) === true;
  return /* @__PURE__ */ u("article", { class: "card", "data-needs-eye": needsEye ? "true" : void 0, children: [
    /* @__PURE__ */ u("div", { class: "head", children: [
      /* @__PURE__ */ u("span", { class: `badge ${item.tone}`, children: item.label }),
      item.timestamp && /* @__PURE__ */ u("span", { class: "meta num", children: [
        fmtRelative(item.timestamp, Date.now()),
        took
      ] })
    ] }),
    /* @__PURE__ */ u("p", { class: "ctitle", children: item.title }),
    /* @__PURE__ */ u("p", { class: "muted", children: item.summary }),
    learning && /* @__PURE__ */ u("details", { class: "learn", children: [
      /* @__PURE__ */ u("summary", { children: "30-second Learning Card" }),
      /* @__PURE__ */ u("dl", { children: [
        /* @__PURE__ */ u("dt", { children: "What changed" }),
        /* @__PURE__ */ u("dd", { children: learning.what || "Not recorded" }),
        /* @__PURE__ */ u("dt", { children: "How it works" }),
        /* @__PURE__ */ u("dd", { children: learning.how || "Not recorded" }),
        /* @__PURE__ */ u("dt", { children: "Why it matters" }),
        /* @__PURE__ */ u("dd", { children: learning.why || "Not recorded" }),
        /* @__PURE__ */ u("dt", { children: "Watch out for" }),
        /* @__PURE__ */ u("dd", { children: learning.watch || "Not recorded" })
      ] })
    ] }),
    /* @__PURE__ */ u("div", { class: "dev-only", children: [
      /* @__PURE__ */ u("p", { class: "mono muted", children: [
        item.branch ?? "No branch recorded",
        (run == null ? void 0 : run.verdict) ? ` · ${run.verdict}` : "",
        (run == null ? void 0 : run.rounds) ? ` · round ${run.rounds} of ${run.max_rounds ?? "?"}` : ""
      ] }),
      (run == null ? void 0 : run.issue) && /* @__PURE__ */ u("p", { class: "mono muted", children: run.issue })
    ] }),
    (item.prUrl || fixable || onDismiss || onRestore || onMerge) && /* @__PURE__ */ u("div", { class: "foot", children: [
      onMerge && /* @__PURE__ */ u("button", { type: "button", class: "btn primary", "data-action": "merge-sync", disabled: busy, onClick: onMerge, children: "Merge & Sync" }),
      item.prUrl && /* @__PURE__ */ u("a", { class: onMerge ? "btn" : "btn primary", href: item.prUrl, target: "_blank", rel: "noopener noreferrer", children: [
        "Open ",
        item.prNumber === null ? "pull request" : `PR #${item.prNumber}`
      ] }),
      fixable && /* @__PURE__ */ u(CopyFixPrompt, { prompt: fixPrompt(item, projectName) }),
      onDismiss && /* @__PURE__ */ u("button", { type: "button", class: "btn quiet", title: "Moves this card to Past, where you can restore it", disabled: busy, onClick: onDismiss, children: "Dismiss" }),
      onRestore && /* @__PURE__ */ u("button", { type: "button", class: "btn quiet", disabled: busy, onClick: onRestore, children: "Restore" })
    ] })
  ] });
}
function Section({ id, title, note, children }) {
  return /* @__PURE__ */ u("section", { class: "bsect", "data-board-section": id, "aria-labelledby": `bsect-${id}`, children: [
    /* @__PURE__ */ u("div", { class: "bhead", children: [
      /* @__PURE__ */ u("h3", { id: `bsect-${id}`, children: title }),
      /* @__PURE__ */ u("span", { class: "meta", children: note })
    ] }),
    children
  ] });
}
const FUTURE_LABEL = { "north-star": "North Star", cycle: "Current cycle", "next-priority": "Next priority" };
function FuturePlan({ items }) {
  if (items.length === 0) return /* @__PURE__ */ u("div", { class: "card empty", children: "Nothing planned yet. Open Edit Cycles & Weeks below to set a North Star." });
  const planned = items.filter((item) => item.kind === "planned" || item.kind === "queued");
  return /* @__PURE__ */ u("div", { class: "card future", children: [
    items.map((item) => FUTURE_LABEL[item.kind] && /* @__PURE__ */ u("div", { children: [
      /* @__PURE__ */ u("div", { class: "flabel", children: [
        FUTURE_LABEL[item.kind],
        item.kind === "north-star" ? ` · ${item.summary}` : ""
      ] }),
      /* @__PURE__ */ u("p", { children: item.title })
    ] }, item.key)),
    planned.length > 0 && /* @__PURE__ */ u("div", { children: [
      /* @__PURE__ */ u("div", { class: "flabel", children: "Planned next" }),
      /* @__PURE__ */ u("ul", { children: planned.map((item) => /* @__PURE__ */ u("li", { children: [
        item.title,
        " ",
        /* @__PURE__ */ u("span", { class: "meta", children: item.summary })
      ] }, item.key)) })
    ] })
  ] });
}
const PAST_SHOWN = 5;
function BoardView(props) {
  var _a;
  const { projectId, state, live, job, jobRefreshing, onOpenTab } = props;
  const { project, github } = state;
  const [showAllPast, setShowAllPast] = d(false);
  const [refreshing, setRefreshing] = d(false);
  const [cyclesOpen, setCyclesOpen] = d(false);
  const [mergeTarget, setMergeTarget] = d(null);
  h(() => setMergeTarget(null), [projectId]);
  const board = bucketBoardRuns({ ...state, job });
  const urgentPresent = board.present.filter((item) => {
    var _a2, _b;
    return !((_b = (_a2 = item.run) == null ? void 0 : _a2.board) == null ? void 0 : _b.stale);
  });
  const staleItems = board.present.filter((item) => {
    var _a2, _b;
    return ((_b = (_a2 = item.run) == null ? void 0 : _a2.board) == null ? void 0 : _b.stale) === true;
  });
  const dismissedItems = dismissedBoardItems(state.dismissedItems);
  const orphans = state.orphanDismissedRuns ?? [];
  const maxRetained = state.dismissedMaxRetained ?? 300;
  const past = [...dismissedItems, ...board.past];
  const pastTotal = dismissedItems.length + board.counts.past;
  const refresh = async () => {
    setRefreshing(true);
    await props.onRefresh();
    setRefreshing(false);
  };
  const gitUnknown = !project.statusOk || !state.git.statusOk;
  const checkingGithub = github.status === "loading" || github.refreshing;
  const { busy, message, run } = useAction();
  const [actedIn, setActedIn] = d("present");
  const change = (section, work) => {
    setActedIn(section);
    void run(section, async () => {
      try {
        await work();
      } finally {
        await props.onDismissChanged();
      }
      return null;
    });
  };
  const dismiss = (keys) => change("present", async () => {
    for (const chunk of chunkDismissKeys(keys)) await api.dismissRuns(projectId, chunk);
  });
  const restore = (key) => change("past", async () => {
    await api.restoreRun(projectId, key);
  });
  const actionError = (section) => message && actedIn === section && /* @__PURE__ */ u("p", { class: `note ${message.tone} action-error`, role: "alert", children: message.text });
  const dismissKey = (item) => {
    var _a2;
    return canDismissBoardItem(item, checkingGithub) ? (_a2 = item.run) == null ? void 0 : _a2.board.runKey : void 0;
  };
  const dismissableStaleKeys = staleItems.flatMap((item) => dismissKey(item) ?? []);
  const outsideRun = isOutsideRun(live, job);
  const openMerge = (item) => setMergeTarget({
    projectId,
    projectName: project.name,
    prNumber: item.prNumber,
    prTitle: item.title,
    prUrl: item.prUrl,
    initialHeadSha: item.run.board.pr.headRefOid
  });
  const presentCard = (item) => {
    const runKey2 = dismissKey(item);
    const mergeable = canMergeBoardItem(item);
    return /* @__PURE__ */ u(
      RunCard,
      {
        item,
        projectName: project.name,
        busy: busy !== null || mergeable && (outsideRun || (job == null ? void 0 : job.status) === "running"),
        onDismiss: runKey2 ? () => dismiss([runKey2]) : void 0,
        onMerge: mergeable ? () => openMerge(item) : void 0
      },
      item.key
    );
  };
  const historyUnreadable = ((_a = state.playback) == null ? void 0 : _a.runsStatus) === "error";
  const dismissalsUnreadable = state.dismissedSettingsStatus === "error";
  const otherwiseClear = board.present.length === 0 && !gitUnknown && project.dirtyCount === 0 && github.status === "ok" && !checkingGithub && !project.osUpdate.updateAvailable && !(live == null ? void 0 : live.active) && !cleanupUnconfirmed(job);
  const runUnsettled = jobRefreshing || endedUnclean(job);
  const allClear = otherwiseClear && dismissedItems.length === 0 && !dismissalsUnreadable && !runUnsettled && !historyUnreadable && !props.stateError;
  return /* @__PURE__ */ u(S, { children: [
    /* @__PURE__ */ u("div", { class: "phead", children: [
      /* @__PURE__ */ u("h2", { children: "Mission Board" }),
      /* @__PURE__ */ u("span", { class: "spacer" }),
      /* @__PURE__ */ u("button", { type: "button", id: "refresh", class: "btn", disabled: refreshing, onClick: () => void refresh(), children: refreshing ? "Refreshing" : "Refresh" })
    ] }),
    /* @__PURE__ */ u("p", { class: "lede", children: "What is waiting on you now, what is planned next, and what already shipped." }),
    /* @__PURE__ */ u(Section, { id: "present", title: "Present", note: "Waiting on you", children: [
      /* @__PURE__ */ u("div", { class: "bnotes", children: [
        cleanupUnconfirmed(job) && /* @__PURE__ */ u("div", { class: "bnote warn", role: "alert", children: /* @__PURE__ */ u("span", { children: (job == null ? void 0 : job.cleanupWarning) ?? "The last run had to be force-stopped. Check for leftover processes before starting another." }) }),
        otherwiseClear && runUnsettled && /* @__PURE__ */ u("div", { class: "bnote warn", role: "status", children: /* @__PURE__ */ u("span", { children: jobRefreshing ? "Updating the board after the last run…" : "The last run stopped and needs your eye." }) }),
        outsideRun && /* @__PURE__ */ u("div", { class: "bnote", children: [
          /* @__PURE__ */ u("span", { children: [
            "A run is in progress on ",
            (live == null ? void 0 : live.branch) ?? "this project",
            "."
          ] }),
          /* @__PURE__ */ u("button", { type: "button", class: "btn", onClick: () => onOpenTab("engine"), children: "Watch it" })
        ] }),
        historyUnreadable && /* @__PURE__ */ u("div", { class: "bnote warn", children: /* @__PURE__ */ u("span", { children: "Run history could not be read cleanly, so Studio cannot confirm everything is clear." }) }),
        dismissalsUnreadable && /* @__PURE__ */ u("div", { class: "bnote warn", children: /* @__PURE__ */ u("span", { children: "Your saved dismissals could not be read cleanly, so dismissed cards may show up here again and Studio cannot confirm everything is clear." }) }),
        gitUnknown && /* @__PURE__ */ u("div", { class: "bnote warn", children: /* @__PURE__ */ u("span", { children: "Git status could not be read, so Studio cannot confirm that everything is saved." }) }),
        !gitUnknown && project.dirtyCount > 0 && /* @__PURE__ */ u("div", { class: "bnote warn", children: /* @__PURE__ */ u("span", { children: [
          project.dirtyCount,
          " file",
          project.dirtyCount === 1 ? "" : "s",
          " on ",
          project.branch ?? "this branch",
          " not saved to Git yet."
        ] }) }),
        project.osUpdate.updateAvailable && /* @__PURE__ */ u("div", { class: "bnote", children: [
          /* @__PURE__ */ u("span", { children: [
            "Project 000 v",
            project.osUpdate.cliVersion,
            " is ready for this project."
          ] }),
          /* @__PURE__ */ u("button", { type: "button", class: "btn", onClick: () => onOpenTab("setup"), children: "See update" })
        ] }),
        checkingGithub && /* @__PURE__ */ u("div", { class: "bnote", children: /* @__PURE__ */ u("span", { children: "Checking GitHub for pull requests." }) }),
        !checkingGithub && github.status !== "ok" && /* @__PURE__ */ u("div", { class: "bnote", children: /* @__PURE__ */ u("span", { children: "GitHub is not available right now, so open pull requests may be missing here." }) })
      ] }),
      /* @__PURE__ */ u("div", { class: "cards", children: [
        allClear && /* @__PURE__ */ u("div", { class: "card allclear", role: "status", children: [
          /* @__PURE__ */ u(Icon, { name: "check" }),
          /* @__PURE__ */ u("span", { children: [
            "All clear on ",
            project.branch ?? "this branch",
            ". Nothing is waiting on you."
          ] })
        ] }),
        urgentPresent.map(presentCard),
        !allClear && urgentPresent.length === 0 && /* @__PURE__ */ u("div", { class: "card empty", children: [
          staleItems.length > 0 ? "Nothing urgent right now. Older unresolved work is listed below." : "No open cards right now.",
          dismissedItems.length > 0 && ` ${dismissedItems.length} dismissed, listed under Past.`
        ] })
      ] }),
      actionError("present"),
      staleItems.length > 0 && /* @__PURE__ */ u("details", { class: "stale-drawer", children: [
        /* @__PURE__ */ u("summary", { children: [
          "Older unresolved (",
          staleItems.length,
          ") · over 14 days old"
        ] }),
        /* @__PURE__ */ u("div", { class: "controls", children: [
          /* @__PURE__ */ u("span", { class: "meta grow", children: [
            "Dismiss keeps your latest ",
            maxRetained,
            " entries per project (oldest roll off automatically)."
          ] }),
          checkingGithub && /* @__PURE__ */ u("span", { class: "meta", children: "Waiting for GitHub check before dismissing." }),
          !checkingGithub && dismissableStaleKeys.length > 0 && /* @__PURE__ */ u("button", { type: "button", class: "btn", disabled: busy !== null, onClick: () => dismiss(dismissableStaleKeys), children: [
            "Dismiss all (",
            dismissableStaleKeys.length,
            ")"
          ] })
        ] }),
        /* @__PURE__ */ u("div", { class: "cards", children: staleItems.map(presentCard) })
      ] })
    ] }),
    /* @__PURE__ */ u(Section, { id: "future", title: "Future", note: "Planned ahead", children: [
      /* @__PURE__ */ u(FuturePlan, { items: board.future }),
      /* @__PURE__ */ u("div", { class: "cycles-fold", "data-cycles-fold": "true", children: [
        /* @__PURE__ */ u("button", { type: "button", id: "cycles-toggle", class: "btn", "aria-expanded": cyclesOpen, "aria-controls": "cycles-panel", onClick: () => setCyclesOpen((open) => !open), children: cyclesOpen ? "Hide Cycles & Weeks" : "Edit Cycles & Weeks" }),
        cyclesOpen && /* @__PURE__ */ u("div", { id: "cycles-panel", class: "cycles-panel", children: /* @__PURE__ */ u(CyclesView, { projectId, state, onSaved: props.onCyclesSaved, embedded: true }) })
      ] })
    ] }),
    /* @__PURE__ */ u(Section, { id: "past", title: "Past", note: `Shipped and archived · ${pastTotal}`, children: [
      /* @__PURE__ */ u("div", { class: "cards", children: [
        past.length === 0 && /* @__PURE__ */ u("div", { class: "card empty", children: "Nothing shipped yet. Finished work lands here." }),
        (showAllPast ? past : past.slice(0, PAST_SHOWN)).map((item) => {
          var _a2;
          const runKey2 = dismissedItems.includes(item) ? (_a2 = item.run) == null ? void 0 : _a2.board.runKey : void 0;
          return /* @__PURE__ */ u(RunCard, { item, projectName: project.name, busy: busy !== null, onRestore: runKey2 ? () => restore(runKey2) : void 0 }, item.key);
        })
      ] }),
      past.length > PAST_SHOWN && /* @__PURE__ */ u("button", { type: "button", class: "btn quiet", "aria-expanded": showAllPast, onClick: () => setShowAllPast(!showAllPast), children: showAllPast ? "Show fewer" : `Show ${past.length - PAST_SHOWN} more` }),
      pastTotal > past.length && (showAllPast || past.length <= PAST_SHOWN) && /* @__PURE__ */ u("p", { class: "meta", children: [
        "Showing the newest ",
        past.length,
        " of ",
        pastTotal,
        "."
      ] }),
      dismissedItems.length > 0 && /* @__PURE__ */ u("p", { class: "meta", children: [
        "Dismissed cards: Keeps latest ",
        maxRetained,
        " entries per project (oldest roll off automatically)."
      ] }),
      actionError("past"),
      orphans.length > 0 && /* @__PURE__ */ u("details", { class: "orphan-drawer", children: [
        /* @__PURE__ */ u("summary", { children: [
          "Leftover dismissals (",
          orphans.length,
          ") · no longer active"
        ] }),
        /* @__PURE__ */ u("p", { class: "meta", children: [
          "These saved dismissals hide nothing right now. Keeps latest ",
          maxRetained,
          " entries per project."
        ] }),
        /* @__PURE__ */ u("ul", { class: "list", children: orphans.map((orphan) => /* @__PURE__ */ u("li", { class: "row", children: [
          /* @__PURE__ */ u("div", { class: "grow", children: [
            orphanDismissedLabel(orphan),
            /* @__PURE__ */ u("div", { class: "mono muted dev-only", children: orphan.key })
          ] }),
          /* @__PURE__ */ u("button", { type: "button", class: "btn quiet", disabled: busy !== null, onClick: () => restore(orphan.key), children: "Remove" })
        ] }, orphan.key)) })
      ] })
    ] }),
    mergeTarget && /* @__PURE__ */ u(MergeModal, { target: mergeTarget, onSettled: props.onRefresh, onClose: () => setMergeTarget(null) }, `${mergeTarget.projectId}#${mergeTarget.prNumber}`)
  ] });
}
const CARDS = [
  {
    id: "studio",
    icon: "board",
    title: "Mission Studio v3.0",
    points: [
      "Your cockpit for every Project 000 project on this computer. It runs locally and is not reachable from the internet.",
      "The Mission Board has three parts: Present is waiting on you, Future is planned, and Past is finished.",
      "Dismiss moves a card to Past, and Restore brings it back. Studio saves that choice on this computer. It never touches Git or GitHub."
    ]
  },
  {
    id: "spine",
    icon: "engine",
    title: "The 10-Node Spine",
    points: [
      "Every change passes the same ten stations, from the Architect’s first look to your merge decision and the lessons kept afterwards.",
      "Live Engine shows a run as it happens, or replays a finished one. Click a station to see what it does and what it does not do.",
      "Anything that was never recorded says “Not recorded”. Studio does not guess."
    ]
  },
  {
    id: "crew",
    icon: "shield",
    title: "Your 3-LLM Crew",
    points: [
      "The Architect plans, the Builder writes the code, and a Reviewer from a competing lab checks it.",
      "Each run gets at most two rounds by default. If the second does not pass, it stops and waits for you.",
      "You alone decide what merges."
    ]
  },
  {
    id: "wraps",
    icon: "wraps",
    title: "Wraps",
    points: [
      "“Since You Were Away” sums up every project since your last visit. “Last 24h” covers the past day.",
      "Mark as Seen starts a fresh wrap. It waits a minute after new activity, so nothing slips past you."
    ]
  },
  {
    id: "ghosts",
    icon: "ghost",
    title: "000 / GHOSTS",
    points: [
      "Ghosts are fixed bugs kept on file. Replaying one brings the bug back in a throwaway copy to see whether a test reacts.",
      "Replays run from the terminal, only when you ask. Studio lists the ghosts under Health."
    ]
  },
  {
    id: "views",
    icon: "eye",
    title: "Views and Keyboard",
    points: [
      "Founder View is plain English. Developer View adds branches, raw logs and the Control Room, the one place that runs commands: runs, plan checks, sync and updates.",
      "Tab moves between controls, and Enter or Space presses them.",
      "In the tour, the left and right arrows change steps and Escape closes it."
    ]
  },
  {
    id: "cycles",
    icon: "cycles",
    title: "Cycles and Health",
    points: [
      "Cycles & Weeks opens under Future on the Mission Board. A cycle is four weeks under one North Star, and nothing is stored until you press Save.",
      "If the same cycle was saved in another tab first, Studio keeps your edits and asks what to do.",
      "Health combines Weekly Kaizen, Upkeep, 000 / GHOSTS and Readiness: which model pairs have proven themselves, which mistakes keep coming back, and whether this computer is ready."
    ]
  }
];
function GuideView({ onStartTour }) {
  return /* @__PURE__ */ u(S, { children: [
    /* @__PURE__ */ u("div", { class: "phead", children: [
      /* @__PURE__ */ u("h2", { children: "Mission Studio Guide" }),
      /* @__PURE__ */ u("span", { class: "spacer" }),
      /* @__PURE__ */ u("button", { type: "button", id: "guide-tour", class: "btn primary", onClick: onStartTour, children: [
        /* @__PURE__ */ u(Icon, { name: "play", size: 16 }),
        "Take the tour"
      ] })
    ] }),
    /* @__PURE__ */ u("p", { class: "lede", children: "What each part of Studio is for, in a few minutes." }),
    /* @__PURE__ */ u("div", { class: "guide", children: CARDS.map(({ id, icon, title, points }) => /* @__PURE__ */ u("section", { class: "card guide-card", "aria-labelledby": `guide-${id}`, children: [
      /* @__PURE__ */ u("div", { class: "phead", children: [
        /* @__PURE__ */ u(Icon, { name: icon, tile: "info" }),
        /* @__PURE__ */ u("h3", { id: `guide-${id}`, class: "panel-title", children: title })
      ] }),
      /* @__PURE__ */ u("ul", { children: points.map((point) => /* @__PURE__ */ u("li", { children: point }, point)) })
    ] }, id)) })
  ] });
}
function GhostCard({ spec }) {
  const badge = ghostBadgeState(spec);
  return /* @__PURE__ */ u("li", { class: "ghost-card", children: [
    /* @__PURE__ */ u("div", { class: "controls", children: [
      /* @__PURE__ */ u("span", { class: `badge ${badge.tone}`, "data-verdict": badge.code, children: badge.label }),
      /* @__PURE__ */ u("span", { class: "mono muted dev-only", children: spec.id })
    ] }),
    /* @__PURE__ */ u("p", { class: "ghost-title", children: spec.title }),
    /* @__PURE__ */ u("dl", { class: "ghost-facts dev-only", children: [
      /* @__PURE__ */ u("dt", { children: "Protects" }),
      /* @__PURE__ */ u("dd", { class: "mono", children: [
        spec.file,
        spec.symbol ? ` · ${spec.symbol}` : ""
      ] }),
      /* @__PURE__ */ u("dt", { children: "Test" }),
      /* @__PURE__ */ u("dd", { class: "mono", children: spec.test_file ?? "No test file recorded" }),
      /* @__PURE__ */ u("dt", { children: "Selector" }),
      /* @__PURE__ */ u("dd", { class: "mono", children: spec.test_pattern ?? "No selector recorded" })
    ] }),
    /* @__PURE__ */ u("p", { class: "meta", children: [
      "Captured ",
      spec.captured_at ? fmtRelative(spec.captured_at, Date.now()) : "at an unrecorded time"
    ] })
  ] });
}
function GhostsPanel({ ghosts }) {
  const failed = (ghosts == null ? void 0 : ghosts.status) === "error";
  return /* @__PURE__ */ u("section", { class: "panel ghosts", "data-tour": "ghosts", "aria-labelledby": "ghosts-title", children: [
    /* @__PURE__ */ u("div", { class: "phead", children: [
      /* @__PURE__ */ u(Icon, { name: "ghost", tile: "muted" }),
      /* @__PURE__ */ u("h3", { id: "ghosts-title", class: "panel-title", children: "000 / GHOSTS" }),
      ghosts && !failed && /* @__PURE__ */ u("span", { class: "badge num", children: [
        ghosts.count,
        " captured"
      ] })
    ] }),
    /* @__PURE__ */ u("p", { class: "meta", children: [
      "Fixed bugs kept on file, so a replay can check that a test still reacts. A caught replay means only that “",
      GHOST_REPLAY_DISCLAIMER,
      "”."
    ] }),
    /* @__PURE__ */ u("p", { class: "meta plain-only", children: "Replays run on demand from the terminal, never automatically during normal builds." }),
    /* @__PURE__ */ u("p", { class: "meta dev-only", children: [
      "Run a replay when you want one: ",
      /* @__PURE__ */ u("code", { children: "project000 ghost haunt" })
    ] }),
    !ghosts && /* @__PURE__ */ u("p", { class: "muted", children: "Loading captured ghosts." }),
    failed && /* @__PURE__ */ u("div", { class: "note warn", role: "status", children: [
      "The captured ghosts could not all be read, so this list may be incomplete. Nothing was changed.",
      ghosts.error && /* @__PURE__ */ u("p", { class: "mono dev-only", children: ghosts.error })
    ] }),
    ghosts && !failed && ghosts.count === 0 && /* @__PURE__ */ u("div", { class: "empty", children: "No ghosts captured yet. After a bug is fixed, it can be captured here for later replays." }),
    ghosts && ghosts.specs.length > 0 && /* @__PURE__ */ u("ul", { class: "ghost-list", children: ghosts.specs.map((spec) => /* @__PURE__ */ u(GhostCard, { spec }, spec.id)) })
  ] });
}
const WINDOWS = [
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "all", label: "All time" }
];
const rec = (value) => value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
const list = (value) => Array.isArray(value) ? value : [];
const num = (value) => typeof value === "number" && Number.isFinite(value) ? value : null;
const str = (value) => typeof value === "string" ? value : "";
const count = (value) => String(num(value) ?? "—");
const pct = (value) => num(value) === null ? "not known" : `${num(value)}%`;
const pairName = (pair) => pair.split(" → ").map(formatKaizenModelName).join(" → ");
const PATTERN_TEXT = /* @__PURE__ */ new Map([
  ["builder_timeout", "The Builder ran out of time"],
  ["builder_error", "The Builder hit a tool problem"],
  ["reviewer_error", "The Reviewer could not finish"],
  ["reviewer_timeout", "The Reviewer ran out of time"],
  ["reviewer_tamper", "Files changed during a read-only review"],
  ["reviewer_policy_refusal", "The Reviewer declined to review"],
  ["secret_guard", "A safety guard blocked a protected file"],
  ["pr_error", "Opening the pull request failed after approval"],
  ["branch_integrity", "The branch changed underneath the run"],
  ["queue_brief_changed", "A queued brief changed after its check"],
  ["lock_tests_violation", "Locked tests or the branch were changed"],
  ["local_test_failure", "Tests failed before review"],
  ["local_check_failure", "Project checks failed before review"],
  ["local_timeout", "Local checks ran out of time"],
  ["local_cleanup_failed", "A local check could not be confirmed stopped"],
  ["watchdog_cleanup_failed", "A background process could not be confirmed stopped"],
  ["legacy_stop", "An early run stopped with no detail recorded"]
]);
const patternText = (key) => PATTERN_TEXT.get(key) ?? (key.startsWith("reviewer_fail:") ? "The Reviewer flagged the same kind of problem" : "The same stop reason came up again");
function Metric({ label, value, note }) {
  return /* @__PURE__ */ u("div", { class: "metric", children: [
    /* @__PURE__ */ u("div", { class: "k", children: label }),
    /* @__PURE__ */ u("div", { class: "v tabular-nums", children: value }),
    /* @__PURE__ */ u("p", { class: "meta", children: note })
  ] });
}
function ModelRow({ pairing }) {
  const model = str(pairing.model);
  const confidence = confidenceBadge(str(rec(pairing.confidence).tier), num(pairing.runs));
  return /* @__PURE__ */ u("div", { class: "row krow", "data-krow": "model", children: [
    /* @__PURE__ */ u("div", { class: "grow", children: [
      /* @__PURE__ */ u("strong", { children: pairName(model) }),
      /* @__PURE__ */ u("p", { class: "meta num", children: [
        count(pairing.pass),
        " of ",
        count(pairing.runs),
        " approved, ",
        count(pairing.round1_pass),
        " on the first try · typical run ",
        fmtDuration(num(pairing.median_duration_ms))
      ] }),
      /* @__PURE__ */ u("p", { class: "mono muted dev-only", children: model })
    ] }),
    /* @__PURE__ */ u("div", { class: "kstats", children: [
      /* @__PURE__ */ u("span", { class: "badge dev-only", title: "Wilson 95% lower bound of the approval rate", children: [
        "Approved ≥ ",
        pct(pairing.pass_lb_pct)
      ] }),
      /* @__PURE__ */ u("span", { class: "badge dev-only", title: "Wilson 95% lower bound of the first-try rate", children: [
        "First try ≥ ",
        pct(pairing.round1_lb_pct)
      ] }),
      /* @__PURE__ */ u("span", { class: `badge ${confidence.tone}`, children: confidence.label })
    ] })
  ] });
}
function PlanRow({ planner }) {
  const total = num(planner.total_reviews) ?? 0;
  const errors = num(planner.errors) ?? 0;
  return /* @__PURE__ */ u("div", { class: "row krow", "data-krow": "plan", children: [
    /* @__PURE__ */ u("div", { class: "grow", children: total > 0 ? `${total} plan${total === 1 ? "" : "s"} checked before any code was written` : "No plan reviews in this period." }),
    total > 0 && /* @__PURE__ */ u("div", { class: "kstats", children: [
      /* @__PURE__ */ u("span", { class: "badge ok", children: [
        count(planner.approved),
        " approved"
      ] }),
      /* @__PURE__ */ u("span", { class: "badge", children: [
        count(planner.revised),
        " sent back"
      ] }),
      /* @__PURE__ */ u("span", { class: "badge", children: [
        count(planner.traps_caught),
        " blockers found"
      ] }),
      errors > 0 && /* @__PURE__ */ u("span", { class: "badge warn", children: [
        errors,
        " unfinished"
      ] })
    ] })
  ] });
}
function PatternRow({ pattern }) {
  const newest = rec(list(pattern.runs)[0]);
  return /* @__PURE__ */ u("div", { class: "row krow", "data-krow": "pattern", children: [
    /* @__PURE__ */ u("div", { class: "grow", children: [
      /* @__PURE__ */ u("strong", { children: patternText(str(pattern.key)) }),
      /* @__PURE__ */ u("p", { class: "meta", children: [
        "Last seen ",
        fmtRelative(str(newest.timestamp), Date.now()),
        str(newest.branch) ? ` on ${str(newest.branch)}` : ""
      ] }),
      /* @__PURE__ */ u("p", { class: "mono muted dev-only", children: str(pattern.label) })
    ] }),
    /* @__PURE__ */ u("div", { class: "kstats", children: /* @__PURE__ */ u("span", { class: "badge warn", children: [
      count(pattern.count),
      " times"
    ] }) })
  ] });
}
function DriftList({ report, advisory }) {
  const label = advisory.cusumAdvisory ? "Advisory" : "Alert";
  return /* @__PURE__ */ u("div", { class: "list block", children: [
    report.cusum_alerts.map(rec).map((alert) => /* @__PURE__ */ u("div", { class: "row krow", children: [
      /* @__PURE__ */ u("div", { class: "grow", children: [
        /* @__PURE__ */ u("strong", { children: [
          str(alert.seat) === "reviewer" ? "Reviewer" : "Builder",
          " · ",
          formatKaizenModelName(str(alert.model))
        ] }),
        /* @__PURE__ */ u("p", { class: "meta num", children: plainCusumSummary(alert) }),
        /* @__PURE__ */ u("p", { class: "mono muted dev-only", children: str(alert.message) })
      ] }),
      /* @__PURE__ */ u("div", { class: "kstats", children: [
        /* @__PURE__ */ u("span", { class: "badge dev-only", children: "CUSUM" }),
        /* @__PURE__ */ u("span", { class: "badge warn", children: label })
      ] })
    ] }, str(alert.message))),
    report.drift_alerts.map(str).map((alert) => {
      const { heading, body } = plainDriftAlert(alert);
      return /* @__PURE__ */ u("div", { class: "row krow", children: [
        /* @__PURE__ */ u("div", { class: "grow", children: [
          /* @__PURE__ */ u("strong", { children: heading }),
          /* @__PURE__ */ u("p", { class: "meta plain-only", children: body }),
          /* @__PURE__ */ u("p", { class: "meta dev-only", children: alert })
        ] }),
        /* @__PURE__ */ u("div", { class: "kstats", children: /* @__PURE__ */ u("span", { class: "badge warn", children: label }) })
      ] }, alert);
    }),
    report.cusum_alerts.length + report.drift_alerts.length === 0 && /* @__PURE__ */ u("div", { class: "row krow", children: [
      /* @__PURE__ */ u("div", { class: "grow muted", children: "No drift alerts in this period." }),
      /* @__PURE__ */ u("div", { class: "kstats", children: [
        /* @__PURE__ */ u("span", { class: "badge plain-only", children: "No alerts" }),
        /* @__PURE__ */ u("span", { class: "badge dev-only", children: [
          "CUSUM · ",
          label
        ] })
      ] })
    ] })
  ] });
}
function Upkeep({ report }) {
  const { rules, audit } = plainUpkeepSummary(rec(report.prune_check), rec(report.milestone_audit));
  return /* @__PURE__ */ u("div", { class: "list block", "data-health-section": "upkeep", children: [rules, audit].map((line, i) => /* @__PURE__ */ u("div", { class: "row krow", children: [
    /* @__PURE__ */ u("div", { class: "grow num", children: [
      /* @__PURE__ */ u("span", { class: "plain-only", children: line.plain }),
      /* @__PURE__ */ u("span", { class: "dev-only", children: line.dev })
    ] }),
    /* @__PURE__ */ u("div", { class: "kstats", children: /* @__PURE__ */ u("span", { class: `badge ${line.tone}`, children: line.badge }) })
  ] }, i)) });
}
function Report({ report, advisory }) {
  const { funnel } = report;
  return /* @__PURE__ */ u(S, { children: [
    /* @__PURE__ */ u("div", { class: "metrics", "data-kaizen-window": report.window, children: [
      /* @__PURE__ */ u(Metric, { label: "Runs recorded", value: report.window_runs, note: `${funnel.stopped_before_review} stopped before review` }),
      /* @__PURE__ */ u(Metric, { label: "Approved", value: funnel.approved, note: `${funnel.approved_try1} on the first try` }),
      /* @__PURE__ */ u(Metric, { label: "Caught by the Reviewer", value: funnel.caught_by_reviewer, note: `of ${funnel.reached_reviewer} reviewed` })
    ] }),
    report.malformed_lines > 0 && /* @__PURE__ */ u("p", { class: "note warn block", children: [
      report.malformed_lines,
      " logbook line",
      report.malformed_lines === 1 ? "" : "s",
      " could not be read, so these numbers may be low."
    ] }),
    /* @__PURE__ */ u("h3", { class: "sect", children: "Model Track Record" }),
    /* @__PURE__ */ u("p", { class: "meta sect-note plain-only", children: [
      "Model pairs are ordered cautiously so small samples are discounted rather than taken at face value. Under ",
      advisory.minSupportedRuns,
      " runs is an early sample."
    ] }),
    /* @__PURE__ */ u("p", { class: "meta sect-note dev-only", children: [
      "The ≥ figures are Wilson 95% lower bounds: the rate each pair has proven so far, held down when there are few runs. Under ",
      advisory.minSupportedRuns,
      " runs is an early sample."
    ] }),
    /* @__PURE__ */ u("div", { class: "list block", children: [
      report.pairings.map((pairing) => /* @__PURE__ */ u(ModelRow, { pairing }, str(pairing.model))),
      report.pairings.length === 0 && /* @__PURE__ */ u("div", { class: "row muted", children: "No reviewed runs in this period." })
    ] }),
    /* @__PURE__ */ u("h3", { class: "sect", children: "Plan Reviews" }),
    /* @__PURE__ */ u("div", { class: "list block", children: /* @__PURE__ */ u(PlanRow, { planner: report.planner }) }),
    /* @__PURE__ */ u("h3", { class: "sect", children: "Drift" }),
    /* @__PURE__ */ u("p", { class: "meta sect-note plain-only", children: "Watches for a steady slide in first-try approvals or a sudden slowdown. It is advice only and never blocks a run." }),
    /* @__PURE__ */ u("p", { class: "meta sect-note dev-only", children: "CUSUM watches for a slow slide in first-try passes. It is advice and never blocks a run." }),
    /* @__PURE__ */ u(DriftList, { report, advisory }),
    /* @__PURE__ */ u("h3", { class: "sect", children: "Repeated Mistakes" }),
    /* @__PURE__ */ u("div", { class: "list block", children: [
      report.repeated_patterns.map(rec).map((pattern) => /* @__PURE__ */ u(PatternRow, { pattern }, str(pattern.key))),
      report.repeated_patterns.length === 0 && /* @__PURE__ */ u("div", { class: "row muted", children: "Nothing went wrong the same way twice in this period." })
    ] }),
    /* @__PURE__ */ u("h3", { class: "sect", children: "Upkeep" }),
    /* @__PURE__ */ u(Upkeep, { report })
  ] });
}
function KaizenView({ window: window2, onWindow, report, failed, onRetry, advisory, embedded = false }) {
  return /* @__PURE__ */ u(S, { children: [
    /* @__PURE__ */ u("div", { class: "phead", children: [
      embedded ? /* @__PURE__ */ u("h3", { class: "sect", children: "Weekly Kaizen" }) : /* @__PURE__ */ u("h2", { children: "Weekly Kaizen" }),
      /* @__PURE__ */ u("span", { class: "spacer" }),
      /* @__PURE__ */ u("div", { class: "controls", role: "group", "aria-label": "Period", children: WINDOWS.map(({ id, label }) => /* @__PURE__ */ u("button", { type: "button", class: "pill", "aria-pressed": id === window2, onClick: () => onWindow(id), children: label }, id)) })
    ] }),
    /* @__PURE__ */ u("p", { class: "lede", children: "Small improvements from your real run history: what passed, what got caught, and what keeps repeating." }),
    failed && /* @__PURE__ */ u("div", { class: "note warn block", role: "alert", children: /* @__PURE__ */ u("div", { class: "controls", children: [
      /* @__PURE__ */ u("span", { class: "grow", children: report ? "The newest numbers could not be loaded. These are the last ones that did." : "This report could not be loaded, so no numbers are shown." }),
      /* @__PURE__ */ u("button", { type: "button", class: "btn", onClick: onRetry, children: "Try again" })
    ] }) }),
    report ? /* @__PURE__ */ u(Report, { report, advisory }) : !failed && /* @__PURE__ */ u("div", { class: "empty", role: "status", children: "Loading this period." })
  ] });
}
const CHECK_NAMES = /* @__PURE__ */ new Map([
  ["node", "Node.js"],
  ["git", "Git"],
  ["gh", "GitHub"],
  ["claude", "Claude Code"],
  ["claude_auth", "Claude login"],
  ["codex", "Codex"],
  ["srt", "Sandbox"],
  ["project", "Project hygiene"]
]);
function checkFace(check) {
  if (check.pending) return { label: "Checking", tone: "info" };
  if (check.status === "PASS") return { label: "Ready", tone: "ok" };
  return check.required && check.status === "FAIL" ? { label: "Needs fixing", tone: "err" } : { label: "Optional", tone: "warn" };
}
function DoctorRow({ check }) {
  const { label, tone } = checkFace(check);
  return /* @__PURE__ */ u("div", { class: "row krow", children: /* @__PURE__ */ u("div", { class: "grow", children: [
    /* @__PURE__ */ u("strong", { children: CHECK_NAMES.get(check.id) ?? "System check" }),
    " ",
    /* @__PURE__ */ u("span", { class: `badge ${tone}`, children: label }),
    /* @__PURE__ */ u("p", { class: "mono muted dev-only", children: [
      check.id,
      ": ",
      check.detail
    ] }),
    check.fix && check.status !== "PASS" && /* @__PURE__ */ u(S, { children: [
      /* @__PURE__ */ u("p", { class: "meta dev-only", children: [
        "Fix: ",
        check.fix
      ] }),
      /* @__PURE__ */ u("p", { class: "meta plain-only", children: "Turn on Developer View for the exact fix." })
    ] })
  ] }) });
}
function HealthView({ window: window2, onWindow, report, failed, onRetry, advisory, ghosts, doctor }) {
  return /* @__PURE__ */ u(S, { children: [
    /* @__PURE__ */ u("div", { class: "phead", children: /* @__PURE__ */ u("h2", { children: "Health" }) }),
    /* @__PURE__ */ u("p", { class: "lede", children: "Model track record, upkeep, captured bug replays, and machine readiness in one place." }),
    /* @__PURE__ */ u(KaizenView, { window: window2, onWindow, report, failed, onRetry, advisory, embedded: true }),
    /* @__PURE__ */ u(GhostsPanel, { ghosts }),
    /* @__PURE__ */ u("section", { class: "panel", "data-health-section": "doctor", "aria-labelledby": "health-doctor-title", children: [
      /* @__PURE__ */ u("div", { class: "phead", children: [
        /* @__PURE__ */ u("h3", { id: "health-doctor-title", class: "panel-title", children: "Readiness" }),
        /* @__PURE__ */ u("span", { class: `badge ${doctor.ok ? "ok" : "err"}`, children: doctor.ok ? "Ready to run" : "Needs attention" })
      ] }),
      /* @__PURE__ */ u("div", { class: "list", children: doctor.checks.map((check) => /* @__PURE__ */ u(DoctorRow, { check }, check.id)) })
    ] })
  ] });
}
function wrapAck(wraps, now) {
  if (wraps.settingsStatus === "error") {
    return { canAck: false, reason: "Studio settings could not be read, so your last visit is unknown and nothing can be saved.", timestamp: null };
  }
  const ack = evaluateWrapAck(wraps, now);
  if (!ack.canAck) return ack;
  const latest = Date.parse(wraps.latest_observed_at ?? "");
  if (latest <= Date.parse(wraps.watermark.lastSeenAt ?? "")) {
    return { canAck: false, reason: "You are all caught up. There is nothing new to mark as seen.", timestamp: null };
  }
  if (Date.parse(ack.timestamp ?? "") !== latest) {
    return { canAck: false, reason: "This wrap was taken while activity was still settling. Refresh it, then mark it as seen.", timestamp: null };
  }
  return { canAck: true, reason: null, timestamp: wraps.latest_observed_at };
}
function ackProblem(err) {
  if (!(err instanceof ApiError)) return "Studio could not be reached, so nothing was marked as seen. Please try again.";
  if (err.status !== 409) return "This wrap could not be marked as seen. Please try again.";
  return err.body.incomplete === true ? "Some project history could not be read, so this wrap was not marked as seen." : "Activity changed or is still settling, so this wrap was not marked as seen. Refresh it and try again in a minute.";
}
function Chips({ wrap }) {
  const chips = [
    ["Merged pull requests", wrap.merged_prs],
    ["Passing runs", wrap.passed],
    ["Fixed on Round 2", wrap.round2_healed],
    ["Needs a human", wrap.needs_human],
    ["Projects covered", wrap.projects.length]
  ];
  return /* @__PURE__ */ u("dl", { class: "wrap-chips", children: chips.map(([label, value]) => /* @__PURE__ */ u("div", { class: "wrap-chip", children: [
    /* @__PURE__ */ u("dt", { children: label }),
    /* @__PURE__ */ u("dd", { class: "tabular-nums", children: value })
  ] }, label)) });
}
function WrapsPanel({ wraps, loadError = null, onRefresh }) {
  const [view, setView] = d("delta");
  const [busy, setBusy] = d(false);
  const [message, setMessage] = d(null);
  const [now, setNow] = d(Date.now);
  h(() => {
    if (wraps !== null) setMessage((prev) => (prev == null ? void 0 : prev.tone) === "warn" ? null : prev);
  }, [wraps]);
  h(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 5e3);
    return () => clearInterval(timer);
  }, [wraps]);
  const run = async (work) => {
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };
  const refresh = () => run(async () => {
    try {
      await onRefresh();
    } catch {
      setMessage({ text: "The wrap could not be refreshed. Please try again.", tone: "warn" });
    }
  });
  const markSeen = (timestamp) => run(async () => {
    try {
      await api.ackWraps(timestamp);
    } catch (err) {
      setMessage({ text: ackProblem(err), tone: "warn" });
      return;
    }
    try {
      await onRefresh();
      setMessage({ text: "Marked as seen.", tone: "ok" });
    } catch {
      setMessage({ text: "Marked as seen, but the wrap could not be refreshed.", tone: "warn" });
    }
  });
  const ack = wrapAckForView(view, wraps && wrapAck(wraps, now));
  const wrap = wraps == null ? void 0 : wraps[view];
  const unreadable = wraps !== null && (wraps.incomplete || wraps.read_errors_count > 0);
  return /* @__PURE__ */ u("section", { class: "panel wraps", "data-tour": "wraps", "aria-labelledby": "wraps-title", "aria-busy": busy, children: [
    /* @__PURE__ */ u("div", { class: "phead", children: [
      /* @__PURE__ */ u(Icon, { name: "wraps", tile: "info" }),
      /* @__PURE__ */ u("h3", { id: "wraps-title", class: "panel-title", children: view === "delta" ? "Since You Were Away" : "Last 24h" }),
      /* @__PURE__ */ u("span", { class: "spacer" }),
      /* @__PURE__ */ u("div", { class: "controls", role: "group", "aria-label": "Wrap period", children: [
        /* @__PURE__ */ u("button", { type: "button", class: "pill", "aria-pressed": view === "delta", onClick: () => setView("delta"), children: "Since You Were Away" }),
        /* @__PURE__ */ u("button", { type: "button", class: "pill", "aria-pressed": view === "fullDay", onClick: () => setView("fullDay"), children: "Last 24h" })
      ] })
    ] }),
    loadError && /* @__PURE__ */ u("p", { class: "note warn", role: "status", children: [
      "The latest wrap could not be loaded. ",
      wraps ? "This is the last one that did." : "Please try again."
    ] }),
    !wraps && !loadError && /* @__PURE__ */ u("p", { class: "muted", children: "Gathering your wrap." }),
    wraps && wrap && /* @__PURE__ */ u(S, { children: [
      /* @__PURE__ */ u("div", { class: "wrap-summary", children: wrap.plain_english_summary.map((line, i) => /* @__PURE__ */ u("p", { children: line }, i)) }),
      view === "delta" && /* @__PURE__ */ u("p", { class: "meta", children: wraps.watermark.initialized ? `Covers everything since ${fmtRelative(wraps.watermark.lastSeenAt, now)}.` : "No last visit is saved yet, so this covers the last 24 hours." }),
      unreadable && /* @__PURE__ */ u("p", { class: "note warn", children: [
        "Some project history could not be read (",
        wraps.read_errors_count,
        " record",
        wraps.read_errors_count === 1 ? "" : "s",
        "). The numbers below may be missing something, so this wrap cannot be marked as seen yet."
      ] }),
      /* @__PURE__ */ u(Chips, { wrap }),
      /* @__PURE__ */ u("details", { class: "dev-only wrap-projects", children: [
        /* @__PURE__ */ u("summary", { children: "Per-project receipts" }),
        /* @__PURE__ */ u("ul", { children: wrap.projects.map((project) => /* @__PURE__ */ u("li", { children: [
          /* @__PURE__ */ u("strong", { children: project.name }),
          /* @__PURE__ */ u("span", { class: "meta num", children: [
            " ",
            project.runs,
            " runs · ",
            project.passed,
            " passed · ",
            fmtDuration(project.total_duration_ms)
          ] }),
          project.technical_receipts.branches.length > 0 && /* @__PURE__ */ u("p", { class: "mono muted", children: project.technical_receipts.branches.join(", ") }),
          project.read_errors.map((e, i) => /* @__PURE__ */ u("p", { class: "mono muted", children: [
            e.source ?? "unknown source",
            ": ",
            e.error ?? "could not be read"
          ] }, i))
        ] }, project.id ?? project.name)) }),
        wraps.registryErrors.map((e, i) => /* @__PURE__ */ u("p", { class: "mono muted", children: [
          e.source ?? "unknown source",
          ": ",
          e.error ?? "could not be read"
        ] }, i))
      ] })
    ] }),
    /* @__PURE__ */ u("div", { class: "controls wrap-actions", children: [
      /* @__PURE__ */ u(
        "button",
        {
          type: "button",
          id: "wrap-ack",
          class: "btn primary",
          disabled: busy || !(ack == null ? void 0 : ack.canAck),
          "aria-describedby": "wrap-ack-reason",
          onClick: () => {
            if (view === "delta" && (ack == null ? void 0 : ack.canAck) && ack.timestamp !== null) void markSeen(ack.timestamp);
          },
          children: "Mark as Seen"
        }
      ),
      /* @__PURE__ */ u("button", { type: "button", class: "btn", disabled: busy, onClick: () => void refresh(), children: "Refresh" }),
      /* @__PURE__ */ u("span", { id: "wrap-ack-reason", class: "meta grow", children: ack ? ack.reason ?? 'Starts a fresh "Since You Were Away" from the newest activity in this wrap.' : "" })
    ] }),
    /* @__PURE__ */ u("div", { role: "status", children: message && /* @__PURE__ */ u("p", { class: `note ${message.tone}`, children: message.text }) })
  ] });
}
function HubCard({ project, onOpen, onRemove }) {
  var _a;
  const { busy, message, run } = useAction();
  const [asking, setAsking] = d(false);
  const status = hubProjectStatus(project);
  const logoId = project.hasLogo ? project.id : null;
  const locked = busy !== null || project.runningJobId !== null;
  const stale = project.staleNeedsEyeCount ?? 0;
  const counts = [
    ["ready for decision", project.readyCount],
    ["needing your eye", project.needsEyeCount],
    ["queued next", project.queuedCount]
  ];
  if (stale > 0) counts.splice(2, 0, [stale === 1 ? "older failure" : "older failures", stale]);
  const remove = () => run("remove", async () => {
    setAsking(false);
    await onRemove();
    return null;
  });
  return /* @__PURE__ */ u("article", { class: "card hub-card", "data-hub-project": project.id, children: [
    /* @__PURE__ */ u("div", { class: "hub-card-head", children: [
      /* @__PURE__ */ u(RepoMark, { name: project.name, logoId }, String(logoId)),
      /* @__PURE__ */ u("h4", { children: project.name }),
      /* @__PURE__ */ u("span", { class: `badge ${status.tone}`, children: status.label }),
      ((_a = project.osUpdate) == null ? void 0 : _a.updateAvailable) && /* @__PURE__ */ u("span", { class: "badge info", children: [
        "v",
        project.osUpdate.cliVersion,
        " ready"
      ] })
    ] }),
    /* @__PURE__ */ u("ul", { class: "hub-counts num", children: counts.map(([label, n]) => /* @__PURE__ */ u("li", { children: [
      /* @__PURE__ */ u("strong", { children: Number.isFinite(n) ? n : "—" }),
      " ",
      label
    ] }, label)) }),
    /* @__PURE__ */ u("p", { class: "meta", children: "Removing unregisters this project from Mission Studio and project000 upgrade --all. No files on disk are deleted." }),
    /* @__PURE__ */ u("p", { class: "mono meta dev-only", children: project.path }),
    /* @__PURE__ */ u("div", { class: "foot", children: [
      /* @__PURE__ */ u("button", { type: "button", class: "btn primary", "aria-label": `Open ${project.name}`, onClick: onOpen, children: "Open" }),
      asking ? /* @__PURE__ */ u(S, { children: [
        /* @__PURE__ */ u("button", { type: "button", class: "btn", "aria-label": `Keep ${project.name}`, onClick: () => setAsking(false), children: "Keep" }),
        /* @__PURE__ */ u("button", { type: "button", class: "btn", "aria-label": `Yes, remove ${project.name}`, disabled: locked, onClick: () => void remove(), children: "Yes, remove" })
      ] }) : /* @__PURE__ */ u("button", { type: "button", class: "btn", "aria-label": `Remove ${project.name}`, disabled: locked, onClick: () => setAsking(true), children: busy ? "Removing" : "Remove" })
    ] }),
    /* @__PURE__ */ u(ActionNote, { message })
  ] });
}
function AddProject({ startOpen, onAdd, onBrowse }) {
  const { busy, message, run } = useAction();
  const [chosenOpen, setChosenOpen] = d(null);
  const [path, setPath] = d("");
  const open = chosenOpen ?? startOpen;
  const add = (e) => {
    e.preventDefault();
    if (!path.trim() || busy) return;
    void run("add", async () => {
      await onAdd(path.trim());
      setPath("");
      return { text: "Project added.", tone: "ok" };
    });
  };
  const browse = () => run("browse", async () => {
    const chosen = await (onBrowse == null ? void 0 : onBrowse());
    if (chosen) setPath(chosen);
    return null;
  });
  return /* @__PURE__ */ u("div", { class: "card hub-add", children: [
    /* @__PURE__ */ u("button", { type: "button", id: "addbtn", class: "btn", "aria-expanded": open, onClick: () => setChosenOpen(!open), children: "+ Add Project" }),
    open && /* @__PURE__ */ u("form", { id: "addform", class: "additem", autocomplete: "off", onSubmit: add, children: [
      /* @__PURE__ */ u(
        "input",
        {
          id: "addpath",
          class: "mono",
          type: "text",
          value: path,
          placeholder: "/path/to/project",
          "aria-label": "Project folder path",
          onInput: (e) => setPath(e.currentTarget.value)
        }
      ),
      onBrowse && /* @__PURE__ */ u("button", { type: "button", id: "browsebtn", class: "btn", disabled: busy !== null, onClick: () => void browse(), children: "Browse…" }),
      /* @__PURE__ */ u("button", { type: "submit", class: "btn primary", disabled: busy !== null || !path.trim(), children: "Add" })
    ] }),
    /* @__PURE__ */ u(ActionNote, { message })
  ] });
}
function HubView({ projects, wraps, wrapsError, onRefreshWraps, onOpenProject, onAddProject, onRemoveProject, onBrowseFolder }) {
  return /* @__PURE__ */ u(S, { children: [
    /* @__PURE__ */ u("div", { class: "phead", children: /* @__PURE__ */ u("h2", { children: "Mission Hub" }) }),
    /* @__PURE__ */ u("p", { class: "lede", children: "Every project in your Studio list at a glance, plus what happened while you were away." }),
    /* @__PURE__ */ u(WrapsPanel, { wraps, loadError: wrapsError, onRefresh: onRefreshWraps }),
    /* @__PURE__ */ u("section", { class: "bsect", "data-hub-section": "projects", "aria-labelledby": "hub-projects", children: [
      /* @__PURE__ */ u("div", { class: "bhead", children: [
        /* @__PURE__ */ u("h3", { id: "hub-projects", children: "Projects" }),
        /* @__PURE__ */ u("span", { class: "badge", children: [
          projects.length,
          " listed"
        ] })
      ] }),
      projects.length === 0 ? /* @__PURE__ */ u("div", { class: "card empty", children: "No projects listed yet. Add a folder below to register it in Mission Studio." }) : /* @__PURE__ */ u("div", { class: "hub-grid", children: projects.map((project) => /* @__PURE__ */ u(HubCard, { project, onOpen: () => onOpenProject(project.id), onRemove: () => onRemoveProject(project.id) }, project.id)) })
    ] }),
    /* @__PURE__ */ u("section", { class: "bsect", "data-hub-section": "add", "aria-label": "Add a project", children: /* @__PURE__ */ u(AddProject, { startOpen: projects.length === 0, onAdd: onAddProject, onBrowse: onBrowseFolder }) })
  ] });
}
const NODE_FACE = {
  idle: { label: "Idle", tone: "muted" },
  active: { label: "Active", tone: "info" },
  passed: { label: "Passed", tone: "ok" },
  blocked: { label: "Blocked", tone: "err" },
  waiting: { label: "Waiting", tone: "info" },
  skipped: { label: "Skipped", tone: "muted" },
  unrecorded: { label: "Not recorded", tone: "muted" }
};
const STATION_SEAT = /* @__PURE__ */ new Map([
  ["architect_context", { lab: "gemini", label: "Gemini" }],
  ["plan_audit", { lab: "codex", label: "Codex" }],
  ["builder", { lab: "claude", label: "Claude" }],
  ["diff_audit", { lab: "codex", label: "Codex" }]
]);
const STATION_ROLE = /* @__PURE__ */ new Map([
  ["architect_context", "architect"],
  ["plan_audit", "audit"],
  ["builder", "builder"],
  ["local_fence", "fence"],
  ["diff_audit", "audit"],
  ["boss_merge", "owner"]
]);
const isQueueSummaryPulse = (live) => !live.active && live.queue !== null;
function stationSubtitle(key, live) {
  const usable = live && !live.stale && live.phase !== "idle" && !isQueueSummaryPulse(live) ? live : null;
  const isPlanAudit = (usable == null ? void 0 : usable.phase) === "plan_audit" || (usable == null ? void 0 : usable.phase) === "needs_human" && usable.stage === "plan_audit";
  const plan = isPlanAudit ? usable : null;
  const run = isPlanAudit ? null : usable;
  switch (key) {
    case "architect_context":
      return "Architect · Antigravity";
    case "plan_audit":
      return (plan == null ? void 0 : plan.model_review) || "Plan Gate · Read-Only";
    case "builder":
      return (run == null ? void 0 : run.model_build) || "Builder Seat";
    case "local_fence":
      return (run == null ? void 0 : run.sandbox) === "srt" ? "SawStop (srt) · Gates" : "Local Fence · Checks & Gates";
    case "diff_audit":
      return (run == null ? void 0 : run.model_review) || "Diff Gate · Read-Only";
    case "boss_merge":
      return "Human Owner · Final GO";
    default:
      return null;
  }
}
const PHASE_LABEL = /* @__PURE__ */ new Map([
  ["architect_handoff", "Brief handed over"],
  ["plan_audit", "Plan audit running"],
  ["build", "Builder writing code"],
  ["sandbox_verify", "Local checks running"],
  ["diff_audit", "Reviewer reading the change"],
  ["retry_loop", "Going back to the Builder"]
]);
const PHASE_NODE = /* @__PURE__ */ new Map([
  ["architect_handoff", "03"],
  ["plan_audit", "02"],
  ["build", "04"],
  ["retry_loop", "04"],
  ["sandbox_verify", "05"],
  ["diff_audit", "06"]
]);
const VERDICT_NODE = /* @__PURE__ */ new Map([
  ["BUILDER_ERROR", "04"],
  ["REVIEWER_ERROR", "06"],
  ["REVIEWER_TAMPER", "06"],
  ["PR_ERROR", "08"],
  ["APPROVED_STATE_CHANGED", "08"],
  ["SECRET_GUARD_BLOCKED", "08"]
]);
const JOURNAL_STAGES = /* @__PURE__ */ new Set(["build", "retry_loop", "sandbox_verify", "diff_audit"]);
const ORDERED = ["03", "04", "05", "06"];
const POST_BUILD_GUARDS = /* @__PURE__ */ new Set(["HIDDEN_FILE_GUARD", "LOCK_TESTS_ERROR", "LOCKED_TESTS_MODIFIED"]);
const isPostBuildGuard = (attempt) => attempt.stage === "builder" && POST_BUILD_GUARDS.has(attempt.reason_code);
const DONE_LINE = /^DONE\s+(\S+) after \d+\/\d+ round\(s\)(?: · (.*))?$/;
const GUARD_ISSUE = /^(?:hidden tracked-file guard|locked test file|lock_tests)/i;
const GUARD_CODE = /\b(?:HIDDEN_FILE_GUARD|LOCK_TESTS_ERROR|LOCKED_TESTS_MODIFIED)\b/;
function stoppedByPostBuildGuard(live, items) {
  const done = live.stream.map((line) => DONE_LINE.exec(line)).filter((match) => match !== null).at(-1);
  const issue = (done == null ? void 0 : done[2]) ?? "";
  if (live.verdict === "NEEDS_HUMAN" && (done == null ? void 0 : done[1]) === live.verdict && (GUARD_ISSUE.test(issue) || GUARD_CODE.test(issue))) return true;
  const from = Date.parse(live.started_at ?? "");
  const to = Date.parse(live.updated_at ?? "");
  const recorded = items.find((item) => {
    const at = Date.parse(item.timestamp ?? "");
    return item.branch === live.branch && item.verdict === live.verdict && item.rounds === live.round && at >= from && at <= to;
  });
  const last = recorded == null ? void 0 : recorded.attempts.at(-1);
  return last !== void 0 && last.attempt === (recorded == null ? void 0 : recorded.rounds) && isPostBuildGuard(last);
}
function liveFaces(live, items) {
  const faces = new Map(BLUEPRINT_SPINE_ANATOMY.map(({ id }) => [id, { state: "idle", detail: "The live pulse does not report on this station." }]));
  if (!live || live.stale || live.phase === "idle") return faces;
  const passBefore = (id) => {
    for (const earlier of ORDERED) if (earlier < id) faces.set(earlier, { state: "passed", detail: "Finished earlier in this run." });
  };
  if (live.active) {
    const at = PHASE_NODE.get(live.phase);
    if (!at) return faces;
    if (at !== "02") passBefore(at);
    faces.set(at, { state: "active", detail: PHASE_LABEL.get(live.phase) ?? "Working now." });
  } else if (live.phase === "plan_audit") {
    faces.set("02", live.verdict === "APPROVE" ? { state: "passed", detail: "The plan was approved." } : { state: "blocked", detail: "The plan was not approved." });
  } else if (live.phase === "passed") {
    passBefore("07");
    if (githubPrUrl(live.pr_url)) {
      faces.set("08", { state: "passed", detail: "The pull request is open." });
      faces.set("09", { state: "waiting", detail: "The merge decision is yours." });
    }
  } else if (live.phase === "needs_human" && live.verdict === "PASS") {
    passBefore("07");
    faces.set("07", { state: "blocked", detail: "The Reviewer passed this change, but the run log could not be written." });
    if (githubPrUrl(live.pr_url)) {
      faces.set("08", { state: "passed", detail: "The pull request is open." });
      faces.set("09", { state: "waiting", detail: "The merge decision is yours." });
    }
  } else if (live.phase === "needs_human" && live.verdict === "ERROR" && JOURNAL_STAGES.has(live.stage ?? "")) {
    const reached = PHASE_NODE.get(live.stage ?? "") ?? "04";
    passBefore(reached);
    faces.set(reached, { state: "unrecorded", detail: "The result of this station could not be saved." });
    faces.set("07", { state: "blocked", detail: "The attempt journal could not be written." });
  } else if (live.phase === "needs_human") {
    let at = live.stage === "plan_audit" ? "02" : VERDICT_NODE.get(live.verdict ?? "");
    if (!at) {
      const building = live.stage === "build" || live.stage === "retry_loop";
      at = building && stoppedByPostBuildGuard(live, items) ? "05" : PHASE_NODE.get(live.stage ?? "");
    }
    if (!at) return faces;
    if (at !== "02") passBefore(at);
    faces.set(at, { state: "blocked", detail: "The last run stopped here." });
  }
  return faces;
}
function liveHeadline(live) {
  if (live == null ? void 0 : live.stale) return { label: "Idle · last pulse went quiet", tone: "warn" };
  if (live == null ? void 0 : live.active) return { label: `Live · ${PHASE_LABEL.get(live.phase) ?? "Working"}`, tone: "info" };
  if ((live == null ? void 0 : live.phase) === "passed") return { label: "Idle · last run passed", tone: "ok" };
  if ((live == null ? void 0 : live.phase) === "needs_human") return { label: "Idle · last run needs your eye", tone: "warn" };
  if ((live == null ? void 0 : live.phase) === "plan_audit") return live.verdict === "APPROVE" ? { label: "Idle · plan approved", tone: "ok" } : { label: "Idle · plan needs changes", tone: "warn" };
  return { label: "Idle", tone: "muted" };
}
const MAX_FLASH_PROJECTS = 50;
const LIVE_FLASH_MEMORY = /* @__PURE__ */ new Map();
function muteObserved(projectId) {
  const entry = LIVE_FLASH_MEMORY.get(projectId);
  if (entry) for (const id of entry.observed) entry.muted.add(id);
}
const REPLAY_STEP_MS = 1200;
const REPLAY_FLASH_MS = 500;
const NO_FLASH = /* @__PURE__ */ new Set();
const ALL_DISCLOSED = { showNeedsHumanBadge: true, showRoundHistoryNote: true };
const RECORDED_STATE = {
  completed: "passed",
  blocked: "blocked",
  pending: "waiting",
  skipped: "skipped",
  unrecorded: "unrecorded"
};
const GITHUB_PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
const githubPrUrl = (url) => url && GITHUB_PR_URL.test(url) ? url : null;
function recordedFace(item, node) {
  var _a;
  const state = RECORDED_STATE[node.status];
  if (node.id === "09" && ((_a = item.linked_pr) == null ? void 0 : _a.merged_after_review) === true) {
    return { state, label: "Merged · Changed after review", detail: "Merged on GitHub with a different commit than Studio reviewed." };
  }
  return node.id === "09" && item.linked_pr.pr_state === "MERGED" ? { state, label: "Merged", detail: "Merged on GitHub (local Sync not verified from logs)." } : { state, detail: node.detail };
}
const STAGE_NODE = /* @__PURE__ */ new Map([
  ["pre_build", "04"],
  ["builder", "04"],
  ["local_verification", "05"],
  ["radar", "05"],
  ["pre_review", "06"],
  ["reviewer", "06"]
]);
const asText = (value) => typeof value === "string" && value.trim() ? value.trim() : null;
const missionBrick = (pr) => pr.is_linked_mission && pr.queue_brick_index !== null ? ` This run was brick ${pr.queue_brick_index} of ${pr.queue_brick_total ?? "?"} in a linked mission.` : "";
function prSentence(pr) {
  const name = pr.pr_number === null ? "The pull request" : `Pull request #${pr.pr_number}`;
  const state = pr.merged_after_review === true ? "merged on GitHub with a different commit than reviewed" : pr.pr_state === "MERGED" ? "is confirmed merged" : pr.pr_state === "OPEN" ? "is open" : pr.pr_state === "CLOSED" ? "was closed without merging" : "is linked, but its state is not confirmed";
  return `${name} ${state}.${missionBrick(pr)}`;
}
function prOpenedSentence(pr) {
  return `${pr.pr_number === null ? "A pull request was linked." : `Pull request #${pr.pr_number} was opened.`}${missionBrick(pr)}`;
}
function playbackSteps(item, summary, replaying) {
  return summary.nodes.flatMap((node) => {
    const face = recordedFace(item, node);
    const showsPr = (node.id === "08" || node.id === "09") && item.linked_pr.pr_url !== null;
    const opensPr = replaying && node.id === "08" && showsPr;
    const station = {
      nodeId: node.id,
      title: `${node.num} · ${node.title}`,
      label: face.label ?? NODE_FACE[face.state].label,
      tone: NODE_FACE[face.state].tone,
      // A blocked station's detail is often raw tool output.
      body: () => {
        if (opensPr) return prOpenedSentence(item.linked_pr);
        if (face.label) return face.detail;
        if (showsPr) return prSentence(item.linked_pr);
        return node.status === "blocked" ? "This run stopped here." : node.detail;
      },
      raw: !opensPr && (showsPr || node.status === "blocked") ? node.detail : null,
      prUrl: showsPr ? githubPrUrl(item.linked_pr.pr_url) : null
    };
    if (replaying && node.id === "02" && item.plan_reviews.length > 0) {
      Object.assign(station, { label: "Checking", tone: "info", body: () => "Checking recorded plan reviews.", raw: null, prUrl: null });
    }
    if (node.id === "02") {
      return [station, ...item.plan_reviews.map((review, i) => {
        const verdict = asText(review.verdict);
        const blockers = Array.isArray(review.blockers) ? review.blockers.length : 0;
        return {
          nodeId: "02",
          title: `Plan review ${i + 1} of ${item.plan_reviews.length}`,
          label: verdict === "APPROVE" ? "Approved" : verdict === "REVISE" ? "Changes requested" : "No clear result",
          tone: verdict === "APPROVE" ? "ok" : verdict === "REVISE" ? "warn" : "muted",
          body: () => blockers > 0 ? `The Reviewer listed ${blockers} problem${blockers === 1 ? "" : "s"} to fix before building.` : "No blocking problems are recorded for this review.",
          raw: [verdict, asText(review.timestamp)].filter(Boolean).join(" · ") || null,
          prUrl: null
        };
      })];
    }
    if (node.id === "03") {
      return [station, ...summary.rounds.map((round, i) => {
        const attempt = item.attempts[i];
        return {
          nodeId: isPostBuildGuard(attempt) ? "05" : STAGE_NODE.get(attempt.stage) ?? "04",
          title: `Round ${round.round ?? "?"}${round.maxRounds === null ? "" : ` of up to ${round.maxRounds}`}`,
          label: round.tone === "ok" ? "Passed" : round.tone === "warn" ? "Sent back" : round.tone === "err" ? "Stopped" : "No clear result",
          tone: round.tone,
          body: () => `${round.summary}.${round.duration === "—" ? "" : ` Took ${round.duration}.`}`,
          raw: [round.outcome, asText(attempt.reason_code), asText(attempt.issue)].filter(Boolean).join(" · "),
          prUrl: null
        };
      })];
    }
    return [station];
  });
}
const runKey = (item) => [item.run_id, item.timestamp, item.branch].join("|");
function runLabel(item, now) {
  const pr = item.linked_pr;
  const name = pr.pr_number === null ? item.branch ?? "Branch not recorded" : `PR #${pr.pr_number}`;
  const brick = pr.is_linked_mission && pr.queue_brick_index !== null ? `Brick ${pr.queue_brick_index}/${pr.queue_brick_total ?? "?"}` : null;
  const result = item.verdict === "PASS" ? "Passed" : item.verdict === "DRY_RUN" ? "Practice run" : item.verdict ? "Did not pass" : "No result recorded";
  return [name, brick, result, fmtRelative(item.timestamp, now)].filter(Boolean).join(" · ");
}
function AnatomyDialog({ station, face, isPlayback, onClose }) {
  const dialog = A(null);
  _(() => {
    var _a;
    (_a = dialog.current) == null ? void 0 : _a.showModal();
  }, []);
  const { label, tone } = NODE_FACE[face.state];
  return /* @__PURE__ */ u(
    "dialog",
    {
      ref: dialog,
      class: "anatomy",
      "aria-labelledby": "anatomy-title",
      onClose,
      onClick: (e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      },
      children: /* @__PURE__ */ u("div", { class: "anatomy-body", children: [
        /* @__PURE__ */ u("div", { class: "phead", children: [
          /* @__PURE__ */ u("span", { class: "badge num", children: station.num }),
          /* @__PURE__ */ u("h2", { id: "anatomy-title", children: station.title }),
          /* @__PURE__ */ u("span", { class: "spacer" }),
          /* @__PURE__ */ u("button", { type: "button", class: "icon-btn", "aria-label": "Close", onClick: () => {
            var _a;
            return (_a = dialog.current) == null ? void 0 : _a.close();
          }, children: /* @__PURE__ */ u(Icon, { name: "close" }) })
        ] }),
        /* @__PURE__ */ u("p", { children: station.plainEnglish }),
        /* @__PURE__ */ u("h3", { children: "What It Does NOT Do" }),
        /* @__PURE__ */ u("p", { children: station.boundary }),
        /* @__PURE__ */ u("h3", { children: isPlayback ? "In this run" : "Right now" }),
        /* @__PURE__ */ u("p", { children: /* @__PURE__ */ u("span", { class: `badge ${tone}`, children: face.label ?? label }) }),
        /* @__PURE__ */ u("details", { children: [
          /* @__PURE__ */ u("summary", { children: "Real code and receipts" }),
          /* @__PURE__ */ u("p", { class: "mono anatomy-code", children: station.realCode }),
          /* @__PURE__ */ u("p", { class: "mono anatomy-code", children: face.detail })
        ] })
      ] })
    }
  );
}
function SafeguardRail({ activeIds, flashIds, flashRunId, recorded, replayCaption, armed }) {
  return /* @__PURE__ */ u("section", { class: "panel standby", "aria-labelledby": "standby-title", children: [
    /* @__PURE__ */ u("h3", { id: "standby-title", class: "panel-title", children: "Standby Safeguards" }),
    /* @__PURE__ */ u("p", { class: "meta", children: recorded ? replayCaption ?? "Highlighted safeguards fired in the selected run." : armed ? activeIds.length > 0 ? "Highlighted safeguards fired while this run is active and clear once the run ends." : "Safeguards are armed while this run is active; mid-run triggers flash amber once (logged runs can be inspected in Playback)." : "Armed automatically during runs. Pick a logged run to see which safeguards fired (preflight and Git-tamper aborts skip the run log)." }),
    /* @__PURE__ */ u("ul", { class: "standby-list", children: STANDBY_SAFEGUARDS.map((guard) => {
      const fired = activeIds.includes(guard.id);
      const flash = fired && flashIds.has(guard.id);
      return /* @__PURE__ */ u("li", { class: fired ? flash ? "standby-item fired flash" : "standby-item fired" : "standby-item", children: /* @__PURE__ */ u("details", { children: [
        /* @__PURE__ */ u("summary", { children: [
          /* @__PURE__ */ u("span", { class: `led ${fired ? "warn" : !recorded && armed ? "info" : "idle"}`, "aria-hidden": "true" }),
          /* @__PURE__ */ u("span", { class: "standby-name", children: guard.name }),
          /* @__PURE__ */ u("span", { class: fired ? "badge warn" : "badge", children: fired ? "Triggered" : guard.onDemand ? "On-Demand" : !recorded && armed ? "Armed" : "Ready" })
        ] }),
        /* @__PURE__ */ u("dl", { class: "standby-facts", children: [
          /* @__PURE__ */ u("dt", { children: "Triggers when" }),
          /* @__PURE__ */ u("dd", { children: guard.triggersWhen }),
          /* @__PURE__ */ u("dt", { children: "Rule" }),
          /* @__PURE__ */ u("dd", { children: guard.rule }),
          /* @__PURE__ */ u("dt", { children: "Outcome" }),
          /* @__PURE__ */ u("dd", { children: guard.outcome })
        ] })
      ] }) }, `${guard.id}|${flash ? flashRunId : ""}`);
    }) })
  ] });
}
function BoundaryTable() {
  return /* @__PURE__ */ u("div", { class: "wall-scroll", role: "region", "aria-label": "Honest 3-Wall Boundary", tabIndex: 0, children: /* @__PURE__ */ u("table", { class: "walls", children: [
    /* @__PURE__ */ u("thead", { children: /* @__PURE__ */ u("tr", { children: [
      /* @__PURE__ */ u("th", { scope: "col", children: "Wall" }),
      /* @__PURE__ */ u("th", { scope: "col", children: "What runs inside" }),
      /* @__PURE__ */ u("th", { scope: "col", children: "What it enforces" }),
      /* @__PURE__ */ u("th", { scope: "col", children: "What it does NOT enforce" })
    ] }) }),
    /* @__PURE__ */ u("tbody", { children: THREE_WALL_BOUNDARY.map((row) => /* @__PURE__ */ u("tr", { children: [
      /* @__PURE__ */ u("th", { scope: "row", children: row.wall }),
      /* @__PURE__ */ u("td", { children: row.runsInside }),
      /* @__PURE__ */ u("td", { children: row.enforces }),
      /* @__PURE__ */ u("td", { children: row.doesNotEnforce })
    ] }, row.wall)) })
  ] }) });
}
const BRICK_FACE = /* @__PURE__ */ new Map([
  ["done", { label: "done", tone: "ok" }],
  ["running", { label: "running", tone: "info" }],
  ["failed", { label: "stopped", tone: "warn" }],
  ["error", { label: "stopped", tone: "warn" }],
  ["skipped", { label: "not run", tone: "muted" }]
]);
const FactBadge = ({ badge }) => badge && /* @__PURE__ */ u("span", { class: `badge ${badge.tone}`, children: badge.label });
function stopBadge(live) {
  if (live.active || live.stale || live.phase !== "needs_human") return null;
  if (live.stage !== "plan_audit") return { label: "Needs Human", tone: "warn" };
  return live.verdict === "REVISE" ? { label: "Changes Requested", tone: "warn" } : { label: "Plan Check Stopped", tone: "err" };
}
function LiveFacts({ live, now }) {
  if (!live || live.phase === "idle") return /* @__PURE__ */ u("p", { class: "muted", children: "Nothing is running. The stations light up when a real run starts." });
  const started = Date.parse(live.started_at ?? "");
  const { check, tests } = live.sandbox_checks;
  const result = (value) => value === null ? "no result yet" : value ? "passed" : "failed";
  const prUrl = githubPrUrl(live.pr_url);
  const pass = passCounterLabel(live);
  return /* @__PURE__ */ u("div", { class: "engine-facts", children: [
    /* @__PURE__ */ u("p", { children: live.brief ?? "The brief title was not recorded." }),
    /* @__PURE__ */ u("div", { class: "controls", children: [
      /* @__PURE__ */ u(FactBadge, { badge: stopBadge(live) }),
      /* @__PURE__ */ u(FactBadge, { badge: gearBadge(live.gear) }),
      /* @__PURE__ */ u(FactBadge, { badge: laneBadge(live.lane) }),
      pass && /* @__PURE__ */ u("span", { class: "badge", children: pass }),
      live.active && Number.isFinite(started) && /* @__PURE__ */ u("span", { class: "badge", children: [
        "Running for ",
        fmtDuration(now - started)
      ] }),
      !live.active && /* @__PURE__ */ u("span", { class: "badge", children: [
        "Last pulse ",
        fmtRelative(live.updated_at, now)
      ] }),
      !isQueueSummaryPulse(live) && /* @__PURE__ */ u("span", { class: "badge dev-only", children: [
        "Sandbox ",
        live.sandbox ?? "not recorded",
        " · check ",
        result(check),
        " · tests ",
        result(tests)
      ] }),
      live.branch && /* @__PURE__ */ u("span", { class: "badge mono dev-only", children: live.branch }),
      prUrl && /* @__PURE__ */ u("a", { class: "btn", href: prUrl, target: "_blank", rel: "noopener noreferrer", children: "Open pull request" })
    ] }),
    live.queue && live.queue.items.length > 0 && /* @__PURE__ */ u("ol", { class: "controls engine-bricks", "aria-label": "Queue progress", children: live.queue.items.map((brick, i) => {
      const face = BRICK_FACE.get(brick.status) ?? { label: "waiting", tone: "muted" };
      return /* @__PURE__ */ u("li", { class: `badge ${face.tone}`, title: brick.name, children: [
        "Brick ",
        i + 1,
        " ",
        face.label
      ] }, i);
    }) })
  ] });
}
function captionOfReplay(summary, disclosures) {
  if (!summary.hasRoundHistory) return "Round-by-round history was not recorded for this run; safeguards flash at their best matching station from run receipts.";
  if (summary.roundHistoryNote && disclosures.showRoundHistoryNote) return "Only part of the round history was recorded; remaining safeguards flash at their best matching station from run receipts.";
  return "Safeguards flash once at the step where the run recorded them.";
}
function PlaybackPanel({ item, summary, steps, index, disclosures, playing, onMove, onTogglePlay }) {
  const step = steps[index];
  return /* @__PURE__ */ u("div", { class: "playback", children: [
    summary.roundHistoryNote && disclosures.showRoundHistoryNote && /* @__PURE__ */ u("p", { class: "note playback-note", children: /* @__PURE__ */ u("strong", { children: summary.roundHistoryNote }) }),
    /* @__PURE__ */ u("div", { class: "playback-step", "aria-live": "polite", children: [
      /* @__PURE__ */ u("div", { class: "controls", children: [
        /* @__PURE__ */ u("span", { class: "meta num", children: [
          "Step ",
          index + 1,
          " of ",
          steps.length
        ] }),
        /* @__PURE__ */ u("span", { class: `badge ${step.tone}`, children: step.label })
      ] }),
      /* @__PURE__ */ u("p", { class: "playback-title", children: step.title }),
      /* @__PURE__ */ u("p", { children: step.body() }),
      step.raw && /* @__PURE__ */ u("p", { class: "mono muted dev-only", children: step.raw }),
      step.prUrl && /* @__PURE__ */ u("a", { class: "btn", href: step.prUrl, target: "_blank", rel: "noopener noreferrer", children: "Open pull request" })
    ] }),
    /* @__PURE__ */ u("div", { class: "controls", children: [
      /* @__PURE__ */ u("button", { type: "button", class: "btn", disabled: index === 0, onClick: () => onMove(index - 1), children: "Previous" }),
      /* @__PURE__ */ u("button", { type: "button", class: "btn primary", disabled: index === steps.length - 1, onClick: () => onMove(index + 1), children: "Next" }),
      /* @__PURE__ */ u("button", { type: "button", class: "btn", disabled: steps.length === 0, "aria-pressed": playing, onClick: onTogglePlay, children: playing ? "Pause" : "Play" }),
      /* @__PURE__ */ u("span", { class: "meta", children: [
        "Whole run took ",
        fmtDuration(item.duration_ms)
      ] }),
      item.verdict === "NEEDS_HUMAN" && disclosures.showNeedsHumanBadge && /* @__PURE__ */ u("span", { class: "badge warn", children: "Needs Human" }),
      /* @__PURE__ */ u(FactBadge, { badge: gearBadge(item.gear) }),
      /* @__PURE__ */ u(FactBadge, { badge: laneBadge(item.lane) }),
      item.branch && /* @__PURE__ */ u("span", { class: "badge mono dev-only", children: item.branch })
    ] })
  ] });
}
function playbackProblem(playback) {
  if (playback.runsStatus === "error") return "The run history could not be read, so recorded runs may be missing here.";
  if (playback.attemptsStatus === "error") return "The round-by-round journal could not be read, so some rounds may be missing here.";
  if (playback.planReviewsStatus === "error") return "The plan review history could not be read, so some plan reviews may be missing here.";
  return null;
}
function LiveEngineView(props) {
  return /* @__PURE__ */ u(Engine, { ...props }, props.projectId);
}
function Engine({ projectId, live, interrupted, playback, onShowing }) {
  const [selectedKey, setSelectedKey] = d("");
  const [stepIndex, setStepIndex] = d(0);
  const [openNode, setOpenNode] = d(null);
  const [xrayOpen, setXrayOpen] = d(false);
  const [now, setNow] = d(Date.now);
  const [replayMode, setReplayMode] = d("idle");
  const [replayPass, setReplayPass] = d(0);
  const [replayFlash, setReplayFlash] = d(null);
  const stepIndexRef = A(0);
  const flashedInPassRef = A(/* @__PURE__ */ new Set());
  const flashTimerRef = A(null);
  const running = (live == null ? void 0 : live.active) === true;
  h(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), running ? 1e3 : 6e4);
    return () => clearInterval(timer);
  }, [running]);
  const items = (playback == null ? void 0 : playback.items) ?? [];
  const item = items.find((candidate) => runKey(candidate) === selectedKey) ?? null;
  const summary = item && summarizePlaybackItem(item);
  const rawLane = item ? item.lane : live && !live.stale && live.phase !== "idle" && !isQueueSummaryPulse(live) ? live.lane : null;
  const activeLane = laneBadge(rawLane) ? rawLane : null;
  const activeGear = activeExecutionGear(item, live);
  const liveArmed = Boolean(live && live.active === true && !live.stale && live.phase !== "idle");
  const liveRunId = live ? `${live.started_at ?? ""}|${live.branch ?? ""}` : "";
  const liveIds = liveStandbyIds(live);
  let mem = LIVE_FLASH_MEMORY.get(projectId);
  if (liveArmed) {
    if (!mem || mem.runId !== liveRunId) {
      if (!LIVE_FLASH_MEMORY.has(projectId) && LIVE_FLASH_MEMORY.size >= MAX_FLASH_PROJECTS) {
        const oldest = LIVE_FLASH_MEMORY.keys().next().value;
        if (oldest !== void 0) LIVE_FLASH_MEMORY.delete(oldest);
      }
      LIVE_FLASH_MEMORY.delete(projectId);
      mem = { runId: liveRunId, observed: /* @__PURE__ */ new Set(), muted: /* @__PURE__ */ new Set() };
      LIVE_FLASH_MEMORY.set(projectId, mem);
    }
    if (item) muteObserved(projectId);
    else for (const id of liveIds) mem.observed.add(id);
  } else if (!live || live.stale) {
    muteObserved(projectId);
  } else {
    LIVE_FLASH_MEMORY.delete(projectId);
  }
  _(() => () => muteObserved(projectId), [projectId]);
  const replay2 = item && summary ? buildPlaybackReplay(item, summary) : null;
  const shownReplay = replayMode === "idle" ? null : replay2;
  const steps = item && summary ? playbackSteps(item, summary, shownReplay !== null) : [];
  const index = Math.min(stepIndex, Math.max(0, steps.length - 1));
  stepIndexRef.current = index;
  const disclosures = shownReplay ? shownReplay.disclosuresAt(index) : ALL_DISCLOSED;
  const firedIds = shownReplay ? shownReplay.firedIdsAt(index) : summary ? summary.activeStandbyIds : liveIds;
  const flashIds = item ? shownReplay && (replayFlash == null ? void 0 : replayFlash.ids) || NO_FLASH : liveArmed ? new Set(liveIds.filter((id) => {
    var _a;
    return !((_a = LIVE_FLASH_MEMORY.get(projectId)) == null ? void 0 : _a.muted.has(id));
  })) : NO_FLASH;
  const clearFlash = () => {
    if (flashTimerRef.current !== null) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = null;
    setReplayFlash(null);
  };
  const stopReplay = () => {
    setReplayMode("idle");
    clearFlash();
  };
  const goToStep = (next) => {
    stepIndexRef.current = next;
    setStepIndex(next);
  };
  const flashStep = (step, pass) => {
    clearFlash();
    const ids = ((replay2 == null ? void 0 : replay2.newlyFiredIdsAt(step)) ?? []).filter((id) => !flashedInPassRef.current.has(id));
    if (ids.length === 0) return;
    for (const id of ids) flashedInPassRef.current.add(id);
    setReplayFlash({ ids: new Set(ids), token: `replay:${selectedKey}:${pass}:${step}` });
    flashTimerRef.current = setTimeout(clearFlash, REPLAY_FLASH_MS);
  };
  const togglePlay = () => {
    if (replayMode === "playing") {
      setReplayMode("paused");
      clearFlash();
      return;
    }
    if (!replay2 || steps.length === 0) return;
    if (replayMode === "paused" && index < steps.length - 1) {
      setReplayMode("playing");
      return;
    }
    const pass = replayPass + 1;
    setReplayPass(pass);
    flashedInPassRef.current = /* @__PURE__ */ new Set();
    goToStep(0);
    flashStep(0, pass);
    setReplayMode(steps.length <= 1 ? "paused" : "playing");
  };
  const tick = () => {
    if (replayMode !== "playing") return;
    const next = stepIndexRef.current + 1;
    if (next < steps.length) {
      goToStep(next);
      flashStep(next, replayPass);
    }
    if (next >= steps.length - 1) setReplayMode("paused");
  };
  const tickRef = A(tick);
  tickRef.current = tick;
  const ticking = replayMode === "playing" && replay2 !== null && steps.length > 1;
  h(() => {
    if (!ticking) return;
    const timer = setInterval(() => tickRef.current(), REPLAY_STEP_MS);
    return () => clearInterval(timer);
  }, [ticking]);
  const hasItem = item !== null;
  h(() => {
    if (!hasItem) stopReplay();
  }, [hasItem]);
  const showing = !hasItem ? "live" : replayMode === "idle" ? "recorded" : replayMode;
  h(() => onShowing(showing), [showing]);
  h(() => () => onShowing("live"), []);
  _(() => () => {
    if (flashTimerRef.current !== null) clearTimeout(flashTimerRef.current);
  }, []);
  const faces = shownReplay ? shownReplay.facesAt(index) : item && summary ? new Map(summary.nodes.map((node) => [node.id, recordedFace(item, node)])) : liveFaces(live, items);
  const faceOf = (id) => faces.get(id) ?? { state: "unrecorded", detail: "Not recorded" };
  const headline = item ? { label: "Playback · recorded run", tone: "info" } : liveHeadline(live);
  const isCurrent = (id) => {
    var _a;
    return item !== null && ((_a = steps[index]) == null ? void 0 : _a.nodeId) === id;
  };
  const openStation = BLUEPRINT_SPINE_ANATOMY.find((station) => station.id === openNode);
  const problem = playback && playbackProblem(playback);
  return /* @__PURE__ */ u(S, { children: [
    /* @__PURE__ */ u("div", { class: "phead", children: [
      /* @__PURE__ */ u("h2", { children: "Live Engine" }),
      /* @__PURE__ */ u("span", { class: "spacer" }),
      /* @__PURE__ */ u("span", { id: "engine-status", class: `badge ${headline.tone}`, children: headline.label })
    ] }),
    /* @__PURE__ */ u("p", { class: "lede", children: "Ten stations every change passes through. Click one to see what it does, and what it does not do." }),
    /* @__PURE__ */ u("section", { class: "panel", "aria-label": "Engine", "data-lane": activeLane ?? void 0, children: [
      /* @__PURE__ */ u("div", { class: "engine-source", children: [
        /* @__PURE__ */ u("label", { for: "engine-run", children: "Showing" }),
        /* @__PURE__ */ u(
          "select",
          {
            id: "engine-run",
            value: item ? selectedKey : "",
            onChange: (e) => {
              stopReplay();
              setSelectedKey(e.currentTarget.value);
              goToStep(0);
            },
            children: [
              /* @__PURE__ */ u("option", { value: "", children: running ? "Live now" : "Live view (idle)" }),
              items.map((run) => /* @__PURE__ */ u("option", { value: runKey(run), children: runLabel(run, now) }, runKey(run)))
            ]
          }
        ),
        item && /* @__PURE__ */ u(
          "button",
          {
            type: "button",
            class: "btn quiet",
            onClick: () => {
              stopReplay();
              setSelectedKey("");
            },
            children: running ? "A run is live · Watch it" : "Back to live view"
          }
        ),
        !playback && /* @__PURE__ */ u("span", { class: "meta", children: "Recorded runs are still loading." }),
        playback && items.length === 0 && playback.runsStatus !== "error" && /* @__PURE__ */ u("span", { class: "meta", children: "No runs recorded yet." })
      ] }),
      /* @__PURE__ */ u("ul", { class: "gear-strip", "aria-label": "Execution modes", children: OS_EXECUTION_GEARS.map((mode) => /* @__PURE__ */ u(
        "li",
        {
          class: activeGear === mode.id ? "gear-chip active" : "gear-chip",
          "data-gear": mode.id,
          "aria-current": activeGear === mode.id ? "true" : void 0,
          title: mode.detail,
          children: [
            /* @__PURE__ */ u("span", { class: "gear-chip-label", children: mode.label }),
            /* @__PURE__ */ u("span", { class: "gear-chip-short", children: mode.short })
          ]
        },
        mode.id
      )) }),
      problem && /* @__PURE__ */ u("p", { class: "note warn", children: problem }),
      interrupted && !item && /* @__PURE__ */ u("p", { class: "note warn", role: "status", children: "Live updates are interrupted. This shows the last pulse received." }),
      /* @__PURE__ */ u("div", { class: "engine-circuit", role: "group", "aria-label": "10-node engine spine", children: [
        /* @__PURE__ */ u("div", { class: "spine-rail", "aria-hidden": "true", children: BLUEPRINT_SPINE_ANATOMY.map(({ id }) => /* @__PURE__ */ u("span", { class: `spine-seg ${faceOf(id).state}${isCurrent(id) ? " current" : ""}` }, id)) }),
        /* @__PURE__ */ u("ol", { class: "spine", children: BLUEPRINT_SPINE_ANATOMY.map((station) => {
          const { state, label = NODE_FACE[state].label } = faceOf(station.id);
          const { tone } = NODE_FACE[state];
          const seat = STATION_SEAT.get(station.key);
          const subtitle = stationSubtitle(station.key, item ? null : live);
          const current = isCurrent(station.id);
          return /* @__PURE__ */ u("li", { children: /* @__PURE__ */ u(
            "button",
            {
              type: "button",
              class: `spine-node ${state}${current ? " current" : ""}`,
              "data-node": station.num,
              "data-seat": STATION_ROLE.get(station.key),
              "aria-haspopup": "dialog",
              "aria-current": current ? "step" : void 0,
              onClick: () => setOpenNode(station.id),
              children: [
                /* @__PURE__ */ u("span", { class: "spine-head", children: [
                  /* @__PURE__ */ u("span", { class: `led ${state}`, "aria-hidden": "true" }),
                  /* @__PURE__ */ u("span", { class: "spine-num num", children: station.num }),
                  seat && /* @__PURE__ */ u("span", { class: "spine-lab", children: [
                    /* @__PURE__ */ u(LabMark, { lab: seat.lab, size: 14 }),
                    /* @__PURE__ */ u("span", { children: seat.label })
                  ] }),
                  station.key === "boss_merge" && /* @__PURE__ */ u("span", { class: "spine-owner", children: [
                    /* @__PURE__ */ u(Icon, { name: "shield", size: 14 }),
                    /* @__PURE__ */ u("span", { children: "Owner" })
                  ] })
                ] }),
                /* @__PURE__ */ u("span", { class: "spine-title", children: station.title }),
                subtitle && /* @__PURE__ */ u("span", { class: "spine-sub", children: subtitle }),
                /* @__PURE__ */ u("span", { class: `badge ${tone}`, children: label })
              ]
            }
          ) }, station.id);
        }) })
      ] }),
      item && summary ? /* @__PURE__ */ u(
        PlaybackPanel,
        {
          item,
          summary,
          steps,
          index,
          disclosures,
          playing: replayMode === "playing",
          onMove: (next) => {
            stopReplay();
            goToStep(next);
          },
          onTogglePlay: togglePlay
        }
      ) : /* @__PURE__ */ u(LiveFacts, { live, now })
    ] }),
    /* @__PURE__ */ u(
      SafeguardRail,
      {
        activeIds: firedIds,
        flashIds,
        flashRunId: item ? (replayFlash == null ? void 0 : replayFlash.token) ?? "" : liveArmed ? liveRunId : "",
        recorded: summary !== null,
        replayCaption: summary && shownReplay && captionOfReplay(summary, disclosures),
        armed: liveArmed
      }
    ),
    /* @__PURE__ */ u("section", { class: "panel", "aria-label": "X-Ray", children: [
      /* @__PURE__ */ u("div", { class: "controls", children: [
        /* @__PURE__ */ u("button", { type: "button", id: "xray-toggle", class: "btn", "aria-expanded": xrayOpen, "aria-controls": "xray-drawer", onClick: () => setXrayOpen(!xrayOpen), children: xrayOpen ? "Hide X-Ray" : "Peek Inside" }),
        /* @__PURE__ */ u("span", { class: "meta", children: "The live log with secrets masked, and the honest limits of each safety wall." })
      ] }),
      /* @__PURE__ */ u("div", { id: "xray-drawer", class: "xray-drawer", hidden: !xrayOpen, children: [
        /* @__PURE__ */ u("h3", { children: "Live log" }),
        /* @__PURE__ */ u("pre", { id: "xray-term", children: (live == null ? void 0 : live.stream.length) ? live.stream.join("\n") : "No live log yet. Start a run and it appears here." }),
        /* @__PURE__ */ u("h3", { children: "Honest 3-Wall Boundary" }),
        /* @__PURE__ */ u(BoundaryTable, {})
      ] })
    ] }),
    openStation && /* @__PURE__ */ u(AnatomyDialog, { station: openStation, face: faceOf(openStation.id), isPlayback: item !== null, onClose: () => setOpenNode(null) }, openStation.id)
  ] });
}
const SOURCE_NOTE = /* @__PURE__ */ new Map([
  ["brief", "The current brief names its own Builder, which wins over the choice saved here."],
  ["project_picker", "Uses the choice saved here."],
  ["env", "No choice is saved here, so this computer’s own setting applies."],
  ["default", "No choice is saved here, so the Project 000 default applies."],
  ["auto", "The Builder tool picks its own model."]
]);
function ModelSelect({ id, value, options, disabled, onPick }) {
  const known2 = options.some((option) => option.value === value);
  return /* @__PURE__ */ u("select", { id, value: value ?? "", disabled, onChange: (e) => onPick(e.currentTarget.value || null), children: [
    options.map((option) => /* @__PURE__ */ u("option", { value: option.value ?? "", children: option.label }, option.value ?? "")),
    !known2 && /* @__PURE__ */ u("option", { value: value ?? "", children: [
      value,
      " (saved)"
    ] })
  ] });
}
function ModelPickerPanel(props) {
  return /* @__PURE__ */ u(Picker, { ...props }, props.projectId);
}
const REFRESH_MS = 5e3;
const savedMs = (from) => Date.parse(from.settings.updatedAt ?? "") || 0;
function Picker({ projectId, modelSettings, crew, crewByGear, onSaved }) {
  const [known2, setKnown] = d(null);
  const [readFailed, setReadFailed] = d(false);
  const [pending, setPending] = d(null);
  const [message, setMessage] = d(null);
  const lastRead = A(0);
  const saving = A(false);
  const load = async () => {
    const read = ++lastRead.current;
    const next = await api.getSettings(projectId).catch(() => null);
    if (read !== lastRead.current) return;
    setReadFailed(next === null);
    setKnown((prev) => next ?? (prev && { ...prev, effective: null }));
  };
  h(() => {
    const refresh = () => {
      if (!document.hidden && !saving.current) void load();
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [projectId, modelSettings]);
  const save2 = async (patch) => {
    saving.current = true;
    setPending(patch);
    setMessage(null);
    try {
      const { settings, defaults, presets, status } = await api.saveSettings(projectId, patch);
      setKnown({ settings, defaults, presets, status, error: null, effective: null });
      setMessage({ text: "Saved.", tone: "ok" });
      onSaved == null ? void 0 : onSaved();
    } catch (err) {
      setMessage({ text: err instanceof ApiError ? `Not saved: ${err.message}` : "Not saved: Studio could not be reached.", tone: "err" });
    }
    await load();
    saving.current = false;
    setPending(null);
  };
  const stateIsNewer = known2 !== null && known2.status !== "error" && modelSettings !== null && savedMs(modelSettings) > savedMs(known2);
  const source = known2 && !stateIsNewer ? known2 : modelSettings;
  const effective = known2 && !stateIsNewer ? known2.effective : null;
  const failed = (source == null ? void 0 : source.status) === "error";
  const locked = !source || failed || pending !== null;
  const view = describeModelSettings(source);
  const scope = describeLaunchScope((effective == null ? void 0 : effective.builderLabel) ?? null, { crew, crewByGear });
  const named = (option) => {
    var _a;
    return { ...option, label: ((_a = source == null ? void 0 : source.presets.find((preset) => preset.slug === option.value)) == null ? void 0 : _a.label) ?? option.label };
  };
  const options = view.options.map(named);
  const builder = (pending == null ? void 0 : pending.modelBuild) !== void 0 ? pending.modelBuild : view.selected;
  return /* @__PURE__ */ u("section", { class: "panel models", "data-tour": "models", "aria-labelledby": "models-title", "aria-busy": pending !== null, children: [
    /* @__PURE__ */ u("div", { class: "phead", children: [
      /* @__PURE__ */ u(Icon, { name: "sliders", tile: "info" }),
      /* @__PURE__ */ u("h3", { id: "models-title", class: "panel-title", children: "Model Picker" })
    ] }),
    !source && /* @__PURE__ */ u("p", { class: "muted", children: "Loading model settings." }),
    failed && /* @__PURE__ */ u("div", { class: "note err", role: "alert", children: [
      "The saved model settings could not be read, so the choices below are only defaults. Saving is off, and your settings file was left untouched.",
      source.error && /* @__PURE__ */ u("p", { class: "mono dev-only", children: source.error })
    ] }),
    /* @__PURE__ */ u("div", { class: "model-row", children: [
      /* @__PURE__ */ u("span", { children: "Architect" }),
      /* @__PURE__ */ u("span", { class: "controls", children: [
        /* @__PURE__ */ u("span", { children: view.architectLabel }),
        /* @__PURE__ */ u("span", { class: "badge", children: "Chat seat" })
      ] }),
      /* @__PURE__ */ u("p", { class: "meta", children: view.architectNote })
    ] }),
    /* @__PURE__ */ u("div", { class: "model-row", children: [
      /* @__PURE__ */ u("label", { for: "model-builder", children: view.builderLabel }),
      /* @__PURE__ */ u(ModelSelect, { id: "model-builder", value: builder, options, disabled: locked, onPick: (modelBuild) => void save2({ modelBuild }) }),
      effective && !failed && /* @__PURE__ */ u("p", { class: "meta", children: [
        "Single-brief default launch uses ",
        /* @__PURE__ */ u("strong", { children: effective.builderLabel }),
        ". ",
        SOURCE_NOTE.get(effective.source) ?? ""
      ] }),
      !effective && readFailed && !failed && /* @__PURE__ */ u("p", { class: "meta", children: "Studio could not check which Builder the next launch uses. It will try again shortly." }),
      scope.queueNote && !failed && /* @__PURE__ */ u("p", { class: "meta", children: scope.queueNote })
    ] }),
    /* @__PURE__ */ u("div", { class: "model-row", children: [
      /* @__PURE__ */ u("span", { children: "Reviewer" }),
      /* @__PURE__ */ u("span", { class: "controls", children: [
        /* @__PURE__ */ u("span", { class: "mono", children: view.reviewerLabel }),
        /* @__PURE__ */ u("span", { class: "badge", children: view.reviewerBadge })
      ] }),
      /* @__PURE__ */ u("p", { class: "meta", children: view.reviewerNote }),
      scope.activeReviewer && /* @__PURE__ */ u("p", { class: "meta", children: [
        "Right now a single-brief launch uses ",
        /* @__PURE__ */ u("strong", { children: scope.activeReviewer }),
        " as its Reviewer."
      ] })
    ] }),
    /* @__PURE__ */ u("div", { role: "status", children: pending ? /* @__PURE__ */ u("p", { class: "note", children: "Saving…" }) : message && /* @__PURE__ */ u("p", { class: `note ${message.tone}`, children: message.text }) })
  ] });
}
function OsStatusRow({ update }) {
  const { label, tone } = osFace(update);
  return /* @__PURE__ */ u(Row, { title: "Project 000 rules", badge: label, tone, children: [
    /* @__PURE__ */ u("p", { class: "meta", children: [
      "This project is on ",
      onVersion(update),
      ". Installed: v",
      update.cliVersion,
      "."
    ] }),
    /* @__PURE__ */ u("p", { class: "meta", children: "Updates, sync and plan checks run from Developer View → Control Room." }),
    /* @__PURE__ */ u(ReleaseNotes, { update })
  ] });
}
function RemoveProjectRow({ name, running, onRemove }) {
  const { busy, message, run } = useAction();
  const [asking, setAsking] = d(false);
  const remove = () => run("remove", async () => {
    setAsking(false);
    await onRemove();
    return null;
  });
  return /* @__PURE__ */ u(
    Row,
    {
      title: `Remove ${name}`,
      actions: asking ? /* @__PURE__ */ u(S, { children: [
        /* @__PURE__ */ u("button", { type: "button", class: "btn", onClick: () => setAsking(false), children: "Keep it" }),
        /* @__PURE__ */ u("button", { type: "button", class: "btn primary", onClick: () => void remove(), children: "Yes, remove" })
      ] }) : /* @__PURE__ */ u("button", { type: "button", class: "btn", disabled: busy !== null || running, onClick: () => setAsking(true), children: busy ? "Removing" : "Remove" }),
      children: [
        /* @__PURE__ */ u("p", { class: "meta", children: "Unregisters this project from Mission Studio and project000 upgrade --all. No files on disk are deleted." }),
        /* @__PURE__ */ u(ActionNote, { message })
      ]
    }
  );
}
function SetupView({ current, onRemoveProject, onChanged }) {
  var _a;
  const running = ((_a = current.job) == null ? void 0 : _a.status) === "running";
  return /* @__PURE__ */ u(S, { children: [
    /* @__PURE__ */ u("div", { class: "phead", children: /* @__PURE__ */ u("h2", { children: "Setup & Updates" }) }),
    /* @__PURE__ */ u("p", { class: "lede", children: "See whether this project is up to date, and choose the models it uses." }),
    /* @__PURE__ */ u("h3", { class: "sect", children: "This project" }),
    /* @__PURE__ */ u("p", { class: "meta sect-note", children: "Check Readiness, Weekly Kaizen, Upkeep, and 000 / GHOSTS under Health." }),
    /* @__PURE__ */ u("div", { class: "list block", children: /* @__PURE__ */ u(OsStatusRow, { update: current.state.project.osUpdate }) }),
    /* @__PURE__ */ u("h3", { class: "sect", children: "Projects" }),
    /* @__PURE__ */ u("p", { class: "meta sect-note", children: "To add another project, open Mission Hub." }),
    /* @__PURE__ */ u("div", { class: "list block", children: /* @__PURE__ */ u(RemoveProjectRow, { name: current.state.project.name, running, onRemove: () => onRemoveProject(current.id) }) }),
    running && /* @__PURE__ */ u("p", { class: "meta block", children: "Remove unlocks when the current run ends." }),
    /* @__PURE__ */ u(
      ModelPickerPanel,
      {
        projectId: current.id,
        modelSettings: current.state.modelSettings,
        crew: current.state.crew,
        crewByGear: current.state.crewByGear,
        onSaved: () => void onChanged()
      }
    )
  ] });
}
const THEMES = [{ id: "light", label: "Light" }, { id: "dark", label: "Dark" }];
function WhitepaperView({ projectId, project }) {
  return /* @__PURE__ */ u(S, { children: [
    /* @__PURE__ */ u("div", { class: "phead", children: /* @__PURE__ */ u("h2", { children: "Project Whitepaper" }) }),
    /* @__PURE__ */ u("p", { class: "lede", children: "The full story of this project as a Word book you can hand to an investor." }),
    /* @__PURE__ */ u("section", { class: "panel stack wb", "aria-labelledby": "wb-title", children: [
      /* @__PURE__ */ u("div", { class: "phead", children: [
        /* @__PURE__ */ u(Icon, { name: "whitepaper", tile: project.hasWorkbook ? "info" : "muted", tileSize: 40 }),
        /* @__PURE__ */ u("h3", { id: "wb-title", class: "panel-title", children: [
          project.name,
          " Whitepaper"
        ] }),
        /* @__PURE__ */ u("span", { class: `badge ${project.hasWorkbook ? "ok" : "warn"}`, children: project.hasWorkbook ? "WORKBOOK.md found" : "No WORKBOOK.md yet" })
      ] }),
      project.hasWorkbook ? /* @__PURE__ */ u(S, { children: [
        /* @__PURE__ */ u("p", { children: "Every section of your workbook, in its own order, with its headings, tables and images. Longer workbooks also get a cover and a contents page." }),
        /* @__PURE__ */ u("div", { class: "controls", children: THEMES.map(({ id, label }) => /* @__PURE__ */ u("a", { class: id === "light" ? "btn primary" : "btn", href: `/api/projects/${encodeURIComponent(projectId)}/workbook?theme=${id}`, download: "", children: [
          "Download ",
          label,
          " (.docx)"
        ] }, id)) }),
        /* @__PURE__ */ u("p", { class: "meta", children: "Built from the file on disk each time you click. Studio saves no copy." })
      ] }) : /* @__PURE__ */ u("p", { children: "Ask your Architect to write the project workbook. The downloads appear here as soon as the file exists." })
    ] })
  ] });
}
const JOB_POLL_MS = 1200;
const OTHER_JOBS_POLL_MS = 1e4;
const STREAM_RETRY_MS = 5e3;
const LOCAL_CHANGE_DEBOUNCE_MS = 400;
const FOCUS_REFRESH_MS = 3e4;
const RETURN_FOCUS_DEDUPE_MS = 500;
const FOLLOW_UP_MS = 2500;
const MAX_FOLLOW_UPS = 8;
const stillChecking = (state) => state.github.status === "loading" || state.github.refreshing || state.doctor.checks.some((check) => check.pending);
function wrapsMissingIdleProject(list2, currentWraps) {
  if (currentWraps === null) return false;
  const covered = new Set([...currentWraps.delta.projects, ...currentWraps.fullDay.projects].map((project) => project.id));
  return list2.some((project) => project.runningJobId === null && !covered.has(project.id));
}
const startTab = () => {
  const saved = readSavedTab();
  return saved === "guide" ? "board" : saved;
};
const problemText = (err) => err instanceof ApiError ? err.message : "Studio could not be reached. Is it still running?";
const pulseMs = (live) => Date.parse((live == null ? void 0 : live.updated_at) ?? "") || 0;
function useLivePulse(projectId, loaded, onRunEnded, onLocalChanged, onReturnReady) {
  const [pulse, setPulse] = d(null);
  const [interrupted, setInterrupted] = d(false);
  const [detached, setDetached] = d(false);
  const endedRef = A(onRunEnded);
  endedRef.current = onRunEnded;
  const changedRef = A(onLocalChanged);
  changedRef.current = onLocalChanged;
  const returnReadyRef = A(onReturnReady);
  returnReadyRef.current = onReturnReady;
  h(() => {
    setPulse(null);
    setInterrupted(false);
    setDetached(false);
    if (projectId === null) return void 0;
    let disposed = false;
    let source = null;
    let retry;
    let changeTimer;
    let last = null;
    let needCatchUp = true;
    const clearChangeTimer = () => {
      clearTimeout(changeTimer);
      changeTimer = void 0;
    };
    const close = () => {
      clearTimeout(retry);
      clearChangeTimer();
      source == null ? void 0 : source.close();
      source = null;
    };
    const scheduleLocalChange = () => {
      if (disposed) return;
      clearChangeTimer();
      changeTimer = setTimeout(() => {
        changeTimer = void 0;
        if (!disposed) changedRef.current(projectId);
      }, LOCAL_CHANGE_DEBOUNCE_MS);
    };
    const open = () => {
      close();
      if (disposed || document.hidden) return;
      const stream = new EventSource(`/api/projects/${encodeURIComponent(projectId)}/live`);
      source = stream;
      stream.addEventListener("live", (event) => {
        if (disposed || stream !== source) return;
        let live;
        try {
          live = JSON.parse(event.data);
        } catch {
          return;
        }
        setPulse({ id: projectId, live });
        setInterrupted(false);
        setDetached(false);
        const mark = `${live == null ? void 0 : live.active}|${live == null ? void 0 : live.started_at}|${live == null ? void 0 : live.verdict}`;
        const runJustEnded = last !== null && last !== mark && !(live == null ? void 0 : live.active);
        last = mark;
        const handledReturn = returnReadyRef.current(projectId);
        if (handledReturn || runJustEnded) {
          needCatchUp = false;
          clearChangeTimer();
          if (!handledReturn) endedRef.current(projectId);
        } else if (needCatchUp) {
          needCatchUp = false;
          scheduleLocalChange();
        }
      });
      stream.addEventListener("changed", () => {
        if (disposed || stream !== source) return;
        scheduleLocalChange();
      });
      stream.onerror = () => {
        if (disposed || stream !== source) return;
        needCatchUp = true;
        setInterrupted(true);
        if (stream.readyState !== EventSource.CLOSED) return;
        close();
        retry = setTimeout(open, STREAM_RETRY_MS);
      };
    };
    const onVisibility = () => {
      if (disposed) return;
      if (document.hidden) {
        needCatchUp = true;
        setDetached(true);
        close();
      } else if (source === null) {
        needCatchUp = true;
        open();
      }
    };
    open();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      close();
    };
  }, [projectId]);
  if (pulse === null || pulse.id !== projectId) return { live: loaded, interrupted };
  if (interrupted || detached) {
    return { live: loaded !== null && pulseMs(loaded) >= pulseMs(pulse.live) ? loaded : pulse.live, interrupted };
  }
  return { live: pulse.live, interrupted };
}
function App() {
  var _a;
  const [tab, setTab] = d(startTab);
  const [tourOpen, setTourOpen] = d(false);
  const [dev, setDev] = usePref("dev", "true", "false");
  const [controlRoomOpen, setControlRoomOpen] = d(false);
  const [engineShowing, setEngineShowing] = d("live");
  const [projects, setProjects] = d(null);
  const [pickerSupported, setPickerSupported] = d(false);
  const [listError, setListError] = d(null);
  const [activeId, setActiveId] = d(null);
  const [loaded, setLoaded] = d(null);
  const [stateError, setStateError] = d(null);
  const [endedIn, setEndedIn] = d(null);
  const [wraps, setWraps] = d(null);
  const [wrapsError, setWrapsError] = d(null);
  const [kaizenWindow, setKaizenWindow] = d("7d");
  const [kaizen, setKaizen] = d(null);
  const [kaizenFailed, setKaizenFailed] = d(false);
  const [kaizenTry, setKaizenTry] = d(0);
  const activeRef = A(null);
  const stateSeq = A(0);
  const listSeq = A(0);
  const wrapsSeq = A(0);
  const latestProjectsLoad = A(null);
  const followUps = A(0);
  const refreshRef = A(null);
  const loadedRef = A(loaded);
  loadedRef.current = loaded;
  const projectsRef = A(projects);
  projectsRef.current = projects;
  const wrapsRef = A(wraps);
  wrapsRef.current = wraps;
  const knownProjectIds = A(null);
  const wrapsBlockedByMembership = A(false);
  const mutationsInFlight = A(0);
  const mutationOverlapped = A(false);
  const hubFollowUps = A(0);
  const lastHubFocusAt = A(0);
  const lastFocusRefreshAt = A(0);
  const lastReturnAt = A(0);
  const pendingForcedRefresh = A(null);
  const pendingReturn = A(null);
  const returnFallback = A(void 0);
  const clearPendingReturn = () => {
    pendingReturn.current = null;
    clearTimeout(returnFallback.current);
    returnFallback.current = void 0;
  };
  const runEnded = (id) => {
    refreshRef.current = { id, reloads: 0, stateRead: false };
    setEndedIn(id);
  };
  const pendingRefresh = () => {
    var _a2;
    return ((_a2 = refreshRef.current) == null ? void 0 : _a2.id) === activeRef.current ? refreshRef.current : null;
  };
  const settleRefresh = (refresh) => {
    if (refreshRef.current !== refresh || !refresh.stateRead || refresh.reloads > 0) return;
    refreshRef.current = null;
    setEndedIn(null);
  };
  const loadState = async (refresh = false) => {
    var _a2, _b;
    const id = activeRef.current;
    if (id === null) return;
    const effectiveRefresh = refresh || pendingForcedRefresh.current === id;
    if (effectiveRefresh) pendingForcedRefresh.current = id;
    const seq = ++stateSeq.current;
    const refreshing = pendingRefresh();
    try {
      const state2 = await api.getState(id, { refresh: effectiveRefresh });
      if (seq !== stateSeq.current) return;
      if (pendingForcedRefresh.current === id) pendingForcedRefresh.current = null;
      const before = loadedRef.current;
      const justEnded = (before == null ? void 0 : before.id) === id && ((_a2 = before.job) == null ? void 0 : _a2.status) === "running" && ((_b = state2.job) == null ? void 0 : _b.status) !== "running";
      setLoaded({ id, state: state2, job: state2.job });
      setStateError(null);
      if (justEnded) {
        runEnded(id);
        void reload();
      } else if (refreshing) {
        refreshing.stateRead = true;
        settleRefresh(refreshing);
      }
    } catch (err) {
      if (seq !== stateSeq.current) return;
      if (pendingForcedRefresh.current === id) pendingForcedRefresh.current = null;
      setStateError(problemText(err));
      if (err instanceof ApiError && err.status === 404) void loadProjects();
    }
  };
  const noteJob = (id, next) => {
    const on = (next == null ? void 0 : next.status) === "running" ? next : null;
    setProjects((prev) => prev && prev.map((project) => project.id === id ? { ...project, runningJobId: (on == null ? void 0 : on.jobId) ?? null, runningMode: (on == null ? void 0 : on.mode) ?? null } : project));
  };
  const select = (id) => {
    var _a2;
    if (id === null) setControlRoomOpen(false);
    if (id === activeRef.current) return;
    const left = loadedRef.current;
    const leftRunning = left !== null && left.id === activeRef.current && ((_a2 = left.job) == null ? void 0 : _a2.status) === "running";
    if (leftRunning) noteJob(left.id, left.job);
    activeRef.current = id;
    stateSeq.current++;
    followUps.current = 0;
    pendingForcedRefresh.current = null;
    clearPendingReturn();
    setActiveId(id);
    setLoaded(null);
    setStateError(null);
    void loadState();
    if (leftRunning) void loadProjects();
  };
  const showProjects = (next, { reloadWraps = true } = {}) => {
    listSeq.current++;
    const known2 = knownProjectIds.current;
    const prev = projectsRef.current;
    const prevIdle = prev === null ? null : new Set(prev.filter((project) => project.runningJobId === null).map((project) => project.id));
    const idleMembershipChanged = prevIdle !== null && (next.filter((project) => project.runningJobId === null).length !== prevIdle.size || next.some((project) => project.runningJobId === null && !prevIdle.has(project.id)));
    const discovered = known2 !== null && next.some((project) => !known2.has(project.id)) || wrapsMissingIdleProject(next, wrapsRef.current);
    const shouldReloadWraps = discovered || wrapsBlockedByMembership.current && idleMembershipChanged;
    knownProjectIds.current = new Set(next.map((project) => project.id));
    projectsRef.current = next;
    setProjects(next);
    if (shouldReloadWraps) {
      dropWraps();
      if (reloadWraps) loadWraps().catch(() => {
      });
    }
    if (activeRef.current !== null && !next.some((project) => project.id === activeRef.current)) select(null);
  };
  const fetchProjects = async (reloadWraps) => {
    const seq = ++listSeq.current;
    try {
      const reply = await api.listProjects();
      if (seq !== listSeq.current) return;
      setPickerSupported(reply.pickerSupported);
      setListError(reply.registryError ? "The saved project list could not be read, so this is the last known one." : null);
      showProjects(reply.projects, { reloadWraps });
    } catch (err) {
      if (seq === listSeq.current) setListError(problemText(err));
    }
  };
  const loadProjects = (reloadWraps = true) => {
    const task = fetchProjects(reloadWraps).finally(() => {
      if (latestProjectsLoad.current === task) latestProjectsLoad.current = null;
    });
    latestProjectsLoad.current = task;
    return task;
  };
  const loadWraps = async (retried = false) => {
    const seq = ++wrapsSeq.current;
    try {
      const reply = await api.getWraps();
      if (seq !== wrapsSeq.current) return;
      if (!reply.incomplete && projectsRef.current !== null && wrapsMissingIdleProject(projectsRef.current, reply)) {
        dropWraps();
        if (!retried) return loadWraps(true);
        wrapsBlockedByMembership.current = true;
        const problem = "The latest wrap leaves out a listed project.";
        setWrapsError(problem);
        throw new Error(problem);
      }
      wrapsBlockedByMembership.current = false;
      wrapsRef.current = reply;
      setWraps(reply);
      setWrapsError(null);
    } catch (err) {
      if (seq === wrapsSeq.current) setWrapsError(problemText(err));
      throw err;
    }
  };
  const refreshWraps = async () => {
    await loadProjects(false);
    while (latestProjectsLoad.current !== null) await latestProjectsLoad.current;
    return loadWraps();
  };
  const dropWraps = () => {
    wrapsSeq.current++;
    wrapsBlockedByMembership.current = false;
    wrapsRef.current = null;
    setWraps(null);
  };
  const reload = async (refresh = false) => {
    if (refresh) lastFocusRefreshAt.current = Date.now();
    followUps.current = 0;
    hubFollowUps.current = 0;
    const refreshing = pendingRefresh();
    if (refreshing) refreshing.reloads++;
    await Promise.all([loadProjects(), loadState(refresh), loadWraps().catch(() => {
    })]);
    if (!refreshing) return;
    refreshing.reloads--;
    settleRefresh(refreshing);
  };
  const reloadRef = A(reload);
  reloadRef.current = reload;
  const flushReturn = (id) => {
    if (!pendingReturn.current || pendingReturn.current.id !== id) return false;
    const { refresh } = pendingReturn.current;
    clearPendingReturn();
    if (id === activeRef.current) void reloadRef.current(refresh);
    return true;
  };
  const flushReturnRef = A(flushReturn);
  flushReturnRef.current = flushReturn;
  h(() => {
    void loadProjects();
    loadWraps().catch(() => {
    });
  }, []);
  h(() => {
    let wasHidden = document.hidden;
    const scheduleReturn = () => {
      const id = activeRef.current;
      const now = Date.now();
      lastReturnAt.current = now;
      if (id === null) {
        void reloadRef.current(false);
        return;
      }
      const refresh = now - lastFocusRefreshAt.current >= FOCUS_REFRESH_MS;
      clearPendingReturn();
      pendingReturn.current = { id, refresh };
      returnFallback.current = setTimeout(() => {
        flushReturnRef.current(id);
      }, LOCAL_CHANGE_DEBOUNCE_MS);
    };
    const onFocus = () => {
      if (document.hidden) return;
      if (wasHidden) {
        wasHidden = false;
        scheduleReturn();
        return;
      }
      const now = Date.now();
      if (now - lastReturnAt.current < RETURN_FOCUS_DEDUPE_MS) return;
      if (activeRef.current === null) {
        if (now - lastHubFocusAt.current >= FOCUS_REFRESH_MS) {
          lastHubFocusAt.current = now;
          void reloadRef.current(false);
        }
        return;
      }
      if (now - lastFocusRefreshAt.current >= FOCUS_REFRESH_MS) {
        lastFocusRefreshAt.current = now;
        void reloadRef.current(true);
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        wasHidden = true;
        clearPendingReturn();
        return;
      }
      if (!wasHidden) return;
      wasHidden = false;
      scheduleReturn();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      clearPendingReturn();
    };
  }, []);
  const current = loaded !== null && loaded.id === activeId ? loaded : null;
  const state = (current == null ? void 0 : current.state) ?? null;
  const job = (current == null ? void 0 : current.job) ?? null;
  const running = (job == null ? void 0 : job.status) === "running";
  h(() => {
    if (!state || !stillChecking(state) || followUps.current >= MAX_FOLLOW_UPS) return void 0;
    const timer = setTimeout(() => {
      followUps.current++;
      void loadState();
    }, FOLLOW_UP_MS);
    return () => clearTimeout(timer);
  }, [state]);
  h(() => {
    if (activeId !== null || projects === null || document.hidden || hubFollowUps.current >= MAX_FOLLOW_UPS) return void 0;
    if (!projects.some((project) => project.githubStatus === "loading" || project.githubRefreshing)) return void 0;
    const timer = setTimeout(() => {
      if (document.hidden) return;
      hubFollowUps.current++;
      void loadProjects();
    }, FOLLOW_UP_MS);
    return () => clearTimeout(timer);
  }, [activeId, projects]);
  const onJob = (id, next) => {
    if (id === activeRef.current) stateSeq.current++;
    setLoaded((prev) => (prev == null ? void 0 : prev.id) === id ? { ...prev, job: next } : prev);
    noteJob(id, next);
    void loadProjects();
  };
  h(() => {
    if (activeId === null || !running) return void 0;
    let stopped = false;
    let timer;
    const poll = async () => {
      try {
        const { job: next } = await api.getJob(activeId);
        if (stopped) return;
        setLoaded((prev) => (prev == null ? void 0 : prev.id) === activeId ? { ...prev, job: next } : prev);
        if ((next == null ? void 0 : next.status) !== "running") {
          runEnded(activeId);
          noteJob(activeId, next);
          void reload();
          return;
        }
      } catch (err) {
        if (stopped) return;
        if (err instanceof ApiError && err.status === 404) void loadProjects();
      }
      timer = setTimeout(poll, JOB_POLL_MS);
    };
    timer = setTimeout(poll, JOB_POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [activeId, running]);
  const othersRunning = (projects == null ? void 0 : projects.some((project) => (project.runningJobId !== null || project.liveActive === true) && project.id !== activeId)) ?? false;
  h(() => {
    if (!othersRunning) return void 0;
    const timer = setInterval(() => {
      if (!document.hidden) void loadProjects();
    }, OTHER_JOBS_POLL_MS);
    return () => clearInterval(timer);
  }, [othersRunning]);
  const onRunEnded = (id) => {
    if (id !== activeRef.current) return;
    void reload(false);
  };
  const onLocalChanged = (id) => {
    if (id !== activeRef.current) return;
    void reload(false);
  };
  const onReturnReady = (id) => flushReturn(id);
  const { live, interrupted } = useLivePulse(activeId, (state == null ? void 0 : state.liveState) ?? null, onRunEnded, onLocalChanged, onReturnReady);
  h(() => {
    if (tab !== "health" || activeId === null || state === null) return void 0;
    let stopped = false;
    setKaizenFailed(false);
    api.getKaizen(activeId, kaizenWindow).then(
      ({ kaizen: report }) => {
        if (!stopped) setKaizen({ id: activeId, report });
      },
      () => {
        if (!stopped) setKaizenFailed(true);
      }
    );
    return () => {
      stopped = true;
    };
  }, [tab, activeId, state, kaizenWindow, kaizenTry]);
  const kaizenReport = (kaizen == null ? void 0 : kaizen.id) === activeId && kaizen.report.window === kaizenWindow ? kaizen.report : ((_a = state == null ? void 0 : state.kaizen) == null ? void 0 : _a.window) === kaizenWindow ? state.kaizen : null;
  const mutate = async (send2, apply) => {
    if (mutationsInFlight.current > 0) mutationOverlapped.current = true;
    mutationsInFlight.current++;
    try {
      const reply = await send2();
      if (mutationsInFlight.current === 1 && !mutationOverlapped.current) apply(reply);
    } finally {
      mutationsInFlight.current--;
      if (mutationsInFlight.current === 0 && mutationOverlapped.current) {
        mutationOverlapped.current = false;
        void loadProjects();
      }
    }
  };
  const addProject = async (path) => {
    dropWraps();
    try {
      await mutate(() => api.addProject(path), (reply) => {
        showProjects(reply.projects);
        select(reply.project.id);
      });
    } finally {
      dropWraps();
      loadWraps().catch(() => {
      });
    }
  };
  const browseFolder = async () => (await api.browseFolder()).path ?? null;
  const removeProject = async (id) => {
    await mutate(() => api.removeProject(id), (reply) => showProjects(reply.projects));
    loadWraps().catch(() => {
    });
  };
  const onCyclesSaved = (id, cycles, cyclesVersion) => {
    if (id !== activeRef.current) return;
    setLoaded((prev) => (prev == null ? void 0 : prev.id) === id ? { ...prev, state: { ...prev.state, cycles, cyclesVersion } } : prev);
    void loadState();
  };
  const withBoard = (list2) => current === null ? list2 : list2.map((project) => {
    if (project.id !== current.id) return project;
    const { project: detail, boardSummary, github, playback, staleNeedsEyeCount, dismissedCount, dismissedSettingsStatus } = current.state;
    return {
      ...project,
      needsEyeCount: boardSummary.needsEyeCount,
      readyCount: boardSummary.readyCount,
      activeCount: boardSummary.activeCount,
      openPrCount: boardSummary.openPrCount,
      staleNeedsEyeCount,
      dismissedCount,
      dirtyCount: detail.dirtyCount,
      statusOk: detail.statusOk,
      queuedCount: detail.queuedCount,
      githubStatus: github.status,
      githubRefreshing: github.refreshing,
      runsStatus: (playback == null ? void 0 : playback.runsStatus) ?? project.runsStatus,
      dismissedSettingsStatus: dismissedSettingsStatus ?? project.dismissedSettingsStatus,
      liveActive: (live == null ? void 0 : live.active) === true && !live.stale,
      runningJobId: running && job ? job.jobId : null,
      runningMode: running && job ? job.mode : null
    };
  });
  const railProjects = projects && withBoard(projects);
  const openHub = () => {
    if (tab === "guide") setTab("board");
    hubFollowUps.current = 0;
    if (current) {
      listSeq.current++;
      setProjects((prev) => prev && withBoard(prev));
    }
    select(null);
    void loadProjects();
    loadWraps().catch(() => {
    });
  };
  const openProject = (id) => {
    if (tab === "guide") setTab("board");
    select(id);
  };
  const selectTab = (next) => {
    if (next === "guide") setControlRoomOpen(false);
    setTab(next);
  };
  const toggleDev = () => {
    if (dev) setControlRoomOpen(false);
    setDev(!dev);
  };
  const startTour = () => setTourOpen(true);
  const view = () => {
    if (tab === "guide") return /* @__PURE__ */ u(GuideView, { onStartTour: startTour });
    if (projects !== null && activeId === null) {
      return /* @__PURE__ */ u(
        HubView,
        {
          projects,
          wraps,
          wrapsError,
          onRefreshWraps: refreshWraps,
          onOpenProject: openProject,
          onAddProject: addProject,
          onRemoveProject: removeProject,
          onBrowseFolder: pickerSupported ? browseFolder : void 0
        }
      );
    }
    if (!current || !state) {
      return stateError || listError ? /* @__PURE__ */ u("div", { class: "note err stack", role: "alert", children: [
        /* @__PURE__ */ u("p", { children: stateError ?? listError }),
        /* @__PURE__ */ u("div", { children: /* @__PURE__ */ u("button", { type: "button", class: "btn", onClick: () => void reload(), children: "Try again" }) })
      ] }) : /* @__PURE__ */ u("div", { class: "empty", role: "status", children: "Loading…" });
    }
    const { id } = current;
    switch (tab) {
      case "engine":
        return /* @__PURE__ */ u(LiveEngineView, { projectId: id, live, interrupted, playback: state.playback, onShowing: setEngineShowing });
      case "workbooks":
        return /* @__PURE__ */ u(WhitepaperView, { projectId: id, project: state.project });
      case "health":
        return /* @__PURE__ */ u(
          HealthView,
          {
            window: kaizenWindow,
            onWindow: setKaizenWindow,
            report: kaizenReport,
            failed: kaizenFailed,
            onRetry: () => setKaizenTry((n) => n + 1),
            advisory: state.kaizenAdvisory,
            ghosts: state.ghosts,
            doctor: state.doctor
          }
        );
      case "setup":
        return /* @__PURE__ */ u(SetupView, { current, onRemoveProject: removeProject, onChanged: reload }, id);
      default:
        return /* @__PURE__ */ u(
          BoardView,
          {
            projectId: id,
            state,
            stateError,
            live,
            job,
            jobRefreshing: endedIn === id,
            onRefresh: () => reload(true),
            onOpenTab: selectTab,
            onDismissChanged: () => reload(false),
            onCyclesSaved
          },
          id
        );
    }
  };
  const notice = activeId === null ? projects !== null ? listError : null : state ? stateError ?? listError : null;
  return /* @__PURE__ */ u(S, { children: [
    /* @__PURE__ */ u(
      Shell,
      {
        projects: railProjects,
        activeProjectId: activeId,
        tab,
        onSelectTab: selectTab,
        onSelectProject: openProject,
        onOpenHub: openHub,
        onStartTour: startTour,
        dev,
        onToggleDev: toggleDev,
        controlRoomOpen,
        onOpenControlRoom: () => setControlRoomOpen(true),
        inspector: current && tab !== "guide" ? /* @__PURE__ */ u(InspectorPanel, { tab, state: current.state, job, live, interrupted, showing: engineShowing }, current.id) : void 0,
        children: [
          notice && /* @__PURE__ */ u("p", { class: "note warn block", role: "status", children: [
            notice,
            " What you see may be out of date."
          ] }),
          view()
        ]
      }
    ),
    dev && controlRoomOpen && current && tab !== "guide" && /* @__PURE__ */ u(
      ControlRoomDrawer,
      {
        projectId: current.id,
        state: current.state,
        live,
        job,
        jobRefreshing: endedIn === current.id,
        onJob,
        onChanged: reload,
        onClose: () => setControlRoomOpen(false)
      },
      current.id
    ),
    /* @__PURE__ */ u(SpotlightTour, { open: tourOpen, onClose: () => setTourOpen(false) })
  ] });
}
const root = document.getElementById("app");
if (root) R(/* @__PURE__ */ u(App, {}), root);
