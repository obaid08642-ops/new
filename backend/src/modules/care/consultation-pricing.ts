import { BadRequestException } from '@nestjs/common';
import { consultationFees } from '../../common/provider-home-fees';
import { fromHalalas, sumHalalas, toHalalas } from '../../common/money';

/** Platform fee schedule (SAR). Move to DB/config when admin dashboard supports it. */
export const PLATFORM_FEES = {
  service_fee: 15,           // flat service fee for all bookings
  home_visit_fee: 100,       // additional fee for home visits
  transportation_fee: 50,    // transportation surcharge for home visits
};

export type ConsultationServiceType = 'clinic' | 'video' | 'home';

/**
 * What a consultation costs: the doctor's price for the visit type, the platform fee, and for a home visit the home-visit and
 * transport fees (the doctor's own when set at registration, else the platform's). The booking and the quote both call this, so the
 * figure shown is the figure charged.
 */
export function consultationPricing(doctor: any, serviceType: ConsultationServiceType) {
  const priceMap: Record<ConsultationServiceType, number | undefined> = {
    clinic: doctor?.price_clinic,
    video: doctor?.price_online,
    home: doctor?.price_home,
  };
  const price = priceMap[serviceType];
  if (price === undefined || price === null) throw new BadRequestException(`no price configured for service_type=${serviceType}`);
  const { service_fee, home_visit_fee, transportation_fee } = consultationFees(doctor, serviceType, PLATFORM_FEES);
  // FP-B-07: convert each line to integer minor units first; the total is their integer sum, so 100.10 + 15.20 can never
  // drift to 115.30000000000001 in the figure shown or charged. Legacy double fields derive from the integers.
  let price_halalas: number, service_fee_halalas: number, home_visit_fee_halalas: number, transportation_fee_halalas: number;
  try {
    price_halalas = toHalalas(Number(price));
    service_fee_halalas = toHalalas(service_fee);
    home_visit_fee_halalas = toHalalas(home_visit_fee);
    transportation_fee_halalas = toHalalas(transportation_fee);
  } catch {
    throw new BadRequestException(`invalid price configured for service_type=${serviceType}`);
  }
  const total_price_halalas = sumHalalas([price_halalas, service_fee_halalas, home_visit_fee_halalas, transportation_fee_halalas]);
  return {
    price: fromHalalas(price_halalas),
    service_fee: fromHalalas(service_fee_halalas),
    home_visit_fee: fromHalalas(home_visit_fee_halalas),
    transportation_fee: fromHalalas(transportation_fee_halalas),
    total_price: fromHalalas(total_price_halalas),
    price_halalas,
    service_fee_halalas,
    home_visit_fee_halalas,
    transportation_fee_halalas,
    total_price_halalas,
  };
}
