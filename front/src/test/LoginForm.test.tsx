import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/api/client";
import { ApiError } from "@/api/errors";
import { AuthProvider } from "@/auth/auth-context";
import { getSafeRedirect } from "@/auth/safe-redirect";
import LoginPage from "@/app/login/page";
import { LoginForm } from "@/components/auth/LoginForm";
import { Alert } from "@/components/ui/Alert";
import { expectNoA11yViolations } from "./a11y";

const pushMock = vi.fn();
let currentSearch = "";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn() }),
  usePathname: () => "/login",
  useSearchParams: () => new URLSearchParams(currentSearch),
}));

const invalidCredentials = new ApiError({
  status: 401,
  code: "INVALID_CREDENTIALS",
  title: "Invalid credentials",
  detail: "Email or password is incorrect.",
});

describe("LoginForm (US02)", () => {
  it("envoie l'email et le mot de passe saisis", async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    const { container } = render(<LoginForm onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText("Email"), "ada@example.com");
    await user.type(screen.getByLabelText("Mot de passe"), "correct horse");
    await user.click(screen.getByRole("button", { name: "Se connecter" }));

    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      email: "ada@example.com",
      password: "correct horse",
    });
    await expectNoA11yViolations(container);
  });

  it("bloque l'envoi tant que les champs sont invalides", async () => {
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<LoginForm onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText("Email"), "pas-un-email");
    await user.click(screen.getByRole("button", { name: "Se connecter" }));

    expect(await screen.findByText("Veuillez saisir une adresse email valide.")).toBeVisible();
    expect(screen.getByText("Veuillez saisir votre mot de passe.")).toBeVisible();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("affiche un message générique sur 401, à la place du bandeau contextuel", async () => {
    const { container } = render(
      <LoginForm
        serverError={invalidCredentials}
        notice={<Alert tone="success">Compte créé. Vous pouvez vous connecter.</Alert>}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Email ou mot de passe incorrect.");
    expect(screen.queryByText(/Compte créé/)).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("désactive le bouton pendant la requête", () => {
    render(<LoginForm isSubmitting onSubmit={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Connexion…" })).toBeDisabled();
  });
});

describe("LoginPage (connexion réelle POST /api/auth/login)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    pushMock.mockReset();
    currentSearch = "next=%2Fdashboard";
  });

  it("authentifie l'utilisateur via api.login et redirige vers next", async () => {
    const loginSpy = vi.spyOn(api, "login").mockResolvedValueOnce({
      data: {
        accessToken: "jwt-real-token",
        tokenType: "Bearer",
        expiresIn: 3600,
        user: {
          id: "00000000-0000-4000-8100-000000000001",
          displayName: "Grace",
          role: "ORGANIZER",
        },
      },
    });
    const user = userEvent.setup();

    render(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>,
    );

    await user.type(screen.getByLabelText("Email"), "Grace@Example.com");
    await user.type(screen.getByLabelText("Mot de passe"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Se connecter" }));

    await waitFor(() => {
      expect(loginSpy).toHaveBeenCalledWith({
        email: "grace@example.com",
        password: "correct horse battery",
      });
      expect(pushMock).toHaveBeenCalledWith("/dashboard");
    });
  });

  it("affiche 401 INVALID_CREDENTIALS sans bannière session expirée", async () => {
    vi.spyOn(api, "login").mockRejectedValueOnce(invalidCredentials);
    const user = userEvent.setup();

    render(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>,
    );

    await user.type(screen.getByLabelText("Email"), "ada@example.com");
    await user.type(screen.getByLabelText("Mot de passe"), "wrong-password");
    await user.click(screen.getByRole("button", { name: "Se connecter" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Email ou mot de passe incorrect.");
    expect(screen.queryByText(/session a expiré/i)).not.toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
  });
});

describe("getSafeRedirect", () => {
  it.each([
    ["/me/registrations", "/me/registrations"],
    ["/events?page=2#top", "/events?page=2#top"],
    [null, "/events"],
    ["", "/events"],
    ["//evil.example", "/events"],
    ["/\\evil.example", "/events"],
    ["/\t/evil.example", "/events"],
    ["https://evil.example", "/events"],
    ["javascript:alert(1)", "/events"],
  ])("%j donne %s", (next, expected) => {
    expect(getSafeRedirect(next)).toBe(expected);
  });
});
