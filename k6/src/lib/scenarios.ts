import type { ConstantArrivalRateScenario, RampingArrivalRateScenario } from "k6/options";
import type { LabeledStage } from "./stages.ts";
import { toK6Stages } from "./stages.ts";

/**
 * Open model (arrival rate): iterations start at the planned rate whatever the response times, like the public of a
 * ticket office. No `sleep`: the rate drives the load. `maxVUs` caps the VUs created on the fly; when it is reached,
 * k6 counts `dropped_iterations` instead of slowing down silently.
 */
export function rampingArrival(
  exec: string,
  stages: readonly LabeledStage[],
  { preAllocatedVUs, maxVUs, startTime }: { preAllocatedVUs: number; maxVUs: number; startTime?: string },
): RampingArrivalRateScenario {
  return {
    executor: "ramping-arrival-rate",
    exec,
    startRate: 0,
    timeUnit: "1s",
    preAllocatedVUs,
    maxVUs,
    stages: toK6Stages(stages),
    ...(startTime !== undefined ? { startTime } : {}),
  };
}

export function constantArrival(
  exec: string,
  rate: number,
  duration: string,
  { preAllocatedVUs, maxVUs }: { preAllocatedVUs: number; maxVUs: number },
): ConstantArrivalRateScenario {
  return { executor: "constant-arrival-rate", exec, rate, timeUnit: "1s", duration, preAllocatedVUs, maxVUs };
}
