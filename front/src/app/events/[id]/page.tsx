import type { Metadata } from "next";
import { getEventServer } from "@/api/server";
import { EventDetailPage } from "./EventDetailPage";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const canonical = `/events/${id}`;
  try {
    const res = await getEventServer(id);
    if (!res) return { alternates: { canonical } };
    const event = res.data;
    const description = event.description.slice(0, 160);
    return {
      title: `${event.title} · EventHub`,
      description,
      alternates: { canonical },
      openGraph: {
        type: "article",
        siteName: "EventHub",
        locale: "fr_FR",
        title: event.title,
        description,
        url: canonical,
      },
    };
  } catch (error) {
    // Journal serveur minimal : jamais l'objet d'erreur complet (stack, URL interne, réponse brute)
    console.error("generateMetadata /events/[id] failed:", error instanceof Error ? error.name : "UnknownError");
    return { alternates: { canonical } };
  }
}

export default async function EventDetailRoutePage({ params }: Props) {
  const { id } = await params;
  return <EventDetailPage eventId={id} />;
}