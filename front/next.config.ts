import type { NextConfig } from "next";
import { buildSecurityHeaders } from "./src/security/headers";

/**
 * Proxy de développement permettant de basculer sans changement de code applicatif :
 * - Mode 100 % back réel (défaut) : API_EVENTS_BASE=http://127.0.0.1:3000/api
 * - Mode mock (Prism optionnel)   : API_EVENTS_BASE=http://127.0.0.1:4010
 *
 * Note : le Back Express monte ses routes sous `/api` (`/api/events`), tandis que
 * Prism sert les chemins OpenAPI sans le préfixe `servers[].url` (`/events`).
 */
const apiBase = (
  process.env["API_BASE_URL"] ??
  process.env["API_EVENTS_BASE"] ??
  "http://127.0.0.1:3000/api"
).replace(/\/+$/, "");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: buildSecurityHeaders({
          isDev: process.env.NODE_ENV === "development",
          apiBaseUrl: process.env["NEXT_PUBLIC_API_BASE_URL"],
        }),
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${apiBase}/:path*`,
      },
    ];
  },
};

export default nextConfig;
