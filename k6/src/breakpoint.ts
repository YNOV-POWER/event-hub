/**
 * Breakpoint test: what is the maximum capacity of one flow? The arrival rate rises step by step (5 s ramp, 25 s
 * plateau) until the flow breaks. BREAKPOINT_TARGET picks the flow: catalogue (default), login or pages.
 *
 * Two points are read in the summary, plateau by plateau (tag `stage`, `r20` = 20 iterations/s):
 * - capacity under SLO: the last plateau whose p95 still meets the SLO;
 * - breaking point: the plateau where more than 5 % of requests fail. The test aborts there (abortOnFail), or when
 *   k6 can no longer start the planned iterations (`dropped_iterations`), or at BREAKPOINT_MAX if nothing broke.
 */
import type { Options } from "k6/options";
import { browseCatalogue, browsePages, memberSession, prepareTestData } from "./lib/journeys.ts";
import type { TestData } from "./lib/journeys.ts";
import { rampingArrival } from "./lib/scenarios.ts";
import { SLO } from "./lib/slo.ts";
import { perStageThresholds, steppedRamp, tagCurrentStage } from "./lib/stages.ts";

/** Above this error rate the flow is considered broken (stricter than nothing, looser than the 1 % SLO). */
const BREAKING_ERROR_RATE = 0.05;

interface BreakpointTarget {
  exec: "catalogue" | "members" | "pages";
  /** Requests measured against the SLO: the whole scenario, or only the login of a member session. */
  selector: string;
  p95BudgetMs: number;
  defaultStep: number;
  defaultMax: number;
  /** VUs created before the test: creating them on the fly under load drops iterations (generator artefact). */
  preAllocatedVUs: number;
  maxVUs: number;
}

const TARGETS = {
  catalogue: {
    exec: "catalogue",
    selector: "scenario:breakpoint",
    p95BudgetMs: SLO.apiReadP95Ms,
    defaultStep: 50,
    defaultMax: 1000,
    preAllocatedVUs: 200,
    maxVUs: 1000,
  },
  login: {
    exec: "members",
    selector: "endpoint:login",
    p95BudgetMs: SLO.loginP95Ms,
    defaultStep: 2,
    defaultMax: 40,
    preAllocatedVUs: 100,
    maxVUs: 400,
  },
  pages: {
    exec: "pages",
    selector: "scenario:breakpoint",
    p95BudgetMs: SLO.pageP95Ms,
    defaultStep: 5,
    defaultMax: 100,
    preAllocatedVUs: 100,
    maxVUs: 400,
  },
} satisfies Record<string, BreakpointTarget>;

type TargetName = keyof typeof TARGETS;

function isTargetName(value: string): value is TargetName {
  return Object.prototype.hasOwnProperty.call(TARGETS, value);
}

const targetName = __ENV.BREAKPOINT_TARGET ?? "catalogue";
if (!isTargetName(targetName)) {
  throw new Error(`BREAKPOINT_TARGET must be one of ${Object.keys(TARGETS).join(", ")}; got "${targetName}".`);
}
const target: BreakpointTarget = TARGETS[targetName];

const STAGES = steppedRamp(
  Number(__ENV.BREAKPOINT_MAX ?? target.defaultMax),
  Number(__ENV.BREAKPOINT_STEP ?? target.defaultStep),
  "5s",
  "25s",
);

export const options: Options = {
  scenarios: {
    breakpoint: rampingArrival(target.exec, STAGES, {
      preAllocatedVUs: target.preAllocatedVUs,
      maxVUs: target.maxVUs,
    }),
  },
  thresholds: {
    ...perStageThresholds(target.selector, STAGES, target.p95BudgetMs, BREAKING_ERROR_RATE, { abortOnErrors: true }),
    // Once maxVUs is reached, every planned iteration that cannot start is dropped: thousands within seconds when the
    // system is saturated. A few dozen can also come from a short pause (GC) and are not a breaking point.
    dropped_iterations: [{ threshold: "count<1000", abortOnFail: true }],
  },
};

export function setup(): TestData {
  return prepareTestData({ needsLogin: target.exec === "members" });
}

export function catalogue(data: TestData): void {
  tagCurrentStage(STAGES);
  browseCatalogue(data);
}

export function pages(data: TestData): void {
  tagCurrentStage(STAGES);
  browsePages(data);
}

export function members(): void {
  tagCurrentStage(STAGES);
  memberSession();
}
