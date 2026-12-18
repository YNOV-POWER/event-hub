import http, { type RefinedParams, type ResponseType } from 'k6/http';

export interface LoadUser {
  email: string;
  displayName: string;
}

export const BASE_URL = (__ENV.BASE_URL ?? 'http://localhost:3000/api').replace(/\/+$/, '');
export const HEALTH_URL =
  __ENV.HEALTH_URL ?? `${BASE_URL.replace(/\/api$/, '')}/health`;
export const CAMPAIGN_ID = __ENV.CAMPAIGN_ID ?? 'k6-eventhub-local';
export const LOAD_USER_PASSWORD =
  __ENV.LOAD_PWD ?? __ENV.LOAD_USER_PASSWORD ?? 'correct horse battery';

export function buildHeaders(
  token?: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json, application/problem+json',
    'X-Load-Test': CAMPAIGN_ID,
    ...extra,
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

export function jsonParams(
  token?: string,
  endpointTag?: string,
): RefinedParams<ResponseType | undefined> {
  return {
    headers: buildHeaders(token, { 'Content-Type': 'application/json' }),
    ...(endpointTag ? { tags: { endpoint: endpointTag } } : {}),
  };
}

export function login(email: string, password: string): string {
  const res = http.post(
    `${BASE_URL}/auth/login`,
    JSON.stringify({ email, password }),
    jsonParams(undefined, 'login'),
  );
  if (res.status !== 200) {
    throw new Error(`Login failed for ${email}: HTTP ${res.status} ${res.body}`);
  }
  const token = res.json('data.accessToken');
  if (typeof token !== 'string' || token.length === 0) {
    throw new Error(`Missing accessToken in login response for ${email}`);
  }
  return token;
}

export function createAndPublishCampaignEvent(
  organizerToken: string,
  capacity: number,
): string {
  const startsAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const endsAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000 + 3 * 3600 * 1000).toISOString();

  const createRes = http.post(
    `${BASE_URL}/events`,
    JSON.stringify({
      title: `Campagne charge ${CAMPAIGN_ID}`,
      description: 'Événement temporaire créé par la campagne k6.',
      category: 'CONFERENCE',
      location: 'Campus Ynov Lyon (test de charge)',
      startsAt,
      endsAt,
      capacity,
    }),
    jsonParams(organizerToken, 'create_event'),
  );

  if (createRes.status !== 201) {
    throw new Error(
      `Failed to create campaign event: HTTP ${createRes.status} ${createRes.body}`,
    );
  }

  const eventId = createRes.json('data.id');
  if (typeof eventId !== 'string' || eventId.length === 0) {
    throw new Error('Missing event id in POST /events response');
  }

  const publishRes = http.post(
    `${BASE_URL}/events/${eventId}/publish`,
    null,
    jsonParams(organizerToken, 'publish_event'),
  );

  if (publishRes.status !== 200) {
    throw new Error(
      `Failed to publish campaign event ${eventId}: HTTP ${publishRes.status} ${publishRes.body}`,
    );
  }

  return eventId;
}

export function cancelCampaignEvent(organizerToken: string, eventId: string): void {
  http.post(
    `${BASE_URL}/events/${eventId}/cancel`,
    null,
    jsonParams(organizerToken, 'cancel_event'),
  );
}
