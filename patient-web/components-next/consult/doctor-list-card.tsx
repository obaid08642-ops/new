import { DoctorCard } from "@/components-next/ui-generated/components/Cards";
import type { ConsultMode } from "@/components-next/ui-generated/components/contract";
import { formatPrice } from "@/lib/format-price";
import { DoctorFacts } from "./doctor-sections";
import { LocalTimeLine } from "./local-time-line";
import { optimizedImageSrc } from "@/lib/media/optimized-image";

export type DoctorListCardProps = {
  locale: string;
  href: string;
  name: string;
  grade?: string;
  specialty?: string;
  place?: string;
  modes: Array<{ mode: ConsultMode; label: string }>;
  /** Only with a real count of reviews: a rating without one is not drawn. */
  rating?: { value: number; count: number };
  /** The doctor's next free time as the server sent it; written for the reader (zone and language) after the page is on screen. */
  nextSlotIso?: string;
  price?: number;
  /** The resolved market's currency code (the page resolves it); absent = the launch currency. */
  currency?: string;
  bookLabel: string;
  /** The verified seal's accessible name; given only for an admin-approved, licence-verified doctor. */
  verifiedLabel?: string;
  /** The doctor's own photo (2-web#3); the card draws its initials frame without one. */
  photoSrc?: string;
  /** The accessible name of the "available now" dot; given only when the server says the doctor is online (`is_online`). */
  availableLabel?: string;
  /** Short facts the server sent (years, gender, insurance, average wait), drawn under the card; none are invented. */
  facts?: string[];
  factsLabel?: string;
};

/**
 * One doctor as canvas/Consult draws it (the shared DoctorCard): the whole card is the link to the doctor's page. A SERVER
 * component: the card is plain markup, so no card code, no image runtime and no class map reach the browser (the doctors page
 * is at its Lighthouse script budget). The next free time is the one client island: it is written in the reader's own time
 * zone once the page is on screen, as the order dates are.
 */
export function DoctorListCard({ locale, currency, href, name, grade, specialty, place, modes, rating, nextSlotIso, price, bookLabel, verifiedLabel, photoSrc, availableLabel, facts = [], factsLabel = "" }: DoctorListCardProps) {
  // the next free time is written in the reader's own time zone after the page is on screen: a small client island, not the whole card
  const nextSlot = nextSlotIso && !Number.isNaN(new Date(nextSlotIso).getTime()) ? <LocalTimeLine iso={nextSlotIso} locale={locale} /> : undefined;
  const money = price !== undefined ? formatPrice(locale, price, currency) : undefined;
  return (
    <>
    <DoctorCard
      href={href}
      name={name}
      grade={grade}
      specialty={specialty}
      place={place}
      modes={modes}
      rating={rating}
      locale={locale}
      nextSlot={nextSlot}
      price={money?.amount}
      currency={money?.currency}
      bookLabel={bookLabel}
      verifiedLabel={verifiedLabel}
      photoSrc={optimizedImageSrc(photoSrc, 128)}
      availableLabel={availableLabel}
    />
    <DoctorFacts label={factsLabel} items={facts} />
    </>
  );
}
