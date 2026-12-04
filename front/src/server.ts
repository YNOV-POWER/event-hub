import type { EventResponse } from "./client";

const API = process.env.API_EVENTS_BASE ?? "http://localhost:4000";

export async function getEventServer(id: string): Promise<EventResponse | null> {
    // eslint-disable-next-line no-restricted-globals -- appel serveur (SSR), URL absolue requise
    const res = await fetch(`${API}/events/${encodeURIComponent(id)}`, {
        next: { revalidate: 300 },
    });
    if (!res.ok) return null;
    return (await res.json()) as EventResponse;
}