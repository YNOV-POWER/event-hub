/**
 * En-têtes de sécurité HTTP appliqués à toutes les réponses du serveur Next.js (SCRUM-53).
 * CSP sans nonce (cf. guide Next.js « Content Security Policy » > « Without Nonces ») :
 * conserve le rendu statique/ISR ; `'unsafe-eval'` et WebSocket HMR uniquement en développement.
 */
export interface SecurityHeadersOptions {
  readonly isDev: boolean;
  /** Valeur de `NEXT_PUBLIC_API_BASE_URL` : si elle est absolue, son origine est autorisée en `connect-src`. */
  readonly apiBaseUrl?: string | undefined;
}

export interface HeaderEntry {
  readonly key: string;
  readonly value: string;
}

function apiOrigin(apiBaseUrl: string | undefined): string | null {
  if (!apiBaseUrl || apiBaseUrl.startsWith("/")) return null;
  try {
    const url = new URL(apiBaseUrl);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

export function buildContentSecurityPolicy({ isDev, apiBaseUrl }: SecurityHeadersOptions): string {
  const connectSrc = ["'self'"];
  const origin = apiOrigin(apiBaseUrl);
  if (origin) connectSrc.push(origin);
  if (isDev) connectSrc.push("ws:");

  const directives = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src ${connectSrc.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (!isDev) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

export function buildSecurityHeaders(options: SecurityHeadersOptions): HeaderEntry[] {
  const headers: HeaderEntry[] = [
    { key: "Content-Security-Policy", value: buildContentSecurityPolicy(options) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    },
  ];
  if (!options.isDev) {
    headers.push({ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" });
  }
  return headers;
}
