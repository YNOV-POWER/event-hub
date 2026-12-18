import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { ApiError } from "@/api/errors";
import { FULL_EVENT, OPEN_EVENT } from "@/mocks/fixtures";
import { EventRegistrationCard } from "./EventRegistrationCard";

const noop = () => {};

const meta = {
  title: "Events/EventRegistrationCard",
  component: EventRegistrationCard,
  tags: ["autodocs"],
  args: {
    event: OPEN_EVENT,
    state: { kind: "open" },
    loginHref: "/login?next=%2Fevents",
    onRegister: noop,
    onRequestCancel: noop,
    onAddToCalendar: noop,
  },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 400 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof EventRegistrationCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {};

export const Confirmed: Story = {
  args: { state: { kind: "confirmed" } },
};

export const Full: Story = {
  args: { event: { ...FULL_EVENT, waitlistCount: 4 }, state: { kind: "full" } },
};

export const Waitlisted: Story = {
  args: { event: FULL_EVENT, state: { kind: "waitlisted", position: 3 } },
};

export const Submitting: Story = {
  args: { isSubmitting: true },
};

export const Closed: Story = {
  args: { state: { kind: "closed" } },
};

export const Visitor: Story = {
  args: { state: { kind: "visitor" } },
};

export const Owner: Story = {
  args: { state: { kind: "owner" } },
};

export const RegistrationClosedError: Story = {
  args: {
    serverError: new ApiError({
      status: 422,
      code: "REGISTRATION_CLOSED",
      title: "Registration closed",
      detail: "Registrations are closed for this event.",
    }),
  },
};
