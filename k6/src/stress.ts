/**
 * Stress test: where and how does EventHub degrade when the usual traffic is exceeded step by step?
 * The three nominal flows are multiplied plateau after plateau (STRESS_MULTIPLIERS, default x1, x2, x4, x6, x8).
 * Each plateau has its own thresholds (tag `stage`): read the summary looking for the first plateau that fails.
 * A failing threshold is the expected outcome here, not a broken test.
 */
import type { Options } from "k6/options";
import { NOMINAL_RATE } from "./lib/config.ts";
import { browseCatalogue, browsePages, memberSession, prepareTestData } from "./lib/journeys.ts";
import type { TestData } from "./lib/journeys.ts";
import { rampingArrival } from "./lib/scenarios.ts";
import { SLO } from "./lib/slo.ts";
import { RAMP_LABEL, perStageThresholds, tagCurrentStage } from "./lib/stages.ts";
import type { LabeledStage } from "./lib/stages.ts";

const MULTIPLIERS = (__ENV.STRESS_MULTIPLIERS ?? "1,2,4,6,8").split(",").map(Number);
const RAMP = "30s";
const HOLD = __ENV.STRESS_HOLD ?? "1m30s";

function stressStages(nominalRate: number): LabeledStage[] {
  const stages: LabeledStage[] = MULTIPLIERS.flatMap((multiplier) => [
    { target: nominalRate * multiplier, duration: RAMP, label: RAMP_LABEL },
    { target: nominalRate * multiplier, duration: HOLD, label: `x${multiplier}` },
  ]);
  stages.push({ target: 0, duration: RAMP, label: RAMP_LABEL });
  return stages;
}

const STAGES = {
  catalogue: stressStages(NOMINAL_RATE.catalogue),
  pages: stressStages(NOMINAL_RATE.pages),
  members: stressStages(NOMINAL_RATE.logins),
};

export const options: Options = {
  scenarios: {
    catalogue: rampingArrival("catalogue", STAGES.catalogue, { preAllocatedVUs: 20, maxVUs: 300 }),
    pages: rampingArrival("pages", STAGES.pages, { preAllocatedVUs: 20, maxVUs: 300 }),
    members: rampingArrival("members", STAGES.members, { preAllocatedVUs: 10, maxVUs: 200 }),
  },
  thresholds: {
    ...perStageThresholds("scenario:catalogue", STAGES.catalogue, SLO.apiReadP95Ms, SLO.maxErrorRate),
    ...perStageThresholds("scenario:pages", STAGES.pages, SLO.pageP95Ms, SLO.maxErrorRate),
    ...perStageThresholds("endpoint:login", STAGES.members, SLO.loginP95Ms, SLO.maxErrorRate),
    checks: [`rate>${SLO.minChecksRate}`],
  },
};

export function setup(): TestData {
  return prepareTestData({ needsLogin: true });
}

export function catalogue(data: TestData): void {
  tagCurrentStage(STAGES.catalogue);
  browseCatalogue(data);
}

export function pages(data: TestData): void {
  tagCurrentStage(STAGES.pages);
  browsePages(data);
}

export function members(): void {
  tagCurrentStage(STAGES.members);
  memberSession();
}
