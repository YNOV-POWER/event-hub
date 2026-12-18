import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Rate, Trend } from 'k6/metrics';
import type { Options } from 'k6/options';
import {
  BASE_URL,
  buildHeaders,
  cancelCampaignEvent,
  createAndPublishCampaignEvent,
  HEALTH_URL,
  jsonParams,
  LOAD_USER_PASSWORD,
  login,
  type LoadUser,
} from './lib/auth.ts';

const users = new SharedArray<LoadUser>('users', () =>
  JSON.parse(open('../data/users.json')) as LoadUser[],
);

const registerDuration = new Trend('eventhub_register_ms', true);
const businessOk = new Rate('eventhub_business_ok');
const confirmedCounter = new Counter('eventhub_confirmed');
const waitlistedCounter = new Counter('eventhub_waitlisted');

// Cache JWT isolé par VU : chaque VU conserve les jetons des comptes qu'il a déjà connectés.
const tokenCache = new Map<string, string>();

const PROFILE = (__ENV.PROFILE ?? 'smoke').toLowerCase();

const baseThresholds: Options['thresholds'] = {
  http_req_failed: [{ threshold: 'rate<0.01', abortOnFail: true }],
  checks: ['rate>0.99'],
  'http_req_duration{endpoint:list}': ['p(95)<300'],
  'http_req_duration{endpoint:detail}': ['p(95)<300'],
  'http_req_duration{endpoint:register}': ['p(95)<800', 'p(99)<1500'],
  eventhub_register_ms: ['p(95)<800'],
  eventhub_business_ok: ['rate>0.99'],
};

const profiles: Record<string, Options> = {
  smoke: {
    scenarios: {
      catalogue_browsing: {
        executor: 'constant-vus',
        exec: 'browseCatalogue',
        vus: 2,
        duration: '20s',
      },
      ouverture_billetterie: {
        executor: 'ramping-arrival-rate',
        exec: 'inscription',
        startRate: 1,
        timeUnit: '1s',
        preAllocatedVUs: 5,
        maxVUs: 15,
        stages: [
          { target: 2, duration: '10s' },
          { target: 2, duration: '10s' },
          { target: 0, duration: '5s' },
        ],
      },
    },
    thresholds: baseThresholds,
  },
  load: {
    scenarios: {
      catalogue_browsing: {
        executor: 'ramping-arrival-rate',
        exec: 'browseCatalogue',
        startRate: 2,
        timeUnit: '1s',
        preAllocatedVUs: 10,
        maxVUs: 40,
        stages: [
          { target: 10, duration: '10s' },
          { target: 10, duration: '25s' },
          { target: 0, duration: '10s' },
        ],
      },
      ouverture_billetterie: {
        executor: 'ramping-arrival-rate',
        exec: 'inscription',
        startRate: 1,
        timeUnit: '1s',
        preAllocatedVUs: 15,
        maxVUs: 60,
        stages: [
          { target: 4, duration: '10s' },
          { target: 4, duration: '25s' },
          { target: 0, duration: '10s' },
        ],
      },
    },
    thresholds: baseThresholds,
  },
  stress: {
    scenarios: {
      catalogue_browsing: {
        executor: 'ramping-arrival-rate',
        exec: 'browseCatalogue',
        startRate: 5,
        timeUnit: '1s',
        preAllocatedVUs: 20,
        maxVUs: 80,
        stages: [
          { target: 15, duration: '10s' },
          { target: 25, duration: '20s' },
          { target: 0, duration: '10s' },
        ],
      },
      ouverture_billetterie: {
        executor: 'ramping-arrival-rate',
        exec: 'inscription',
        startRate: 2,
        timeUnit: '1s',
        preAllocatedVUs: 30,
        maxVUs: 120,
        stages: [
          { target: 8, duration: '10s' },
          { target: 14, duration: '20s' },
          { target: 0, duration: '10s' },
        ],
      },
    },
    thresholds: baseThresholds,
  },
};

const selectedProfile = profiles[PROFILE];
if (!selectedProfile) {
  throw new Error(`Unknown PROFILE="${PROFILE}". Expected smoke, load, or stress.`);
}

export const options: Options = selectedProfile;

export interface CampaignData {
  eventId: string;
  organizerToken: string;
}

export function setup(): CampaignData {
  const health = http.get(HEALTH_URL, {
    headers: buildHeaders(),
    tags: { endpoint: 'health' },
  });
  if (health.status !== 200) {
    throw new Error(`Healthcheck failed before campaign: HTTP ${health.status}`);
  }

  const organizerEmail = __ENV.ORGANIZER_EMAIL ?? 'grace@example.com';
  const organizerPassword = __ENV.ORGANIZER_PASSWORD ?? LOAD_USER_PASSWORD;
  const capacity = Number(__ENV.EVENT_CAPACITY ?? '50');
  const organizerToken = login(organizerEmail, organizerPassword);
  const eventId = createAndPublishCampaignEvent(organizerToken, capacity);

  return { eventId, organizerToken };
}

export function browseCatalogue(data: CampaignData): void {
  const listRes = http.get(`${BASE_URL}/events?pageSize=20`, {
    headers: buildHeaders(),
    tags: { endpoint: 'list' },
  });
  check(listRes, {
    'catalogue 200': (r) => r.status === 200,
    'catalogue non vide': (r) => {
      const items = r.json('data');
      return Array.isArray(items) && items.length > 0;
    },
  });

  const detailRes = http.get(`${BASE_URL}/events/${data.eventId}`, {
    headers: buildHeaders(),
    tags: { endpoint: 'detail' },
  });
  check(detailRes, {
    'détail 200': (r) => r.status === 200 && r.json('data.id') === data.eventId,
  });

  if (PROFILE === 'smoke') {
    sleep(0.5);
  }
}

export function inscription(data: CampaignData): void {
  const iter = exec.scenario.iterationInTest;
  const user = users[iter % users.length]!;

  let token = tokenCache.get(user.email);
  if (!token) {
    token = login(user.email, LOAD_USER_PASSWORD);
    tokenCache.set(user.email, token);
  }

  // Au-delà d'un tour complet du pool (150 comptes), libérer d'abord l'inscription précédente
  // pour exercer aussi la promotion FIFO (US21) sans provoquer de 409 ALREADY_REGISTERED.
  if (iter >= users.length) {
    const cancelRes = http.del(
      `${BASE_URL}/events/${data.eventId}/registrations/me`,
      null,
      jsonParams(token, 'cancel'),
    );
    if (cancelRes.status === 401) {
      token = login(user.email, LOAD_USER_PASSWORD);
      tokenCache.set(user.email, token);
      http.del(
        `${BASE_URL}/events/${data.eventId}/registrations/me`,
        null,
        jsonParams(token, 'cancel'),
      );
    }
  }

  let res = http.post(
    `${BASE_URL}/events/${data.eventId}/registrations`,
    JSON.stringify({
      participantName: user.displayName,
      email: user.email,
    }),
    jsonParams(token, 'register'),
  );

  if (res.status === 401) {
    token = login(user.email, LOAD_USER_PASSWORD);
    tokenCache.set(user.email, token);
    res = http.post(
      `${BASE_URL}/events/${data.eventId}/registrations`,
      JSON.stringify({
        participantName: user.displayName,
        email: user.email,
      }),
      jsonParams(token, 'register'),
    );
  }

  const isCreated = res.status === 201;
  const statusValue = isCreated ? res.json('data.status') : null;
  const isValidBusiness = statusValue === 'CONFIRMED' || statusValue === 'WAITLISTED';

  check(res, {
    'inscription 201': () => isCreated,
    'statut CONFIRMED ou WAITLISTED': () => isValidBusiness,
  });

  registerDuration.add(res.timings.duration);
  businessOk.add(isCreated && isValidBusiness);
  if (statusValue === 'CONFIRMED') {
    confirmedCounter.add(1);
  } else if (statusValue === 'WAITLISTED') {
    waitlistedCounter.add(1);
  }
}

export function teardown(data: CampaignData): void {
  cancelCampaignEvent(data.organizerToken, data.eventId);
}
