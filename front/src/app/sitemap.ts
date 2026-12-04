import type { MetadataRoute } from "next";
import { api, type EventItem } from "@/api/client";

const BASE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

export const revalidate = 3600;

async function getAllEvents(): Promise<EventItem[]> {
    const all: EventItem[] = [];
    try {
        for (let page = 1; page <= 50; page++) {
            const res = await api.listEvents({ page, pageSize: 100 });
            all.push(...res.data);
            if (page >= res.meta.totalPages) break;
        }
    } catch {
        // API indisponible au build : on garde les pages fixes
    }
    return all;
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
    const statics = ["", "/events", "/login", "/register"].map((p) => ({
        url: `${BASE}${p}`,
        lastModified: new Date(),
    }));

    const events = (await getAllEvents()).map((e) => ({
        url: `${BASE}/events/${e.id}`,
        lastModified: e.updatedAt ? new Date(e.updatedAt) : undefined,
    }));

    return [...statics, ...events];
}