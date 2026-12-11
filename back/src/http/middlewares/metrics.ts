import type { RequestHandler } from "express";

export const PROMETHEUS_CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8";

const LATENCY_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500] as const;
const UUID_SEGMENT = /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi;

interface CounterEntry {
  method: string;
  route: string;
  statusClass: string;
  count: number;
}

interface HistogramEntry {
  method: string;
  route: string;
  buckets: number[];
  sumMs: number;
  count: number;
}

/** Replaces UUID path segments with `:id` so metric labels stay low-cardinality. */
export function normalizeMetricRoute(originalUrl: string): string {
  const pathOnly = originalUrl.split("?")[0] ?? originalUrl;
  const trimmed = pathOnly.length > 1 ? pathOnly.replace(/\/+$/, "") : pathOnly;
  return trimmed.replaceAll(UUID_SEGMENT, "/:id");
}

function escapeLabel(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll('"', '\\"');
}

/**
 * In-memory Prometheus metrics collector (US30 / SCRUM-75).
 * Kept per app instance so integration tests remain isolated and deterministic.
 */
export class MetricsRegistry {
  private readonly requests = new Map<string, CounterEntry>();
  private readonly durations = new Map<string, HistogramEntry>();

  recordRequest(method: string, route: string, statusCode: number, durationMs: number): void {
    const statusClass = `${Math.floor(statusCode / 100)}xx`;
    const counterKey = `${method}|${route}|${statusClass}`;
    const existingCounter = this.requests.get(counterKey);
    if (existingCounter !== undefined) {
      existingCounter.count += 1;
    } else {
      this.requests.set(counterKey, { method, route, statusClass, count: 1 });
    }

    const histKey = `${method}|${route}`;
    let hist = this.durations.get(histKey);
    if (hist === undefined) {
      hist = {
        method,
        route,
        buckets: LATENCY_BUCKETS_MS.map(() => 0),
        sumMs: 0,
        count: 0,
      };
      this.durations.set(histKey, hist);
    }
    hist.count += 1;
    hist.sumMs += durationMs;
    for (let i = 0; i < LATENCY_BUCKETS_MS.length; i += 1) {
      if (durationMs <= LATENCY_BUCKETS_MS[i]!) {
        hist.buckets[i] = (hist.buckets[i] ?? 0) + 1;
      }
    }
  }

  renderPrometheus(): string {
    const lines: string[] = [];

    lines.push("# HELP http_requests_total Total number of HTTP requests handled by the API.");
    lines.push("# TYPE http_requests_total counter");
    const sortedCounters = [...this.requests.values()].sort(
      (a, b) =>
        a.route.localeCompare(b.route) ||
        a.method.localeCompare(b.method) ||
        a.statusClass.localeCompare(b.statusClass),
    );
    for (const entry of sortedCounters) {
      lines.push(
        `http_requests_total{method="${escapeLabel(entry.method)}",route="${escapeLabel(entry.route)}",status_class="${escapeLabel(entry.statusClass)}"} ${entry.count}`,
      );
    }

    lines.push("# HELP http_request_duration_ms HTTP request latency distribution in milliseconds.");
    lines.push("# TYPE http_request_duration_ms histogram");
    const sortedHistograms = [...this.durations.values()].sort(
      (a, b) => a.route.localeCompare(b.route) || a.method.localeCompare(b.method),
    );
    for (const entry of sortedHistograms) {
      const baseLabels = `method="${escapeLabel(entry.method)}",route="${escapeLabel(entry.route)}"`;
      for (let i = 0; i < LATENCY_BUCKETS_MS.length; i += 1) {
        lines.push(`http_request_duration_ms_bucket{${baseLabels},le="${LATENCY_BUCKETS_MS[i]}"} ${entry.buckets[i]}`);
      }
      lines.push(`http_request_duration_ms_bucket{${baseLabels},le="+Inf"} ${entry.count}`);
      lines.push(`http_request_duration_ms_sum{${baseLabels}} ${Number(entry.sumMs.toFixed(3))}`);
      lines.push(`http_request_duration_ms_count{${baseLabels}} ${entry.count}`);
    }

    lines.push("# HELP process_uptime_seconds Process uptime in seconds.");
    lines.push("# TYPE process_uptime_seconds gauge");
    lines.push(`process_uptime_seconds ${Math.floor(process.uptime())}`);

    lines.push("# HELP process_resident_memory_bytes Resident set size memory in bytes.");
    lines.push("# TYPE process_resident_memory_bytes gauge");
    lines.push(`process_resident_memory_bytes ${process.memoryUsage().rss}`);

    return `${lines.join("\n")}\n`;
  }
}

export function createMetricsMiddleware(registry: MetricsRegistry): RequestHandler {
  return (req, res, next) => {
    const startNs = process.hrtime.bigint();
    res.on("finish", () => {
      const elapsedNs = process.hrtime.bigint() - startNs;
      const durationMs = Number((elapsedNs * 100n) / 1_000_000n) / 100;
      const route = normalizeMetricRoute(req.originalUrl);
      registry.recordRequest(req.method, route, res.statusCode, durationMs);
    });
    next();
  };
}
