"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type EventCategory, type EventItem } from "@/api/client";
import type { ApiError } from "@/api/errors";
import { eventsKeys } from "./useEvents";
import { myEventsKeys } from "./useMyEvents";
import { organizerEventKeys } from "./useOrganizerEvent";

export interface EventFormValues {
  readonly title: string;
  readonly description: string;
  readonly category: EventCategory;
  readonly location: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly capacity: number;
}

export function useSaveEvent(eventId: string | undefined) {
  const queryClient = useQueryClient();

  return useMutation<EventItem, ApiError, EventFormValues>({
    mutationFn: async (values) => {
      const response = eventId
        ? await api.updateEvent(eventId, values)
        : await api.createEvent(values);
      return response.data;
    },
    onSuccess: (event) => {
      queryClient.setQueryData(organizerEventKeys.detail(event.id), event);
      queryClient.setQueryData(eventsKeys.detail(event.id), { data: event });
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: eventsKeys.all }),
        queryClient.invalidateQueries({ queryKey: myEventsKeys.all }),
        queryClient.invalidateQueries({ queryKey: myEventsKeys.dashboard() }),
      ]);
    },
  });
}
