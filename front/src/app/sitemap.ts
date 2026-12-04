import type { MetadataRoute } from "next";

const BASE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export const revalidate = 3600; // régénéré toutes les heures

type EventItem = { id: string; updatedAt?: string };

async function getEvents(): Promise<EventItem[]> {
    try {
        const res = await fetch(`${API}/events`);
        if (!res.ok) return [];
        const data = await res.json();
        return Array.isArray(data) ? data : data.items ?? data.data ?? [];
    } catch {
        return [];
    }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
    const statics = ["", "/events", "/login", "/register"].map((p) => ({
        url: `${BASE}${p}`,
        lastModified: new Date(),
    }));

    const events = (await getEvents()).map((e) => ({
        url: `${BASE}/events/${e.id}`,
        lastModified: e.updatedAt ? new Date(e.updatedAt) : new Date(),
    }));

    return [...statics, ...events];
}