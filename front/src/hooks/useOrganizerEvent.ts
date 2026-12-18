"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  api,
  type EventItem,
  type EventRegistrantsQuery,
  type EventRegistrantsResponse,
} from "@/api/client";
import type { ApiError } from "@/api/errors";

export const organizerEventKeys = {
  detail: (id: string) => ["events", "organizer", id] as const,
  registrantsAll: (id: string) => ["events", "organizer", id, "registrants"] as const,
  registrants: (id: string, query: EventRegistrantsQuery) =>
    ["events", "organizer", id, "registrants", query] as const,
};

export function useOrganizerEvent(id: string | undefined) {
  return useQuery<EventItem, ApiError>({
    queryKey: organizerEventKeys.detail(id ?? ""),
    queryFn: async ({ signal }) => (await api.getEvent(id ?? "", signal)).data,
    enabled: Boolean(id),
    retry: false,
  });
}

export function useEventRegistrants(
  id: string,
  query: EventRegistrantsQuery,
  enabled: boolean,
) {
  return useQuery<EventRegistrantsResponse, ApiError>({
    queryKey: organizerEventKeys.registrants(id, query),
    queryFn: ({ signal }) => api.listEventRegistrations(id, query, signal),
    enabled,
    retry: false,
    placeholderData: keepPreviousData,
  });
}
