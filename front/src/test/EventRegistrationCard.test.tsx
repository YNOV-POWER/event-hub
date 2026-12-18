import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { EventItem, MyRegistrationItem } from "@/api/client";
import { ApiError } from "@/api/errors";
import {
  EventRegistrationCard,
  resolveRegistrationState,
  type RegistrationCardState,
} from "@/components/events/EventRegistrationCard";
import { CONFIRMED_REGISTRATION, FULL_EVENT, OPEN_EVENT } from "@/mocks/fixtures";
import { expectNoA11yViolations } from "./a11y";

const NOW_MS = new Date("2026-12-01T10:00:00.000Z").getTime();
const VIEWER_ID = "00000000-0000-4000-8100-000000000003";

function registrationFor(event: EventItem, overrides: Partial<MyRegistrationItem>): MyRegistrationItem {
  return { ...CONFIRMED_REGISTRATION, eventId: event.id, ...overrides };
}

function renderCard(
  state: RegistrationCardState,
  overrides: Partial<Parameters<typeof EventRegistrationCard>[0]> = {},
) {
  const handlers = {
    onRegister: vi.fn(),
    onRequestCancel: vi.fn(),
    onAddToCalendar: vi.fn(),
  };
  const view = render(
    <EventRegistrationCard
      event={OPEN_EVENT}
      state={state}
      loginHref="/login?next=%2Fevents%2F1"
      {...handlers}
      {...overrides}
    />,
  );
  return { ...view, ...handlers };
}

describe("resolveRegistrationState (US20)", () => {
  const base = {
    event: OPEN_EVENT,
    viewerId: VIEWER_ID,
    registration: null,
    isCheckingRegistration: false,
    nowMs: NOW_MS,
  };

  it("propose l'inscription tant qu'il reste des places", () => {
    expect(resolveRegistrationState(base)).toEqual({ kind: "open" });
  });

  it("propose la liste d'attente quand l'événement est complet", () => {
    expect(resolveRegistrationState({ ...base, event: FULL_EVENT })).toEqual({ kind: "full" });
  });

  it("affiche l'inscription confirmée ou la position en liste d'attente", () => {
    expect(
      resolveRegistrationState({
        ...base,
        registration: registrationFor(OPEN_EVENT, { status: "CONFIRMED", position: null }),
      }),
    ).toEqual({ kind: "confirmed" });
    expect(
      resolveRegistrationState({
        ...base,
        event: FULL_EVENT,
        registration: registrationFor(FULL_EVENT, { status: "WAITLISTED", position: 3 }),
      }),
    ).toEqual({ kind: "waitlisted", position: 3 });
  });

  it("ferme les inscriptions d'un événement annulé ou déjà commencé", () => {
    expect(resolveRegistrationState({ ...base, event: { ...OPEN_EVENT, status: "CANCELLED" } })).toEqual(
      { kind: "closed" },
    );
    expect(
      resolveRegistrationState({ ...base, nowMs: new Date(OPEN_EVENT.startsAt).getTime() }),
    ).toEqual({ kind: "closed" });
  });

  it("distingue le visiteur, l'organisateur et la vérification en cours", () => {
    expect(resolveRegistrationState({ ...base, viewerId: null })).toEqual({ kind: "visitor" });
    expect(resolveRegistrationState({ ...base, viewerId: OPEN_EVENT.organizer.id })).toEqual({
      kind: "owner",
    });
    expect(resolveRegistrationState({ ...base, isCheckingRegistration: true })).toEqual({
      kind: "checking",
    });
  });
});

describe("EventRegistrationCard (écran 05, états et variantes)", () => {
  it("inscrit en un clic et propose l'ajout au calendrier", async () => {
    const user = userEvent.setup();
    const { container, onRegister, onAddToCalendar } = renderCard({ kind: "open" });

    expect(screen.getByText("Gratuit")).toBeVisible();
    expect(screen.getByText("places restantes sur 30")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "S'inscrire" }));
    await user.click(screen.getByRole("button", { name: "Ajouter à mon calendrier" }));

    expect(onRegister).toHaveBeenCalledOnce();
    expect(onAddToCalendar).toHaveBeenCalledOnce();
    expect(screen.getByText("Désinscription possible jusqu'au début de l'événement.")).toBeVisible();
    await expectNoA11yViolations(container);
  });

  it("débloque la liste d'attente quand l'événement est complet", async () => {
    const user = userEvent.setup();
    const { container, onRegister } = renderCard({ kind: "full" }, { event: FULL_EVENT });

    expect(screen.getByText("Complet")).toBeVisible();
    const join = screen.getByRole("button", { name: "Rejoindre la liste d'attente" });
    expect(join).toBeEnabled();
    await user.click(join);

    expect(onRegister).toHaveBeenCalledOnce();
    expect(
      screen.getByText("Vous serez inscrit·e automatiquement si une place se libère."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Ajouter à mon calendrier" })).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("affiche la position en liste d'attente et permet de la quitter", async () => {
    const user = userEvent.setup();
    const { container, onRequestCancel } = renderCard(
      { kind: "waitlisted", position: 3 },
      { event: FULL_EVENT },
    );

    expect(screen.getByText("Liste d'attente")).toBeVisible();
    expect(screen.getByText("3ᵉ")).toBeVisible();
    expect(screen.getByText("Votre position dans la liste d'attente")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Quitter la liste" }));

    expect(onRequestCancel).toHaveBeenCalledOnce();
    await expectNoA11yViolations(container);
  });

  it("confirme l'inscription et permet de se désinscrire", async () => {
    const user = userEvent.setup();
    const { onRequestCancel } = renderCard({ kind: "confirmed" });

    expect(screen.getByText("Confirmée")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Vous êtes inscrit·e. À bientôt");
    expect(screen.queryByText("places restantes sur 30")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Me désinscrire" }));

    expect(onRequestCancel).toHaveBeenCalledOnce();
  });

  it("désactive le bouton pendant l'envoi et pendant la vérification", () => {
    const { rerender } = renderCard({ kind: "open" }, { isSubmitting: true });
    expect(screen.getByRole("button", { name: "Inscription…" })).toBeDisabled();

    rerender(
      <EventRegistrationCard
        event={OPEN_EVENT}
        state={{ kind: "checking" }}
        loginHref="/login"
        onRegister={vi.fn()}
        onRequestCancel={vi.fn()}
        onAddToCalendar={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "S'inscrire" })).toBeDisabled();
  });

  it("invite le visiteur à se connecter", () => {
    renderCard({ kind: "visitor" });

    expect(screen.getByRole("link", { name: "Se connecter pour s'inscrire" })).toHaveAttribute(
      "href",
      "/login?next=%2Fevents%2F1",
    );
    expect(screen.getByRole("link", { name: "Créer un compte" })).toHaveAttribute("href", "/register");
  });

  it("signale des inscriptions closes", () => {
    renderCard({ kind: "closed" });

    expect(screen.getByText("Inscriptions closes pour cet événement.")).toBeVisible();
    expect(screen.getByRole("button", { name: "S'inscrire" })).toBeDisabled();
  });

  it("oriente l'organisateur vers ses inscrits", () => {
    renderCard({ kind: "owner" });

    expect(screen.queryByRole("button", { name: "S'inscrire" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Voir les inscrits" })).toHaveAttribute(
      "href",
      `/admin/events/${OPEN_EVENT.id}/registrations`,
    );
  });

  it("affiche l'erreur renvoyée par le serveur", () => {
    renderCard(
      { kind: "open" },
      {
        serverError: new ApiError({
          status: 422,
          code: "REGISTRATION_CLOSED",
          title: "Registration closed",
          detail: "Registrations are closed for this event.",
        }),
      },
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Les inscriptions sont closes");
  });
});
