"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  api,
  type EventListResponse,
  type MyEventListQuery,
  type OrganizerDashboardResponse,
} from "@/api/client";
import type { ApiError } from "@/api/errors";

export const myEventsKeys = {
  all: ["events", "me"] as const,
  list: (filters: MyEventListQuery) => ["events", "me", filters] as const,
  dashboard: () => ["organizer", "dashboard"] as const,
};

/**
 * Lecture paginée et filtrée des événements de l'organisateur connecté (`GET /api/me/events`, E3 / US05).
 */
export function useMyEvents(filters: MyEventListQuery) {
  return useQuery<EventListResponse, ApiError>({
    queryKey: myEventsKeys.list(filters),
    queryFn: ({ signal }) => api.listMyEvents(filters, signal),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

/**
 * Tableau de bord agrégé de l'organisateur (`GET /api/me/dashboard`, US27 / SCRUM-70).
 */
export function useOrganizerDashboard() {
  return useQuery<OrganizerDashboardResponse, ApiError>({
    queryKey: myEventsKeys.dashboard(),
    queryFn: ({ signal }) => api.getOrganizerDashboard(signal),
    staleTime: 30_000,
  });
}
