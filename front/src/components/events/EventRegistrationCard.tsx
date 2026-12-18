"use client";

import { useId } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import type { EventItem, MyRegistrationItem } from "@/api/client";
import { getApiErrorMessage } from "@/api/error-message";
import type { ApiError } from "@/api/errors";
import { Alert } from "@/components/ui/Alert";
import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { formatOrdinalFr } from "@/i18n/formatters";
import styles from "./EventRegistrationCard.module.css";

export type RegistrationCardState =
  | { readonly kind: "visitor" }
  | { readonly kind: "closed" }
  | { readonly kind: "owner" }
  | { readonly kind: "checking" }
  | { readonly kind: "open" }
  | { readonly kind: "full" }
  | { readonly kind: "confirmed" }
  | { readonly kind: "waitlisted"; readonly position: number };

export interface RegistrationStateInput {
  readonly event: EventItem;
  readonly viewerId: string | null;
  readonly registration: MyRegistrationItem | null;
  readonly isCheckingRegistration: boolean;
  readonly nowMs: number;
}

export function resolveRegistrationState({
  event,
  viewerId,
  registration,
  isCheckingRegistration,
  nowMs,
}: RegistrationStateInput): RegistrationCardState {
  const startsAtMs = new Date(event.startsAt).getTime();
  if (event.status !== "PUBLISHED" || !(startsAtMs > nowMs)) {
    return { kind: "closed" };
  }
  if (viewerId === null) {
    return { kind: "visitor" };
  }
  if (event.organizer.id === viewerId) {
    return { kind: "owner" };
  }
  if (registration?.status === "CONFIRMED") {
    return { kind: "confirmed" };
  }
  if (registration?.status === "WAITLISTED") {
    return { kind: "waitlisted", position: registration.position ?? 1 };
  }
  if (isCheckingRegistration) {
    return { kind: "checking" };
  }
  return event.remainingSeats > 0 ? { kind: "open" } : { kind: "full" };
}

export interface EventRegistrationCardProps {
  readonly event: EventItem;
  readonly state: RegistrationCardState;
  readonly isSubmitting?: boolean;
  readonly serverError?: ApiError | null;
  readonly loginHref: string;
  readonly onRegister: () => void;
  readonly onRequestCancel: () => void;
  readonly onAddToCalendar: () => void;
}

const BADGES = {
  free: { tone: "neutral", labelKey: "eventRegistration.badges.free" },
  confirmed: { tone: "success", labelKey: "eventRegistration.badges.confirmed" },
  full: { tone: "danger", labelKey: "eventRegistration.badges.full" },
  waitlisted: { tone: "warning", labelKey: "eventRegistration.badges.waitlisted" },
} as const satisfies Record<string, { tone: BadgeTone; labelKey: string }>;

export function EventRegistrationCard({
  event,
  state,
  isSubmitting = false,
  serverError = null,
  loginHref,
  onRegister,
  onRequestCancel,
  onAddToCalendar,
}: EventRegistrationCardProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const isFull = event.remainingSeats <= 0;

  const badge =
    state.kind === "confirmed"
      ? BADGES.confirmed
      : state.kind === "waitlisted"
        ? BADGES.waitlisted
        : isFull && state.kind !== "closed"
          ? BADGES.full
          : BADGES.free;

  const showSeats =
    state.kind === "open" ||
    state.kind === "full" ||
    state.kind === "checking" ||
    state.kind === "visitor" ||
    state.kind === "owner";

  const canRegister = state.kind === "open" || state.kind === "full" || state.kind === "checking";

  const calendarButton = (
    <Button
      variant="secondary"
      fullWidth
      leftIcon={<Icon name="calendarPlus" size={18} />}
      onClick={onAddToCalendar}
    >
      {t("eventRegistration.addToCalendar")}
    </Button>
  );

  return (
    <section className={styles.card} aria-labelledby={titleId}>
      <div className={styles.header}>
        <h2 id={titleId} className={styles.title}>
          {t("eventRegistration.title")}
        </h2>
        <Badge tone={badge.tone} dot>
          {t(badge.labelKey)}
        </Badge>
      </div>

      {showSeats ? (
        <div className={styles.seats}>
          <p className={styles.seatsCount}>
            <span className={styles.seatsNumber}>{Math.max(event.remainingSeats, 0)}</span>
            <span className={styles.seatsLabel}>
              {t("eventRegistration.remainingSeats", {
                count: Math.max(event.remainingSeats, 0),
                capacity: event.capacity,
              })}
            </span>
          </p>
          <ProgressBar
            value={event.confirmedCount}
            max={event.capacity}
            tone={isFull ? "danger" : "primary"}
            label={t("eventDetail.confirmedParticipants", { count: event.confirmedCount })}
          />
        </div>
      ) : null}

      {canRegister && serverError ? (
        <Alert tone="danger">{getApiErrorMessage(serverError, t)}</Alert>
      ) : null}

      {canRegister ? (
        <Button
          variant="primary"
          fullWidth
          disabled={isSubmitting || state.kind === "checking"}
          aria-busy={isSubmitting || state.kind === "checking" || undefined}
          leftIcon={
            isSubmitting ? undefined : (
              <Icon name={isFull ? "hourglass" : "ticket"} size={18} />
            )
          }
          onClick={onRegister}
        >
          {isSubmitting
            ? t("eventRegistration.submitting")
            : isFull
              ? t("eventRegistration.joinWaitlist")
              : t("eventRegistration.submit")}
        </Button>
      ) : null}

      {canRegister && !isFull ? calendarButton : null}

      {canRegister ? (
        <p className={`${styles.note} ${isFull ? "" : styles.noteCentered}`.trim()}>
          {isFull ? t("eventRegistration.waitlistNote") : t("eventRegistration.unsubscribeNote")}
        </p>
      ) : null}

      {state.kind === "confirmed" ? (
        <>
          <Alert tone="success">{t("eventRegistration.confirmedMessage")}</Alert>
          {calendarButton}
          <Button
            variant="ghost"
            fullWidth
            leftIcon={<Icon name="x" size={18} />}
            onClick={onRequestCancel}
          >
            {t("eventRegistration.unsubscribe")}
          </Button>
        </>
      ) : null}

      {state.kind === "waitlisted" ? (
        <>
          <p className={styles.position}>
            <span className={styles.positionRank}>{formatOrdinalFr(state.position)}</span>
            <span className={styles.positionLabel}>
              {t("eventRegistration.waitlistPositionLabel")}
            </span>
          </p>
          <Button variant="secondary" fullWidth onClick={onRequestCancel}>
            {t("eventRegistration.leaveWaitlist")}
          </Button>
        </>
      ) : null}

      {state.kind === "closed" ? (
        <>
          <Alert tone="info">{t("eventRegistration.closedMessage")}</Alert>
          <Button variant="primary" fullWidth disabled>
            {t("eventRegistration.submit")}
          </Button>
        </>
      ) : null}

      {state.kind === "visitor" ? (
        <>
          <Button variant="primary" fullWidth href={loginHref}>
            {t("eventRegistration.loginToRegister")}
          </Button>
          <p className={styles.switch}>
            <span>{t("eventRegistration.noAccount")}</span>
            <Link href="/register" className={styles.switchLink}>
              {t("eventRegistration.createAccount")}
            </Link>
          </p>
        </>
      ) : null}

      {state.kind === "owner" ? (
        <>
          <Alert tone="info">{t("eventRegistration.ownerMessage")}</Alert>
          <Button
            variant="secondary"
            fullWidth
            href={`/admin/events/${encodeURIComponent(event.id)}/registrations`}
            leftIcon={<Icon name="users" size={18} />}
          >
            {t("eventRegistration.viewRegistrants")}
          </Button>
        </>
      ) : null}
    </section>
  );
}
