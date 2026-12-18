"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { getApiErrorMessage } from "@/api/error-message";
import { generateUuid } from "@/api/http";
import { useAuth } from "@/auth/auth-context";
import { EventDetailView } from "@/components/events/EventDetailView";
import {
  EventRegistrationCard,
  resolveRegistrationState,
} from "@/components/events/EventRegistrationCard";
import { ErrorState } from "@/components/ui/ErrorState";
import { Modal } from "@/components/ui/Modal";
import { SkeletonCard } from "@/components/ui/SkeletonCard";
import { Toast } from "@/components/ui/Toast";
import { useCancelRegistration } from "@/hooks/useCancelRegistration";
import { useEvent } from "@/hooks/useEvent";
import { myActiveRegistrationsKey, useMyEventRegistration } from "@/hooks/useMyEventRegistration";
import { useRegisterToEvent } from "@/hooks/useRegisterToEvent";
import { downloadEventIcs } from "@/i18n/calendar";
import { formatOrdinalFr } from "@/i18n/formatters";
import styles from "./EventDetailPage.module.css";

const TOAST_DURATION_MS = 5_000;

function currentTimeMs(): number {
  return Date.now();
}

export function EventDetailPage({ eventId }: { readonly eventId: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { user, isAuthenticated } = useAuth();
  const [nowMs] = useState(currentTimeMs);
  const { data, isPending, isError, error, isFetching, refetch } = useEvent(eventId);
  const myRegistration = useMyEventRegistration(eventId, isAuthenticated);
  const registerMutation = useRegisterToEvent(eventId);
  const cancelMutation = useCancelRegistration();
  const idempotencyKeyRef = useRef<string>(generateUuid());
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => setToastMessage(null), TOAST_DURATION_MS);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  if (isPending) {
    return (
      <div className={styles.skeletonLayout} aria-busy="true">
        <SkeletonCard />
        <SkeletonCard compact />
      </div>
    );
  }

  if (isError) {
    if (error.status === 404) {
      return (
        <ErrorState
          variant="notFound"
          overline={t("eventDetail.notFoundOverline")}
          title={t("eventDetail.notFoundTitle")}
          description={t("eventDetail.notFoundDescription")}
          requestId={error.requestId}
          homeHref="/events"
          homeLabel={t("eventDetail.notFoundAction")}
        />
      );
    }

    return (
      <ErrorState
        variant="technical"
        title={t("errors.genericTitle")}
        description={getApiErrorMessage(error, t)}
        requestId={error.requestId}
        onRetry={() => void refetch()}
        homeHref="/events"
      />
    );
  }

  const event = data.data;
  const registrationState = resolveRegistrationState({
    event,
    viewerId: user?.id ?? null,
    registration: myRegistration.data ?? null,
    isCheckingRegistration: isAuthenticated && myRegistration.isPending,
    nowMs,
  });
  const isLeavingWaitlist = registrationState.kind === "waitlisted";

  const handleRegister = () => {
    registerMutation.mutate(
      { idempotencyKey: idempotencyKeyRef.current },
      {
        onSuccess: ({ data: registration }) => {
          idempotencyKeyRef.current = generateUuid();
          setToastMessage(
            registration.status === "WAITLISTED"
              ? t("eventRegistration.toast.waitlisted", {
                  position: formatOrdinalFr(registration.position ?? 1),
                })
              : t("eventRegistration.toast.registered"),
          );
        },
        onError: (registerError) => {
          if (registerError.code === "ALREADY_REGISTERED") {
            void myRegistration.refetch();
          }
        },
      },
    );
  };

  const handleRequestCancel = () => {
    cancelMutation.reset();
    setIsCancelModalOpen(true);
  };

  const handleConfirmCancel = () => {
    cancelMutation.mutate(eventId, {
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: myActiveRegistrationsKey });
        registerMutation.reset();
        setIsCancelModalOpen(false);
        setToastMessage(
          isLeavingWaitlist
            ? t("eventRegistration.toast.leftWaitlist")
            : t("eventRegistration.toast.unsubscribed"),
        );
      },
    });
  };

  return (
    <>
      <EventDetailView
        event={event}
        isRevalidating={isFetching && !isPending}
        registrationSlot={
          <EventRegistrationCard
            event={event}
            state={registrationState}
            isSubmitting={registerMutation.isPending}
            serverError={registerMutation.error ?? null}
            loginHref={`/login?next=${encodeURIComponent(`/events/${eventId}`)}`}
            onRegister={handleRegister}
            onRequestCancel={handleRequestCancel}
            onAddToCalendar={() => downloadEventIcs(event)}
          />
        }
      />

      <Modal
        isOpen={isCancelModalOpen}
        tone="danger"
        title={
          isLeavingWaitlist
            ? t("eventRegistration.confirmModal.leaveWaitlistTitle")
            : t("eventRegistration.confirmModal.unsubscribeTitle")
        }
        description={
          isLeavingWaitlist
            ? t("eventRegistration.confirmModal.leaveWaitlistDescription")
            : t("eventRegistration.confirmModal.unsubscribeDescription")
        }
        cancelLabel={t("eventRegistration.confirmModal.cancel")}
        confirmLabel={
          cancelMutation.isPending
            ? t("eventRegistration.confirmModal.submitting")
            : isLeavingWaitlist
              ? t("eventRegistration.confirmModal.leaveWaitlistConfirm")
              : t("eventRegistration.confirmModal.unsubscribeConfirm")
        }
        isLoading={cancelMutation.isPending}
        error={cancelMutation.error ? getApiErrorMessage(cancelMutation.error, t) : null}
        onConfirm={handleConfirmCancel}
        onClose={() => setIsCancelModalOpen(false)}
      />

      {toastMessage ? (
        <Toast
          tone="success"
          message={toastMessage}
          closeLabel={t("eventRegistration.toast.close")}
          onClose={() => setToastMessage(null)}
        />
      ) : null}
    </>
  );
}
