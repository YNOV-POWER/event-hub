import type { Metadata } from "next";
import { api } from "@/api/client";
import { EventDetailPage } from "./EventDetailPage";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const canonical = `/events/${id}`;
  try {
    const { data: event } = await api.getEvent(id);
    const description = event.description?.slice(0, 160) ?? "Événement sur EventHub.";
    return {
      title: `${event.title} · EventHub`,
      description,
      alternates: { canonical },
      openGraph: {
        type: "article",
        title: event.title,
        description,
        url: canonical,
        ...(event.imageUrl ? { images: [{ url: event.imageUrl }] } : {}),
      },
    };
  } catch {
    return { alternates: { canonical } };
  }
}

export default async function EventDetailRoutePage({ params }: Props) {
  const { id } = await params;
  return <EventDetailPage eventId={id} />;
}