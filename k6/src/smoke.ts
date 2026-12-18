/**
 * Smoke test: do the scripts and the application work? 2 VUs for 30 s, every journey, SLO thresholds.
 * To run before any other test, and on every change of the scripts.
 */
import { sleep } from "k6";
import type { Options } from "k6/options";
import { browseCatalogue, browsePages, memberSession, prepareTestData } from "./lib/journeys.ts";
import type { TestData } from "./lib/journeys.ts";
import { Endpoint, sloThresholds } from "./lib/slo.ts";

export const options: Options = {
  scenarios: {
    smoke: { executor: "constant-vus", vus: 2, duration: "30s" },
  },
  thresholds: sloThresholds(Object.values(Endpoint)),
};

export function setup(): TestData {
  return prepareTestData({ needsLogin: true });
}

export default function (data: TestData): void {
  browseCatalogue(data);
  browsePages(data);
  memberSession();
  sleep(1);
}
