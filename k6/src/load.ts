/**
 * Load test: are the SLO met under the usual traffic?
 * Catalogue (API), pages (front) and member sessions at their nominal rate (NOMINAL_RATE in lib/config.ts):
 * 1 min ramp (warm-up, no cold-start peak), then a plateau of LOAD_DURATION (default 5m).
 */
import type { Options } from "k6/options";
import { NOMINAL_RATE } from "./lib/config.ts";
import { browseCatalogue, browsePages, memberSession, prepareTestData } from "./lib/journeys.ts";
import type { TestData } from "./lib/journeys.ts";
import { rampingArrival } from "./lib/scenarios.ts";
import { Endpoint, sloThresholds } from "./lib/slo.ts";
import { RAMP_LABEL, tagCurrentStage } from "./lib/stages.ts";
import type { LabeledStage } from "./lib/stages.ts";

const PLATEAU = __ENV.LOAD_DURATION ?? "5m";

function nominalStages(rate: number): LabeledStage[] {
  return [
    { target: rate, duration: "1m", label: RAMP_LABEL },
    { target: rate, duration: PLATEAU, label: "nominal" },
  ];
}

const STAGES = {
  catalogue: nominalStages(NOMINAL_RATE.catalogue),
  pages: nominalStages(NOMINAL_RATE.pages),
  members: nominalStages(NOMINAL_RATE.logins),
};

export const options: Options = {
  scenarios: {
    catalogue: rampingArrival("catalogue", STAGES.catalogue, { preAllocatedVUs: 10, maxVUs: 100 }),
    pages: rampingArrival("pages", STAGES.pages, { preAllocatedVUs: 10, maxVUs: 100 }),
    members: rampingArrival("members", STAGES.members, { preAllocatedVUs: 5, maxVUs: 50 }),
  },
  thresholds: {
    ...sloThresholds(Object.values(Endpoint)),
    // Every planned iteration must start: otherwise the target rate was not actually applied.
    dropped_iterations: ["count<1"],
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
