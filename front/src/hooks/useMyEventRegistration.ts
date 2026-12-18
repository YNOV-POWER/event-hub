"use client";

import { useQuery } from "@tanstack/react-query";
import {
  api,
  type MyRegistrationItem,
  type MyRegistrationsQuery,
  type MyRegistrationsResponse,
} from "@/api/client";
import type { ApiError } from "@/api/errors";
import { registrationsKeys } from "./useMyRegistrations";

export const myActiveRegistrationsKey = [...registrationsKeys.mine(), "active"] as const;

const ACTIVE_REGISTRATIONS_QUERY: MyRegistrationsQuery = {
  status: "CONFIRMED,WAITLISTED",
  timeframe: "upcoming",
  pageSize: 100,
};

export function useMyEventRegistration(eventId: string, enabled: boolean) {
  return useQuery<MyRegistrationsResponse, ApiError, MyRegistrationItem | null>({
    queryKey: myActiveRegistrationsKey,
    queryFn: ({ signal }) => api.listMyRegistrations(signal, ACTIVE_REGISTRATIONS_QUERY),
    select: (response) => response.data.find((item) => item.eventId === eventId) ?? null,
    enabled,
    staleTime: 30_000,
  });
}
