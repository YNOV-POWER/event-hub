import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { CANCELLED_EVENT, FULL_EVENT, OPEN_EVENT } from "@/mocks/fixtures";
import { EventDetailView } from "./EventDetailView";
import { EventRegistrationCard, type RegistrationCardState } from "./EventRegistrationCard";

const noop = () => {};

function card(event: typeof OPEN_EVENT, state: RegistrationCardState) {
  return (
    <EventRegistrationCard
      event={event}
      state={state}
      loginHref="/login?next=%2Fevents"
      onRegister={noop}
      onRequestCancel={noop}
      onAddToCalendar={noop}
    />
  );
}

const FULL_EVENT_WITH_WAITLIST = { ...FULL_EVENT, waitlistCount: 4 };

const meta = {
  title: "Events/EventDetailView",
  component: EventDetailView,
  tags: ["autodocs"],
} satisfies Meta<typeof EventDetailView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const OpenEvent: Story = {
  args: {
    event: OPEN_EVENT,
    registrationSlot: card(OPEN_EVENT, { kind: "open" }),
  },
};

export const FullEventWithWaitlist: Story = {
  args: {
    event: FULL_EVENT_WITH_WAITLIST,
    registrationSlot: card(FULL_EVENT_WITH_WAITLIST, { kind: "full" }),
  },
};

export const CancelledEvent: Story = {
  args: {
    event: CANCELLED_EVENT,
    registrationSlot: card(CANCELLED_EVENT, { kind: "closed" }),
  },
};

export const Revalidating: Story = {
  args: {
    event: OPEN_EVENT,
    isRevalidating: true,
    registrationSlot: card(OPEN_EVENT, { kind: "open" }),
  },
};
