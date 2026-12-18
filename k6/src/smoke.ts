import { check, sleep } from 'k6';
import http from 'k6/http';
import type { Options } from 'k6/options';
import { BASE_URL, buildHeaders, HEALTH_URL } from './lib/auth.ts';

export const options: Options = {
  vus: 5,
  duration: '30s',
  thresholds: {
    http_req_failed: [{ threshold: 'rate<0.01', abortOnFail: true }],
    checks: ['rate>0.99'],
    'http_req_duration{endpoint:list}': ['p(95)<500'],
  },
};

export function setup(): void {
  const health = http.get(HEALTH_URL, {
    headers: buildHeaders(),
    tags: { endpoint: 'health' },
  });
  if (health.status !== 200) {
    throw new Error(`Healthcheck failed before smoke test: HTTP ${health.status}`);
  }
}

export default function (): void {
  const res = http.get(`${BASE_URL}/events?pageSize=20`, {
    headers: buildHeaders(),
    tags: { endpoint: 'list' },
  });

  check(res, {
    'statut 200': (r) => r.status === 200,
    'liste non vide': (r) => {
      const items = r.json('data');
      return Array.isArray(items) && items.length > 0;
    },
  });

  sleep(1);
}
