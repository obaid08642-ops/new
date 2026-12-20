import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { v4 as uuidv4 } from 'uuid';
import { trackingId, TRACK_PREFIX } from '../common/tracking';
import { healthFieldsPlugin } from '../common/health-fields';

/**
 * MedicalReport — a doctor / facility issued medical report (NOT a lab/radiology result).
 * Examples: discharge summary, clinic visit note, surgery report, second opinion, certificate.
 * Links to: consultation/appointment, lab/radiology bookings, prescription — all optional.
 */
export enum MedicalReportType {
  CLINIC_NOTE = 'clinic_note',
  DISCHARGE_SUMMARY = 'discharge_summary',
  SURGERY_REPORT = 'surgery_report',
  CONSULTATION_NOTE = 'consultation_note',
  SECOND_OPINION = 'second_opinion',
  MEDICAL_CERTIFICATE = 'medical_certificate',
  REFERRAL = 'referral',
  // DOC-12: the provider app's report chips for work/study, travel and chronic follow-up used to
  // reuse 'other'/'consultation_note', so the stored type could not tell those reports apart.
  WORK_STUDY_REPORT = 'work_study_report',
  TRAVEL_REPORT = 'travel_report',
  FOLLOW_UP_REPORT = 'follow_up_report',
  OTHER = 'other',
}

@Schema({ timestamps: true })
export class MedicalReport extends Document {
  @Prop({ required: true, unique: true, default: () => uuidv4() }) id: string;
  @Prop({ unique: true, default: () => trackingId(TRACK_PREFIX.medical_report) }) tracking_id: string;
  @Prop({ required: true, index: true }) patient_id: string;
  @Prop() patient_name?: string;
  @Prop({ required: true }) title_ar: string;
  @Prop() title_en?: string;
  @Prop({ required: true, enum: Object.values(MedicalReportType), default: MedicalReportType.CLINIC_NOTE }) report_type: MedicalReportType;
  @Prop() summary?: string;        // short summary visible in list
  @Prop() body?: string;           // full doctor's notes (markdown / plain text)
  @Prop() diagnosis?: string;
  @Prop() recommendations?: string;
  @Prop({ default: false }) critical: boolean;

  // Linked entities (any/all optional)
  @Prop({ index: true }) appointment_id?: string;
  @Prop({ index: true }) prescription_id?: string;
  @Prop({ index: true }) lab_booking_id?: string;
  @Prop({ index: true }) radiology_booking_id?: string;
  @Prop() doctor_id?: string;
  @Prop() doctor_name?: string;
  @Prop() facility_id?: string;
  @Prop() facility_name?: string;

  // Sick-leave certificate (PT-08, modules/sick-leave): written by SickLeaveService through the driver; declared here so the model, the encrypted-field registry
  // and the schema audit know them. `reason` (the doctor's wording) and `patient_national_id` are ciphertext at rest.
  @Prop() certificate_kind?: string;                       // 'sick_leave'
  @Prop({ type: Object }) sick_leave?: { start_date: Date; end_date: Date; duration_days: number };
  @Prop() serial?: string;                                 // SLC-<year>-<6 digits>, unique among certificates
  @Prop() verify_code?: string;                            // 8 characters, unique among certificates; behind the QR code
  @Prop() status?: string;                                 // 'issued' | 'revoked'
  @Prop() reason?: string;
  @Prop() patient_national_id?: string;
  @Prop() show_diagnosis?: boolean;
  @Prop() requested_by_patient?: boolean;
  @Prop() doctor_specialty_ar?: string;
  @Prop() doctor_specialty_en?: string;
  @Prop() doctor_license_no?: string;
  @Prop() consultation_at?: Date;
  @Prop() booking_ref?: string;
  @Prop() seha_ref?: string;                               // reserved for a later Seha link; empty today
  @Prop() revoked_at?: Date;
  @Prop() revoked_by?: string;
  @Prop() revoke_reason?: string;

  // Attachments (PDFs/images) — base64 like prescriptions / lab results
  @Prop({ default: [] }) attachments: any[]; // [{name, mime, base64}]

  @Prop() issued_at?: Date;
  @Prop({ default: false }) viewed_by_patient: boolean;
  @Prop() patient_viewed_at?: Date;

  // Patient-controlled sharing with specific doctors. Stores provider profile
  // ids (public identifiers); resolved to the doctor's account at read time.
  @Prop({ type: [String], default: [] }) shared_with_doctor_ids: string[];
  @Prop({ type: [Object], default: [] }) share_history: Array<{ doctor_id: string; doctor_name?: string; shared_at: Date; revoked_at?: Date }>;
}
export const MedicalReportSchema = SchemaFactory.createForClass(MedicalReport);
// 16.9: the report text is ciphertext at rest
MedicalReportSchema.plugin(healthFieldsPlugin, { registry: 'medicalreports' });
MedicalReportSchema.index({ patient_id: 1, createdAt: -1 });
MedicalReportSchema.index({ report_type: 1, patient_id: 1 });
// the reports of one visit (GET /medical-reports/mine?appointment_id=, GET /care/appointments/:id/outcomes)
MedicalReportSchema.index({ patient_id: 1, appointment_id: 1 });
