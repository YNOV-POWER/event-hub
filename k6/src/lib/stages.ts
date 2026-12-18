import exec from "k6/execution";
import type { Stage, Threshold } from "k6/options";

/**
 * A stage of an arrival-rate scenario with a label. The label is set as the `stage` tag on every metric emitted
 * during that stage, so that thresholds (and the end-of-test summary) can be read stage by stage instead of being
 * averaged over the whole test.
 */
export interface LabeledStage extends Stage {
  label: string;
}

/** Label of transition stages (ramps): never given a threshold, since their load is not stable. */
export const RAMP_LABEL = "ramp";

const DURATION_PART = /(\d+(?:\.\d+)?)(ms|s|m|h)/g;
const UNIT_MS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };

/** Parses a k6 duration such as `30s`, `2m` or `1m30s` into milliseconds. */
export function durationMs(duration: string): number {
  let total = 0;
  for (const [, amount, unit] of duration.matchAll(DURATION_PART)) {
    total += Number(amount) * (UNIT_MS[unit ?? ""] ?? 0);
  }
  if (total === 0) {
    throw new Error(`Unsupported duration: "${duration}"`);
  }
  return total;
}

/** k6 stages without the labels. */
export function toK6Stages(stages: readonly LabeledStage[]): Stage[] {
  return stages.map(({ duration, target }) => ({ duration, target }));
}

/** Plateaus: labeled stages other than ramps, without duplicates. */
export function plateauLabels(stages: readonly LabeledStage[]): string[] {
  return [...new Set(stages.map((stage) => stage.label).filter((label) => label !== RAMP_LABEL))];
}

/**
 * Sets the `stage` tag of the current VU from the time elapsed since its scenario started.
 * To call at the beginning of each iteration of a scenario that uses `stages`.
 */
export function tagCurrentStage(stages: readonly LabeledStage[]): void {
  const elapsed = Date.now() - exec.scenario.startTime;
  let stageEnd = 0;
  let label = stages.at(-1)?.label ?? RAMP_LABEL;
  for (const stage of stages) {
    stageEnd += durationMs(stage.duration);
    if (elapsed < stageEnd) {
      label = stage.label;
      break;
    }
  }
  exec.vu.metrics.tags["stage"] = label;
}

/**
 * Per-plateau thresholds for a subset of requests (`selector`, e.g. `scenario:catalogue` or `endpoint:login`):
 * p95 latency and error rate. They make the summary show, plateau by plateau, whether the SLO still holds: a stress
 * test is read by looking for the plateau where they give way.
 */
export function perStageThresholds(
  selector: string,
  stages: readonly LabeledStage[],
  p95BudgetMs: number,
  maxErrorRate: number,
  { abortOnErrors = false }: { abortOnErrors?: boolean } = {},
): Record<string, Threshold[]> {
  const thresholds: Record<string, Threshold[]> = {};
  for (const label of plateauLabels(stages)) {
    thresholds[`http_req_duration{${selector},stage:${label}}`] = [`p(95)<${p95BudgetMs}`];
    thresholds[`http_req_failed{${selector},stage:${label}}`] = [
      abortOnErrors ? { threshold: `rate<${maxErrorRate}`, abortOnFail: true } : `rate<${maxErrorRate}`,
    ];
  }
  return thresholds;
}

/**
 * Stepped ramp for a breakpoint test: `step` more iterations per second at each step, each step made of a short
 * ramp then a plateau labeled with its rate (`r20` = 20 iterations/s).
 */
export function steppedRamp(maxRate: number, step: number, rampDuration: string, holdDuration: string): LabeledStage[] {
  const stages: LabeledStage[] = [];
  for (let rate = step; rate <= maxRate; rate += step) {
    stages.push({ target: rate, duration: rampDuration, label: RAMP_LABEL });
    stages.push({ target: rate, duration: holdDuration, label: `r${rate}` });
  }
  return stages;
}
