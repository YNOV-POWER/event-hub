import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/api/client";
import { RegistrantsPage } from "@/app/admin/events/[id]/registrations/RegistrantsPage";
import { AuthProvider } from "@/auth/auth-context";
import { RegistrantsView } from "@/components/organizer/RegistrantsView";
import { buildCsv, toFileSlug } from "@/i18n/csv";
import {
  MOCK_EMPTY_ORGANIZER_EVENT,
  MOCK_EVENT_REGISTRANTS,
  MOCK_EVENT_REGISTRANTS_RESPONSE,
  PUBLISHED_ORGANIZER_EVENT,
} from "@/mocks/fixtures";
import { expectNoA11yViolations } from "./a11y";

const replaceMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: replaceMock }),
  usePathname: () => `/admin/events/${PUBLISHED_ORGANIZER_EVENT.id}/registrations`,
  useSearchParams: () => new URLSearchParams("page=1"),
}));

const handlers = {
  onPageChange: vi.fn(),
  onExport: vi.fn(),
  onCopyLink: vi.fn(),
};

describe("RegistrantsView (écran 09, US15 / US23)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    replaceMock.mockReset();
  });

  it("affiche les indicateurs et la première page des inscrits avec pagination serveur", async () => {
    const user = userEvent.setup();
    const onExport = vi.fn();
    const { container } = render(
      <RegistrantsView
        {...handlers}
        event={PUBLISHED_ORGANIZER_EVENT}
        registrants={MOCK_EVENT_REGISTRANTS_RESPONSE.data}
        meta={MOCK_EVENT_REGISTRANTS_RESPONSE.meta}
        page={1}
        pageSize={6}
        onExport={onExport}
      />,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Inscrits · TypeScript Workshop" }),
    ).toBeVisible();
    expect(screen.getByText("18 / 30")).toBeVisible();
    expect(screen.getByText(/60\s% de remplissage/)).toBeVisible();

    const table = screen.getByRole("table", { name: "Inscrits de TypeScript Workshop" });
    expect(within(table).getAllByRole("row")).toHaveLength(7);
    expect(within(table).getByText("Ada Lovelace")).toBeVisible();
    expect(within(table).getByText("Attente · 1ʳᵉ")).toBeVisible();
    expect(screen.getByText("Affichage 1–6 sur 22")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Exporter en CSV" }));
    expect(onExport).toHaveBeenCalledOnce();
    await expectNoA11yViolations(container);
  });

  it("propose de copier le lien quand il n'y a aucun inscrit", async () => {
    const user = userEvent.setup();
    const onCopyLink = vi.fn();
    const { container } = render(
      <RegistrantsView
        {...handlers}
        event={MOCK_EMPTY_ORGANIZER_EVENT}
        registrants={[]}
        page={1}
        pageSize={6}
        onCopyLink={onCopyLink}
      />,
    );

    expect(screen.getByText("Aucun inscrit pour l'instant")).toBeVisible();
    expect(screen.getByRole("button", { name: "Exporter en CSV" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Copier le lien" }));
    expect(onCopyLink).toHaveBeenCalledOnce();
    await expectNoA11yViolations(container);
  });

  it("refuse l'accès à un autre organisateur", async () => {
    const { container } = render(
      <RegistrantsView
        {...handlers}
        event={PUBLISHED_ORGANIZER_EVENT}
        registrants={[]}
        page={1}
        pageSize={6}
        isForbidden
      />,
    );

    expect(screen.getByText("Accès refusé")).toBeVisible();
    expect(screen.getByRole("link", { name: "Retour" })).toHaveAttribute("href", "/me/events");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
  });
  it("charge les inscrits via l'API et déclenche l'export CSV serveur dans RegistrantsPage", async () => {
    const getEventSpy = vi
      .spyOn(api, "getEvent")
      .mockResolvedValueOnce({ data: PUBLISHED_ORGANIZER_EVENT });
    const listRegSpy = vi
      .spyOn(api, "listEventRegistrations")
      .mockResolvedValueOnce(MOCK_EVENT_REGISTRANTS_RESPONSE);
    const exportSpy = vi
      .spyOn(api, "exportEventRegistrationsCsv")
      .mockResolvedValueOnce({
        csv: "\uFEFFdisplayName,email\r\nAda,ada@example.com\r\n",
        filename: "registrations-typescript-workshop.csv",
      });

    const createObjectUrlSpy = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:mock-csv");
    const revokeObjectUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <RegistrantsPage eventId={PUBLISHED_ORGANIZER_EVENT.id} />
        </AuthProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Ada Lovelace")).toBeVisible();
    expect(getEventSpy).toHaveBeenCalledWith(PUBLISHED_ORGANIZER_EVENT.id, expect.any(AbortSignal));
    expect(listRegSpy).toHaveBeenCalledWith(
      PUBLISHED_ORGANIZER_EVENT.id,
      { page: 1, pageSize: 6 },
      expect.any(AbortSignal),
    );
    expect(MOCK_EVENT_REGISTRANTS).toHaveLength(22);

    await user.click(screen.getByRole("button", { name: "Exporter en CSV" }));
    await waitFor(() => {
      expect(exportSpy).toHaveBeenCalledWith(PUBLISHED_ORGANIZER_EVENT.id);
    });
    expect(createObjectUrlSpy).toHaveBeenCalledOnce();
    expect(anchorClickSpy).toHaveBeenCalledOnce();
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith("blob:mock-csv");
  });
});

describe("Export CSV des inscrits", () => {
  it("échappe les séparateurs et neutralise les formules", () => {
    expect(
      buildCsv([
        ["Participant", "Email"],
        ['Ada "Countess" Lovelace', "=HYPERLINK(\"x\")"],
        ["Alan; Turing", "@cmd"],
      ]),
    ).toBe(
      String.fromCharCode(0xfeff) +
        'Participant;Email\r\n"Ada ""Countess"" Lovelace";"\'=HYPERLINK(""x"")"\r\n"Alan; Turing";\'@cmd\r\n',
    );
  });

  it("produit un nom de fichier lisible", () => {
    expect(toFileSlug("Conférence Accessibilité Web")).toBe("conference-accessibilite-web");
    expect(toFileSlug("!!!")).toBe("evenement");
  });
});
