"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { api } from "@/api/client";
import { ApiError, isApiError } from "@/api/errors";
import { useAuth } from "@/auth/auth-context";
import { RegistrantsView } from "@/components/organizer/RegistrantsView";
import { useEventRegistrants, useOrganizerEvent } from "@/hooks/useOrganizerEvent";
import { downloadCsv, toFileSlug } from "@/i18n/csv";

const PAGE_SIZE = 6;

export function RegistrantsPage({ eventId }: { readonly eventId: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const [isLinkCopied, setIsLinkCopied] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<ApiError | null>(null);

  const page = Math.max(1, Number.parseInt(searchParams.get("page") ?? "1", 10) || 1);
  const eventQuery = useOrganizerEvent(eventId);
  const event = eventQuery.data ?? null;
  const isOwnerMismatch = Boolean(user && event && event.organizer.id !== user.id);
  const registrantsQuery = useEventRegistrants(
    eventId,
    { page, pageSize: PAGE_SIZE },
    Boolean(event) && !isOwnerMismatch,
  );
  const isForbidden =
    isOwnerMismatch ||
    eventQuery.error?.status === 403 ||
    registrantsQuery.error?.status === 403;
  const loadError = isForbidden ? null : (eventQuery.error ?? registrantsQuery.error ?? null);

  useEffect(() => {
    if (!isLinkCopied) return;
    const timer = setTimeout(() => setIsLinkCopied(false), 2500);
    return () => clearTimeout(timer);
  }, [isLinkCopied]);

  const handleExport = async () => {
    if (!event || isExporting) return;
    setIsExporting(true);
    setExportError(null);
    try {
      const { csv, filename } = await api.exportEventRegistrationsCsv(eventId);
      downloadCsv(
        filename ?? t("registrants.csvFilename", { slug: toFileSlug(event.title) }),
        csv,
      );
    } catch (error) {
      setExportError(isApiError(error) ? error : ApiError.network(error));
    } finally {
      setIsExporting(false);
    }
  };

  const handleCopyLink = () => {
    void navigator.clipboard
      ?.writeText(`${window.location.origin}/events/${eventId}`)
      .then(() => setIsLinkCopied(true));
  };

  return (
    <RegistrantsView
      event={event}
      registrants={registrantsQuery.data?.data ?? []}
      meta={registrantsQuery.data?.meta}
      page={page}
      pageSize={PAGE_SIZE}
      isLoading={eventQuery.isPending || (Boolean(event) && !isForbidden && registrantsQuery.isPending)}
      isExporting={isExporting}
      exportError={exportError}
      error={loadError}
      isForbidden={isForbidden}
      isLinkCopied={isLinkCopied}
      onPageChange={(nextPage) => router.replace(`${pathname}?page=${nextPage}`, { scroll: false })}
      onExport={() => {
        void handleExport();
      }}
      onCopyLink={handleCopyLink}
      onRetry={() => {
        void eventQuery.refetch();
        void registrantsQuery.refetch();
      }}
    />
  );
}
