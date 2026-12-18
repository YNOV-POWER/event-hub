/**
 * Spike test: a connection peak (e.g. registrations open at 10:00). Can EventHub absorb it, and does it recover?
 * Logins jump from their nominal rate to SPIKE_LOGIN_RATE (default 20/s) in 10 s, hold 1 min, then fall back.
 * Catalogue and pages stay at their nominal rate the whole time, to see whether visitors suffer from the peak.
 * Every flow is tagged with the same timeline: baseline, spike, recovery.
 */
import type { Options } from "k6/options";
import { NOMINAL_RATE } from "./lib/config.ts";
import { browseCatalogue, browsePages, memberSession, prepareTestData } from "./lib/journeys.ts";
import type { TestData } from "./lib/journeys.ts";
import { constantArrival, rampingArrival } from "./lib/scenarios.ts";
import { SLO } from "./lib/slo.ts";
import { RAMP_LABEL, durationMs, perStageThresholds, tagCurrentStage } from "./lib/stages.ts";
import type { LabeledStage } from "./lib/stages.ts";

const SPIKE_RATE = Number(__ENV.SPIKE_LOGIN_RATE ?? 20);

const TIMELINE: LabeledStage[] = [
  { target: NOMINAL_RATE.logins, duration: "10s", label: RAMP_LABEL },
  { target: NOMINAL_RATE.logins, duration: "1m", label: "baseline" },
  { target: SPIKE_RATE, duration: "10s", label: RAMP_LABEL },
  { target: SPIKE_RATE, duration: "1m", label: "spike" },
  { target: NOMINAL_RATE.logins, duration: "10s", label: RAMP_LABEL },
  { target: NOMINAL_RATE.logins, duration: "2m", label: "recovery" },
];

const TOTAL_DURATION = `${TIMELINE.reduce((total, stage) => total + durationMs(stage.duration), 0)}ms`;

export const options: Options = {
  scenarios: {
    members: rampingArrival("members", TIMELINE, { preAllocatedVUs: 20, maxVUs: 400 }),
    catalogue: constantArrival("catalogue", NOMINAL_RATE.catalogue, TOTAL_DURATION, {
      preAllocatedVUs: 10,
      maxVUs: 100,
    }),
    pages: constantArrival("pages", NOMINAL_RATE.pages, TOTAL_DURATION, { preAllocatedVUs: 10, maxVUs: 100 }),
  },
  thresholds: {
    ...perStageThresholds("endpoint:login", TIMELINE, SLO.loginP95Ms, SLO.maxErrorRate),
    ...perStageThresholds("scenario:catalogue", TIMELINE, SLO.apiReadP95Ms, SLO.maxErrorRate),
    ...perStageThresholds("scenario:pages", TIMELINE, SLO.pageP95Ms, SLO.maxErrorRate),
    checks: [`rate>${SLO.minChecksRate}`],
  },
};

export function setup(): TestData {
  return prepareTestData({ needsLogin: true });
}

export function members(): void {
  tagCurrentStage(TIMELINE);
  memberSession();
}

export function catalogue(data: TestData): void {
  tagCurrentStage(TIMELINE);
  browseCatalogue(data);
}

export function pages(data: TestData): void {
  tagCurrentStage(TIMELINE);
  browsePages(data);
}
