/**
 * Doctor profile completeness grading — SEO Phase 3, item 3.5 (gap G-6).
 *
 * Design: SEO-FOUNDATION-PLAN.md Phase 3 ("Doctor completeness grading") and
 * SEO-EXECUTION-SPEC.md §H decision 4 (recommendation: completeness-tiered —
 * complete ⇒ indexed; thin ⇒ reachable and bookable but noindex). The grader is
 * a pure function over the public doctor entity's own fields, as normalized by
 * the page's own mapper (`extractDoctors` in lib/api/doctors.ts): photo, bio,
 * fees, specialty, location, ratings volume. It is applied in the doctor page's
 * `generateMetadata` ONLY — the page itself stays reachable and bookable
 * whatever the grade, and no other surface (sitemap, llms, app) reads it.
 *
 * ACTIVATION GATE — READ BEFORE FLIPPING:
 * `DOCTOR_INDEX_GRADING_ENABLED` ships **false**. While it is false,
 * `doctorIndexDecision` returns index:true for every existing doctor, so the
 * doctor page's metadata is byte-identical to the pre-grading behaviour.
 * The flag may be flipped only when BOTH recorded conditions hold:
 *   (a) the reviewer has signed off the threshold constants below
 *       (SEO-EXECUTION-SPEC.md §H decision 4), and
 *   (b) the production completeness distribution is known — how many real
 *       doctors fall thin under these thresholds — from the production count
 *       pull (Phase 0 owner checklist §4; the count-pull mechanism is
 *       tools/seo/count-pull.mjs, PR-SEO-0).
 * Flipping the constant is the activation act and rides its own reviewed PR.
 * The thresholds below are the executor's provisional values, documented here
 * so the sign-off reviews numbers, not intentions.
 *
 * Threshold rationale:
 * - A doctor page with no specialty or no fee at all is the "page with only a
 *   price number / no data" class seo.md 3.5 forbids indexing, so specialty
 *   and fees are HARD requirements, not scored dimensions alone.
 * - The remaining dimensions score: a profile is complete at
 *   DOCTOR_COMPLETENESS_MIN_SCORE of 6 dimensions (with both hard
 *   requirements met), so a strong profile missing exactly one soft dimension
 *   (e.g. no reviews yet) still indexes.
 * - Bio counts only at DOCTOR_COMPLETENESS_MIN_BIO_CHARS trimmed characters —
 *   a name-repeating stub is not a bio.
 * - Ratings volume counts at DOCTOR_COMPLETENESS_MIN_REVIEWS reviews — one or
 *   two early reviews are not yet a ratings signal.
 */

/** Activation flag — see the gate in the module header. Ships false. */
export const DOCTOR_INDEX_GRADING_ENABLED = false;

/** Minimum scored dimensions (of 6) for a complete profile. Provisional — reviewer sign-off gate. */
export const DOCTOR_COMPLETENESS_MIN_SCORE = 5;
/** Minimum trimmed bio length for the bio dimension. Provisional — reviewer sign-off gate. */
export const DOCTOR_COMPLETENESS_MIN_BIO_CHARS = 120;
/** Minimum review count for the ratings-volume dimension. Provisional — reviewer sign-off gate. */
export const DOCTOR_COMPLETENESS_MIN_REVIEWS = 3;

/**
 * The grader's input: the public doctor entity's completeness-bearing fields,
 * in the shape the page's own mapper (`DoctorRow`) carries them. Every field
 * is optional because the public payload omits what the doctor never supplied —
 * an absent field is exactly what "thin" means here.
 */
export interface DoctorCompletenessInput {
  photo?: string;
  bio?: string;
  /** The first positive fee across visit types, as the mapper computes it. */
  price?: number;
  prices?: { clinic?: number; video?: number; home?: number };
  specialty?: string;
  city?: string;
  district?: string;
  facility?: string;
  facilityAr?: string;
  facilityEn?: string;
  facilityNameAr?: string;
  facilityNameEn?: string;
  clinicAddress?: string;
  location?: { lat: number; lng: number };
  /** Ratings volume: the public review count. */
  reviews?: number;
}

export interface DoctorCompletenessDimensions {
  photo: boolean;
  bio: boolean;
  fees: boolean;
  specialty: boolean;
  location: boolean;
  ratingsVolume: boolean;
}

export interface DoctorCompletenessGrade {
  dimensions: DoctorCompletenessDimensions;
  /** How many of the six dimensions are present (0–6). */
  score: number;
  /** Complete = both hard requirements (specialty, fees) + score at the threshold. */
  complete: boolean;
}

const nonEmpty = (value?: string): boolean => typeof value === "string" && value.trim().length > 0;
const positive = (value?: number): boolean => typeof value === "number" && value > 0;

/** Grade one public doctor entity. Pure: no I/O, no locale, no clock. */
export function gradeDoctorCompleteness(input: DoctorCompletenessInput | null | undefined): DoctorCompletenessGrade {
  const d = input ?? {};
  const dimensions: DoctorCompletenessDimensions = {
    photo: nonEmpty(d.photo),
    bio: typeof d.bio === "string" && d.bio.trim().length >= DOCTOR_COMPLETENESS_MIN_BIO_CHARS,
    fees: positive(d.price) || positive(d.prices?.clinic) || positive(d.prices?.video) || positive(d.prices?.home),
    specialty: nonEmpty(d.specialty),
    location:
      nonEmpty(d.city) ||
      nonEmpty(d.district) ||
      nonEmpty(d.facility) ||
      nonEmpty(d.facilityAr) ||
      nonEmpty(d.facilityEn) ||
      nonEmpty(d.facilityNameAr) ||
      nonEmpty(d.facilityNameEn) ||
      nonEmpty(d.clinicAddress) ||
      (d.location != null && typeof d.location.lat === "number" && typeof d.location.lng === "number"),
    ratingsVolume: typeof d.reviews === "number" && d.reviews >= DOCTOR_COMPLETENESS_MIN_REVIEWS,
  };
  const score = Object.values(dimensions).filter(Boolean).length;
  return {
    dimensions,
    score,
    complete: dimensions.specialty && dimensions.fees && score >= DOCTOR_COMPLETENESS_MIN_SCORE,
  };
}

export interface DoctorIndexDecision {
  /** The `robots.index` value for the canonical doctor page. */
  index: boolean;
  /** True when grading actually decided (the activation flag was on). */
  graded: boolean;
  grade: DoctorCompletenessGrade;
}

/**
 * The indexing decision the doctor page's generateMetadata consumes.
 * With grading disabled (the shipped state) every existing doctor indexes —
 * the pre-grading behaviour. The `gradingEnabled` parameter exists so tests
 * can prove the graded behaviour without flipping the shipped constant.
 */
export function doctorIndexDecision(
  input: DoctorCompletenessInput | null | undefined,
  gradingEnabled: boolean = DOCTOR_INDEX_GRADING_ENABLED,
): DoctorIndexDecision {
  const grade = gradeDoctorCompleteness(input);
  if (!gradingEnabled) return { index: true, graded: false, grade };
  return { index: grade.complete, graded: true, grade };
}
