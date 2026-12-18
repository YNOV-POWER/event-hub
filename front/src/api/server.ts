import type { EventResponse } from "./client";

const API = (process.env.API_EVENTS_BASE ?? "http://127.0.0.1:3000/api").replace(/\/+$/, "");

export async function getEventServer(id: string): Promise<EventResponse | null> {
    const res = await fetch(`${API}/events/${encodeURIComponent(id)}`, {
        next: { revalidate: 300 },
    });
    if (!res.ok) return null;
    return (await res.json()) as EventResponse;
}