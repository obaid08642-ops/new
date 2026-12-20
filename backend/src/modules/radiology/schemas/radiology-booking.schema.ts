import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type RadiologyBookingDocument = RadiologyBooking & Document;

// The explicit collection name is load-bearing (M-03b fix, 2026-12-05): the M-01 market plugin resolves
// scoped collections by this name — a name-derived schema is invisible to it and its rows are born
// without market_id, which the market-scoped booking lists then hide.
@Schema({ timestamps: true, collection: 'radiologycenterbookings' })
export class RadiologyBooking {
  /** Public UUID used by apps/providers to reference the booking (mongo _id stays internal). */
  @Prop({ type: String, unique: true, index: true })
  id: string;

  @Prop({ type: Types.ObjectId, ref: 'Appointment', default: null, index: true })
  parent_appointment_id: Types.ObjectId; // Referring medical appointment ID

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  patient_id: Types.ObjectId;

  /** Bound when a center accepts the booking (null while pending acceptance). */
  @Prop({ type: Types.ObjectId, ref: 'User', default: null, index: true })
  radiology_center_id: Types.ObjectId;

  @Prop({ required: true, enum: ['IN_CENTER', 'MOBILE_HOME_VISIT'], default: 'IN_CENTER' })
  delivery_mode: string;

  @Prop() referring_doctor_id?: string;
  /** P17-17.5: UTM campaign attribution (utm_source/medium/campaign/term/content). */
  @Prop({ type: Object, required: false }) attribution?: Record<string, string>;
  @Prop({ required: true })
  scan_type_code: string; // e.g., 'RAD-MRI-BRAIN'

  @Prop({ required: true })
  scan_name_ar: string;

  @Prop({ required: true })
  scan_name_en: string;

  @Prop({ type: String, default: null })
  allocated_machine_id: string; // Bound in Screen 2 to prevent hardware race conditions

  @Prop({
    type: String,
    // Center vocabulary + full ops vocabulary (RadiologyBookingState) — the two
    // radiology booking systems share this collection, so both must be writable.
    enum: [
      'PENDING_ACCEPTANCE', 'ACCEPTED', 'CHECKED_IN', 'SCANNING_COMPLETED', 'REPORT_UPLOADED', 'CANCELLED',
      'NEW_REQUEST', 'PENDING_INSURANCE', 'WAITING_COPAY', 'CONFIRMED', 'ARRIVED_CHECKIN',
      'IN_SCANNING', 'REPORT_DRAFT', 'UNDER_REVIEW', 'REPORT_READY', 'SCAN_ABORTED',
    ],
    default: 'PENDING_ACCEPTANCE',
    index: true
  })
  status: string;

  @Prop({ type: String, default: null })
  clinical_impression_report: string; // Written on Screen 3

  @Prop({ type: [String], default: [] })
  scanned_files_s3_urls: string[]; // Uploaded DICOM or ZIP file paths

  @Prop({ type: String, default: null })
  signed_report_pdf_url: string; // Standard PDF signed report

  @Prop({ type: String, default: null })
  report_storage_object_id: string;

  @Prop({ type: [String], default: [] })
  scan_storage_object_ids: string[];
}
export const RadiologyBookingSchema = SchemaFactory.createForClass(RadiologyBooking);
