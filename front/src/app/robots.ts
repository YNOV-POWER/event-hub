import type { MetadataRoute } from "next";

const BASE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const isProd = Boolean(process.env.NEXT_PUBLIC_SITE_URL);

export default function robots(): MetadataRoute.Robots {
    return {
        rules: isProd
            ? { userAgent: "*", allow: "/", disallow: ["/api/", "/dashboard/"] }
            : { userAgent: "*", disallow: "/" },
        sitemap: `${BASE}/sitemap.xml`,
    };
}