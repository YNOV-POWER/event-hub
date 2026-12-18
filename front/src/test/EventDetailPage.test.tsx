import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, type EventItem, type MyRegistrationItem } from "@/api/client";
import { EventDetailPage } from "@/app/events/[id]/EventDetailPage";
import { CONFIRMED_REGISTRATION, FULL_EVENT } from "@/mocks/fixtures";
import { expectNoA11yViolations } from "./a11y";

const VIEWER = {
  id: "00000000-0000-4000-8100-000000000003",
  displayName: "Ada",
  email: "ada@example.com",
  role: "PARTICIPANT" as const,
};

let currentUser: typeof VIEWER | null = VIEWER;

vi.mock("@/auth/auth-context", () => ({
  useAuth: () => ({ user: currentUser, isAuthenticated: currentUser !== null }),
}));

const FUTURE_FULL_EVENT: EventItem = {
  ...FULL_EVENT,
  startsAt: "2099-03-10T18:00:00.000Z",
  endsAt: "2099-03-10T21:00:00.000Z",
  waitlistCount: 2,
};

const WAITLISTED: MyRegistrationItem = {
  ...CONFIRMED_REGISTRATION,
  eventId: FUTURE_FULL_EVENT.id,
  status: "WAITLISTED",
  position: 3,
  promotedAt: null,
};

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <EventDetailPage eventId={FUTURE_FULL_EVENT.id} />
    </QueryClientProvider>,
  );
}

describe("EventDetailPage : liste d'attente (SCRUM-58, US20)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    currentUser = VIEWER;
  });

  it("rejoint puis quitte la liste d'attente d'un événement complet", async () => {
    const user = userEvent.setup();
    let myRegistrations: MyRegistrationItem[] = [];
    vi.spyOn(api, "getEvent").mockResolvedValue({ data: FUTURE_FULL_EVENT });
    const listSpy = vi
      .spyOn(api, "listMyRegistrations")
      .mockImplementation(() => Promise.resolve({ data: myRegistrations }));
    const registerSpy = vi.spyOn(api, "registerToEvent").mockImplementation(() => {
      myRegistrations = [WAITLISTED];
      return Promise.resolve({
        data: {
          id: WAITLISTED.id,
          eventId: FUTURE_FULL_EVENT.id,
          status: "WAITLISTED",
          position: 3,
          createdAt: WAITLISTED.createdAt,
        },
      });
    });
    const cancelSpy = vi.spyOn(api, "cancelMyRegistration").mockImplementation(() => {
      myRegistrations = [];
      return Promise.resolve();
    });

    const { container } = renderPage();

    const join = await screen.findByRole("button", { name: "Rejoindre la liste d'attente" });
    await waitFor(() => expect(join).toBeEnabled());
    expect(screen.getByText("2 personnes en liste d'attente")).toBeVisible();
    expect(listSpy).toHaveBeenCalledWith(expect.anything(), {
      status: "CONFIRMED,WAITLISTED",
      timeframe: "upcoming",
      pageSize: 100,
    });
    await expectNoA11yViolations(container);

    await user.click(join);

    expect(await screen.findByText("Votre position dans la liste d'attente")).toBeVisible();
    expect(screen.getByText("3ᵉ")).toBeVisible();
    expect(screen.getByText("Vous êtes 3ᵉ sur la liste d'attente")).toBeVisible();
    expect(registerSpy).toHaveBeenCalledWith(FUTURE_FULL_EVENT.id, undefined, {
      idempotencyKey: expect.any(String),
    });

    await user.click(screen.getByRole("button", { name: "Quitter la liste" }));
    const dialog = screen.getByRole("dialog", { name: /Quitter la liste d'attente/ });
    await user.click(within(dialog).getByRole("button", { name: "Quitter la liste" }));

    expect(
      await screen.findByRole("button", { name: "Rejoindre la liste d'attente" }),
    ).toBeVisible();
    expect(screen.getByText("Vous avez quitté la liste d'attente")).toBeVisible();
    expect(cancelSpy).toHaveBeenCalledWith(FUTURE_FULL_EVENT.id);
  });

  it("ne consulte pas les inscriptions d'un visiteur", async () => {
    currentUser = null;
    vi.spyOn(api, "getEvent").mockResolvedValue({ data: FUTURE_FULL_EVENT });
    const listSpy = vi.spyOn(api, "listMyRegistrations");

    renderPage();

    expect(
      await screen.findByRole("link", { name: "Se connecter pour s'inscrire" }),
    ).toHaveAttribute("href", `/login?next=${encodeURIComponent(`/events/${FUTURE_FULL_EVENT.id}`)}`);
    expect(listSpy).not.toHaveBeenCalled();
  });
});
