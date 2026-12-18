"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import type { EventItem } from "@/api/client";
import { Alert } from "@/components/ui/Alert";
import { Icon } from "@/components/ui/Icon";
import { SyncIndicator } from "@/components/ui/SyncIndicator";
import { formatEventDetailDate } from "@/i18n/formatters";
import { EventBanner } from "./EventBanner";
import styles from "./EventDetailView.module.css";

export interface EventDetailViewProps {
  readonly event: EventItem;
  readonly isRevalidating?: boolean;
  readonly registrationSlot: ReactNode;
}

export function EventDetailView({
  event,
  isRevalidating = false,
  registrationSlot,
}: EventDetailViewProps) {
  const { t } = useTranslation();
  const formatted = formatEventDetailDate(event.startsAt, event.endsAt);
  const isCancelled = event.status === "CANCELLED";
  const waitlistCount = event.waitlistCount ?? 0;

  return (
    <div className={styles.page}>
      <div className={styles.topBar}>
        <Link href="/events" className={styles.backLink}>
          <Icon name="chevronLeft" size={16} />
          <span>{t("eventDetail.backToCatalogue")}</span>
        </Link>
        {isRevalidating ? <SyncIndicator label={t("eventDetail.revalidating")} /> : null}
      </div>

      {isCancelled ? (
        <Alert
          tone="danger"
          title={t("eventDetail.cancelledBannerTitle")}
          className={styles.bannerAlert}
        >
          {t("eventDetail.cancelledBannerBody")}
        </Alert>
      ) : null}

      <div className={styles.layout}>
        <div className={styles.mainCol}>
          <EventBanner
            category={event.category}
            status={event.status}
            size="hero"
            showStatusBadge
          />

          <h1 className={styles.title}>{event.title}</h1>

          <div className={styles.infoCard}>
            <div className={styles.infoRow}>
              <span className={styles.infoIcon} aria-hidden="true">
                <Icon name="calendar" size={18} />
              </span>
              <div>
                <p className={styles.infoPrimary}>{formatted.date}</p>
                <p className={styles.infoSecondary}>
                  {formatted.timeRange} ({t("eventDetail.timezoneNote")})
                </p>
              </div>
            </div>

            <div className={styles.infoRow}>
              <span className={styles.infoIcon} aria-hidden="true">
                <Icon name="mapPin" size={18} />
              </span>
              <div>
                <p className={styles.infoPrimary}>{event.location}</p>
              </div>
            </div>

            <div className={styles.infoRow}>
              <span className={styles.infoIcon} aria-hidden="true">
                <Icon name="user" size={18} />
              </span>
              <div>
                <p className={styles.infoPrimary}>
                  {t("eventDetail.organizedBy", { name: event.organizer.displayName })}
                </p>
                <p className={styles.infoSecondary}>{t("eventDetail.organizerSubtitle")}</p>
              </div>
            </div>
          </div>

          <section aria-labelledby="about-heading" className={styles.about}>
            <h2 id="about-heading" className={styles.sectionTitle}>
              {t("eventDetail.aboutTitle")}
            </h2>
            <p className={styles.description}>
              {event.description || t("eventDetail.noDescription")}
            </p>
          </section>
        </div>

        <aside className={styles.sideCol} aria-label={t("eventRegistration.title")}>
          {registrationSlot}

          <div className={styles.countCard}>
            <p className={styles.countItem}>
              <Icon name="users" size={18} />
              <span>
                {t("eventDetail.confirmedParticipants", { count: event.confirmedCount })}
              </span>
            </p>
            {waitlistCount > 0 ? (
              <p className={styles.countItem}>
                <Icon name="hourglass" size={18} />
                <span>{t("eventDetail.waitlistCount", { count: waitlistCount })}</span>
              </p>
            ) : null}
          </div>
        </aside>
      </div>
    </div>
  );
}
