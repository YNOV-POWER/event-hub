import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import {
  organizerDashboardEmptyHandler,
  organizerDashboardErrorHandler,
  organizerDashboardSuccessHandler,
} from "@/mocks/handlers";
import { OrganizerDashboardPage } from "./OrganizerDashboardPage";

const meta = {
  title: "Pages/OrganizerDashboardPage (MSW)",
  component: OrganizerDashboardPage,
  tags: ["autodocs"],
  parameters: {
    nextjs: {
      appDirectory: true,
      navigation: {
        pathname: "/dashboard",
        query: {},
      },
    },
  },
} satisfies Meta<typeof OrganizerDashboardPage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Success: Story = {
  parameters: {
    msw: [organizerDashboardSuccessHandler],
  },
};

export const Empty: Story = {
  parameters: {
    msw: [organizerDashboardEmptyHandler],
  },
};

export const ServerError500: Story = {
  parameters: {
    msw: [organizerDashboardErrorHandler],
  },
};
