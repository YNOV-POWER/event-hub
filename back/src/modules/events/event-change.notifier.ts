import type { RegistrationStatus } from "../../../generated/prisma/enums.js";
import { createLogger } from "../../lib/logger.js";
import type { Logger } from "../../lib/logger.js";

export interface EventNotificationRecipient {
  readonly userId: string;
  readonly displayName: string;
  readonly email: string;
  readonly status: RegistrationStatus;
}

export interface FieldDiff<T> {
  readonly previous: T;
  readonly current: T;
}

export interface EventScheduleOrLocationDiff {
  readonly startsAt?: FieldDiff<Date>;
  readonly endsAt?: FieldDiff<Date>;
  readonly location?: FieldDiff<string>;
}

export interface EventChangeNotice {
  readonly eventId: string;
  readonly eventTitle: string;
  readonly changedAt: Date;
  readonly changes: EventScheduleOrLocationDiff;
  readonly recipients: readonly EventNotificationRecipient[];
}

/**
 * Notification hook triggered after a PUBLISHED event's date or location changes (US18 / SCRUM-54).
 * Defaults to structured server logging; can be swapped for an email/webhook provider without touching `EventService`.
 */
export interface EventChangeNotifier {
  notifyEventChanged(notice: EventChangeNotice): void | Promise<void>;
}

export class ConsoleEventChangeNotifier implements EventChangeNotifier {
  constructor(private readonly logger: Logger = createLogger({ level: "info" })) {}

  notifyEventChanged(notice: EventChangeNotice): void {
    const serializedChanges: Record<string, { previous: string; current: string }> = {};
    if (notice.changes.startsAt !== undefined) {
      serializedChanges["startsAt"] = {
        previous: notice.changes.startsAt.previous.toISOString(),
        current: notice.changes.startsAt.current.toISOString(),
      };
    }
    if (notice.changes.endsAt !== undefined) {
      serializedChanges["endsAt"] = {
        previous: notice.changes.endsAt.previous.toISOString(),
        current: notice.changes.endsAt.current.toISOString(),
      };
    }
    if (notice.changes.location !== undefined) {
      serializedChanges["location"] = {
        previous: notice.changes.location.previous,
        current: notice.changes.location.current,
      };
    }

    // Structured log without email PII (ADR 0002 / US30)
    this.logger.info("event.schedule_or_location_changed", {
      eventId: notice.eventId,
      eventTitle: notice.eventTitle,
      changedAt: notice.changedAt.toISOString(),
      changedFields: Object.keys(serializedChanges),
      changes: serializedChanges,
      recipientCount: notice.recipients.length,
      recipientUserIds: notice.recipients.map((r) => r.userId),
    });
  }
}
