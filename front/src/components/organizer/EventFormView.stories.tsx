import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { ApiError } from "@/api/errors";
import {
  CANCELLED_ORGANIZER_EVENT,
  PUBLISHED_ORGANIZER_EVENT,
} from "@/mocks/fixtures";
import { EventFormView } from "./EventFormView";

const noop = () => {};

const meta = {
  title: "Organizer/EventFormView",
  component: EventFormView,
  tags: ["autodocs"],
  parameters: { layout: "fullscreen" },
  args: {
    onSubmit: noop,
    onCancel: noop,
    organizer: { id: "00000000-0000-4000-8100-000000000001", displayName: "Grace" },
  },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 1248, margin: "0 auto", padding: "32px 24px" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof EventFormView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Edit: Story = {
  args: { event: PUBLISHED_ORGANIZER_EVENT },
};

export const Create: Story = {
  args: { event: null },
};

export const Cancelled: Story = {
  args: { event: CANCELLED_ORGANIZER_EVENT },
};

export const Saving: Story = {
  args: { event: PUBLISHED_ORGANIZER_EVENT, isSubmitting: true },
};

export const CapacityBelowConfirmed: Story = {
  args: {
    event: PUBLISHED_ORGANIZER_EVENT,
    serverError: new ApiError({
      status: 409,
      code: "CAPACITY_BELOW_CONFIRMED",
      title: "Capacity below confirmed",
      detail: "Capacity cannot be lower than confirmed registrations.",
    }),
  },
};
