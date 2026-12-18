import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import {
  MOCK_EMPTY_ORGANIZER_EVENT,
  MOCK_EVENT_REGISTRANTS,
  PUBLISHED_ORGANIZER_EVENT,
} from "@/mocks/fixtures";
import { RegistrantsView } from "./RegistrantsView";

const noop = () => {};

const meta = {
  title: "Organizer/RegistrantsView",
  component: RegistrantsView,
  tags: ["autodocs"],
  parameters: { layout: "fullscreen" },
  args: {
    event: PUBLISHED_ORGANIZER_EVENT,
    registrants: MOCK_EVENT_REGISTRANTS,
    page: 1,
    pageSize: 6,
    onPageChange: noop,
    onExport: noop,
    onCopyLink: noop,
  },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 1248, margin: "0 auto", padding: "32px 24px" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof RegistrantsView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Empty: Story = {
  args: { event: MOCK_EMPTY_ORGANIZER_EVENT, registrants: [] },
};

export const Forbidden: Story = {
  args: { isForbidden: true, registrants: [] },
};

export const Loading: Story = {
  args: { isLoading: true },
};
