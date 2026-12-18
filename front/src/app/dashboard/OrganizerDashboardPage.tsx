"use client";

import { useAuth } from "@/auth/auth-context";
import { OrganizerDashboardView } from "@/components/organizer/OrganizerDashboardView";
import { useOrganizerDashboard } from "@/hooks/useMyEvents";

/**
 * Conteneur de l'écran `10 · Tableau de bord organisateur` (`/dashboard`, US27 / SCRUM-70 & SCRUM-71).
 */
export function OrganizerDashboardPage() {
  const { user } = useAuth();
  const { data, isPending, isError, error, isFetching, refetch } =
    useOrganizerDashboard();

  return (
    <OrganizerDashboardView
      organizerName={user?.displayName ?? null}
      dashboard={data?.data ?? null}
      isLoading={isPending}
      isRevalidating={!isPending && isFetching}
      error={isError ? error : null}
      onRetry={() => void refetch()}
    />
  );
}
