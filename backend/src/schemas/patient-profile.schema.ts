import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { v4 as uuid } from 'uuid';

@Schema({ timestamps: true, collection: 'patient_profiles' })
export class PatientProfile {
  // Written by the services but previously undeclared: strict mode silently dropped these (tools/audit/schemadrift.js).
  // LJ-08: wishlist rows are snapshots ({ id, name_ar, price, ... }), not bare ids.
  @Prop({ type: [Object], default: [] }) wishlist?: any[];
  @Prop({ default: () => uuid() }) id: string;
  // D-6: user_id is the findOne key for profile/insurance reads across modules, so it is unique, not merely
  // indexed — duplicate profile rows would make those reads nondeterministic (compare users.phone, unique).
  @Prop({ required: true, unique: true }) user_id: string;
  // D-32: the patient's photo as `media:<id>` (PATCH /users/me/profile); undeclared before, so strict mode dropped it.
  @Prop() avatar_url?: string;
  @Prop() age?: number;
  @Prop({ enum: ['male', 'female'] }) gender?: string;
  @Prop() blood_type?: string;
  @Prop() weight?: number;
  @Prop() height?: number;
  @Prop({ default: [] }) allergies: string[];
  @Prop({ default: [] }) chronic_diseases: string[];
  @Prop({ default: [] }) current_medications: string[];
  @Prop({ type: [{ id: String, name: String, phone: String, relation: String, isPrimary: Boolean }], _id: false, default: [] })
  emergency_contacts: { id?: string; name: string; phone: string; relation: string; isPrimary?: boolean }[];
  @Prop() full_name?: string;
  @Prop() phone?: string;
  @Prop() email?: string;
  @Prop() dob?: string;
  @Prop() national_id?: string;
  @Prop({ type: Object }) notification_settings?: Record<string, any>;
  @Prop({ type: Object }) privacy_settings?: Record<string, any>;
  @Prop({ type: Object }) security_settings?: Record<string, any>;
  
  @Prop({
    type: [{
      id: String,
      label: String,
      street: String,
      line1: String,
      line2: String,
      building: String,
      floor: String,
      district: String,
      city: String,
      region: String,
      notes: String,
      lat: Number,
      lng: Number,
      is_default: Boolean,
      short_address: String,
      building_number: String,
      additional_number: String,
      post_code: String,
      national_address_verified: Boolean,
    }],
    _id: false,
    default: [],
  })
  addresses: {
    id: string;
    label: string;
    street: string;
    line1?: string;
    line2?: string;
    building?: string;
    floor?: string;
    district?: string;
    city: string;
    region?: string;
    notes?: string;
    lat?: number;
    lng?: number;
    is_default?: boolean;
    short_address?: string;
    building_number?: string;
    additional_number?: string;
    post_code?: string;
    national_address_verified?: boolean;
  }[];
  @Prop({
    type: {
      // insurance-engine save-policy writes company_id/company_name/plan_class/card_image_url/saved_at;
      // without them here the strict sub-schema silently dropped the patient's insurer.
      company_id: String,
      company_code: String,
      company_name: String,
      plan_class: String,
      card_image_url: String,
      saved_at: Date,
      provider: String,
      policy_number: String,
      network: String,
      class: String,
      expiry_date: String,
      member_name: String,
      member_id: String,
      national_id: String,
      verified: Boolean,
      pdf_url: String,
      ocr_extracted: Boolean,
      // As printed on the card (optional): the pre-booking estimate reads them. Without them here Mongoose strict mode dropped both on save.
      copay_percent: Number,
      copay_cap_sar: Number,
    },
    _id: false,
  })
  insurance?: {
    company_id?: string;
    company_code?: string;
    company_name?: string;
    plan_class?: string;
    card_image_url?: string;
    saved_at?: Date;
    provider: string;
    policy_number: string;
    network: string;
    class?: string;
    expiry_date?: string;
    member_name?: string;
    member_id?: string;
    national_id?: string;
    verified?: boolean;
    pdf_url?: string;
    ocr_extracted?: boolean;
    copay_percent?: number;
    copay_cap_sar?: number;
  };
}
export type PatientProfileDocument = PatientProfile & Document;
export const PatientProfileSchema = SchemaFactory.createForClass(PatientProfile);
