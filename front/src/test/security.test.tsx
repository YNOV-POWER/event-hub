import { act, render, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { api } from "@/api/client";
import { getApiErrorMessage } from "@/api/error-message";
import { ApiError, parseRetryAfter } from "@/api/errors";
import { configureHttpClient } from "@/api/http";
import { AuthProvider, useAuth } from "@/auth/auth-context";
import LoginPage from "@/app/login/page";
import { LoginForm } from "@/components/auth/LoginForm";
import { buildContentSecurityPolicy, buildSecurityHeaders } from "@/security/headers";

let currentSearch = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/login",
  useSearchParams: () => new URLSearchParams(currentSearch),
}));

const EVENT_ID = "00000000-0000-4000-8200-000000000001";
const t = i18n.t.bind(i18n);

function headerValue(headers: { key: string; value: string }[], key: string) {
  return headers.find((header) => header.key === key)?.value;
}

describe("Erreurs 429 / 413 du Back (SCRUM-52)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    configureHttpClient({ getToken: () => null, onUnauthorized: undefined });
  });

  it("expose Retry-After sur une 429 et l'affiche à l'utilisateur", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          type: "/problems/too-many-requests",
          title: "Too Many Requests",
          status: 429,
          detail: "Too many requests, please retry later.",
          code: "TOO_MANY_REQUESTS",
        }),
        { status: 429, headers: { "Content-Type": "application/problem+json", "Retry-After": "30" } },
      ),
    );

    const error = await api.getEvent(EVENT_ID).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("TOO_MANY_REQUESTS");
    expect((error as ApiError).retryAfterSeconds).toBe(30);
    expect(getApiErrorMessage(error as ApiError, t)).toContain("30 secondes");
  });

  it("traduit une 413 sans corps en PAYLOAD_TOO_LARGE", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("", { status: 413 }));

    const error = (await api.getEvent(EVENT_ID).catch((e: unknown) => e)) as ApiError;

    expect(error.code).toBe("PAYLOAD_TOO_LARGE");
    expect(error.retryAfterSeconds).toBeUndefined();
    expect(getApiErrorMessage(error, t)).toBe(t("errors.codes.PAYLOAD_TOO_LARGE"));
  });

  it("interprète Retry-After en secondes ou en date HTTP et ignore les valeurs invalides", () => {
    const now = Date.parse("2026-12-04T10:00:00Z");
    expect(parseRetryAfter("120", now)).toBe(120);
    expect(parseRetryAfter("Fri, 04 Dec 2026 10:01:00 GMT", now)).toBe(60);
    expect(parseRetryAfter("0", now)).toBeUndefined();
    expect(parseRetryAfter("soon", now)).toBeUndefined();
    expect(parseRetryAfter(null, now)).toBeUndefined();
  });

  it("affiche le délai d'attente dans le formulaire de connexion", () => {
    const serverError = new ApiError({
      status: 429,
      code: "TOO_MANY_REQUESTS",
      title: "Too Many Requests",
      detail: "Too many requests, please retry later.",
      retryAfterSeconds: 1,
    });
    render(<LoginForm serverError={serverError} onSubmit={() => undefined} />);

    expect(screen.getByText(/Nouvel essai possible dans 1 seconde\./)).toBeInTheDocument();
    expect(screen.queryByText(/please retry later/)).not.toBeInTheDocument();
  });
});

describe("Stockage du jeton (ADR 0002)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("garde le jeton en mémoire et l'envoie uniquement en Bearer", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              accessToken: "jwt-memory-token",
              tokenType: "Bearer",
              expiresIn: 3600,
              user: {
                id: "00000000-0000-4000-8100-000000000001",
                displayName: "Grace",
                role: "ORGANIZER",
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: {} }), { status: 200 }));
    const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;
    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(() =>
      result.current.signIn({ email: "grace@example.com", password: "correct horse battery" }),
    );
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current).not.toHaveProperty("token");

    await api.getEvent(EVENT_ID);
    const headers = fetchMock.mock.calls[1]![1]?.headers as Record<string, string>;
    const token = headers["Authorization"]?.replace(/^Bearer /, "");
    expect(token).toBe("jwt-memory-token");

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).not.toContain(token!);
  });
});

describe("En-têtes de sécurité du serveur Next.js", () => {
  it("applique une CSP stricte et HSTS en production", () => {
    const headers = buildSecurityHeaders({ isDev: false, apiBaseUrl: "/api" });
    const csp = headerValue(headers, "Content-Security-Policy")!;

    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("connect-src 'self';");
    expect(csp).not.toContain("unsafe-eval");
    expect(headerValue(headers, "X-Content-Type-Options")).toBe("nosniff");
    expect(headerValue(headers, "X-Frame-Options")).toBe("DENY");
    expect(headerValue(headers, "Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(headerValue(headers, "Strict-Transport-Security")).toContain("max-age=");
  });

  it("assouplit la CSP uniquement en développement (eval + HMR) sans HSTS", () => {
    const headers = buildSecurityHeaders({ isDev: true });

    expect(headerValue(headers, "Content-Security-Policy")).toContain("'unsafe-eval'");
    expect(headerValue(headers, "Content-Security-Policy")).not.toContain("upgrade-insecure-requests");
    expect(headerValue(headers, "Strict-Transport-Security")).toBeUndefined();
  });

  it("n'autorise en connect-src que l'origine HTTP(S) d'une API absolue", () => {
    expect(
      buildContentSecurityPolicy({ isDev: false, apiBaseUrl: "https://api.example.com/api" }),
    ).toContain("connect-src 'self' https://api.example.com;");
    expect(
      buildContentSecurityPolicy({ isDev: false, apiBaseUrl: "javascript:alert(1)" }),
    ).toContain("connect-src 'self';");
  });
});

describe("Session expirée (401)", () => {
  const wrapper = ({ children }: { children: ReactNode }) => <AuthProvider>{children}</AuthProvider>;

  afterEach(() => {
    vi.restoreAllMocks();
    configureHttpClient({ getToken: () => null, onUnauthorized: undefined });
    currentSearch = "";
  });

  function mock401() {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ code: "UNAUTHENTICATED", title: "Unauthorized" }), {
        status: 401,
      }),
    );
  }

  function mockLoginSuccess() {
    vi.spyOn(api, "login").mockResolvedValueOnce({
      data: {
        accessToken: "jwt-participant-token",
        tokenType: "Bearer",
        expiresIn: 3600,
        user: {
          id: "00000000-0000-4000-8100-000000000003",
          displayName: "Ada",
          role: "PARTICIPANT",
        },
      },
    });
  }

  it("ne signale pas d'expiration sur un 401 sans session active", async () => {
    mock401();
    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(() => api.getEvent(EVENT_ID).catch(() => undefined));

    expect(result.current.sessionExpired).toBe(false);
  });

  it("ne signale pas d'expiration sur un 401 INVALID_CREDENTIALS lors de la connexion", async () => {
    mock401();
    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(() =>
      result.current
        .signIn({ email: "ada@example.com", password: "wrong-password" })
        .catch(() => undefined),
    );

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.sessionExpired).toBe(false);
  });

  it("efface la session et signale l'expiration sur un 401 avec session active", async () => {
    mockLoginSuccess();
    mock401();
    const { result } = renderHook(() => useAuth(), { wrapper });
    await act(() =>
      result.current.signIn({ email: "ada@example.com", password: "correct horse battery" }),
    );

    await act(() => api.getEvent(EVENT_ID).catch(() => undefined));

    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.sessionExpired).toBe(true);
  });

  it("affiche le bandeau une seule fois puis le réinitialise", async () => {
    mockLoginSuccess();
    mock401();
    function Harness({ showLogin }: { showLogin: boolean }) {
      const auth = useAuth();
      return (
        <>
          <button
            type="button"
            onClick={() =>
              void auth.signIn({ email: "ada@example.com", password: "correct horse battery" })
            }
          >
            login
          </button>
          <span data-testid="expired">{String(auth.sessionExpired)}</span>
          {showLogin ? <LoginPage /> : null}
        </>
      );
    }
    const { rerender } = render(<Harness showLogin={false} />, { wrapper });
    await act(async () => {
      screen.getByText("login").click();
    });
    await act(() => api.getEvent(EVENT_ID).catch(() => undefined));
    expect(screen.getByTestId("expired")).toHaveTextContent("true");

    rerender(<Harness showLogin />);
    expect(await screen.findByText(t("login.sessionExpiredBanner"))).toBeInTheDocument();
    expect(screen.getByTestId("expired")).toHaveTextContent("false");

    rerender(<Harness showLogin={false} />);
    currentSearch = "registered=1";
    rerender(<Harness showLogin />);
    expect(await screen.findByText(t("login.accountCreatedBanner"))).toBeInTheDocument();
    expect(screen.queryByText(t("login.sessionExpiredBanner"))).not.toBeInTheDocument();
  });
});
