import { Suspense } from "react";
import { EventGrid } from "@/components/events/EventGrid";
import { EventListPage } from "./EventListPage";
export const metadata = {
    title: "Catalogue des événements · EventHub",
    description: "Découvrez et inscrivez-vous aux événements.",
    alternates: { canonical: "/events" },
    openGraph: {
        title: "Catalogue des événements · EventHub",
        description: "Découvrez et inscrivez-vous aux événements.",
        url: "/events",
    },
};
export default function EventsRoutePage() {
  return (
    <Suspense fallback={<EventGrid events={[]} isLoading skeletonCount={6} />}>
      <EventListPage />
    </Suspense>
  );
}
