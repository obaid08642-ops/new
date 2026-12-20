import { IsArray, IsDefined, IsIn, IsOptional, IsString } from 'class-validator';
import { CustomServiceKind } from '../../schemas/custom-service.schema';

/** The priority vocabulary a custom-service request may carry (service default: 'medium'). */
export const CUSTOM_SERVICE_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;

export class CreateDto {
  // F-7: requiredness was inverted vs CustomServicesService.create — the DTO
  // required name_en (optional in the service) while kind/name_ar (required
  // by the service, kind as an enum) were optional here, so a client sending
  // exactly the service contract was rejected by the validation pipe.
  @IsDefined()
  @IsIn(Object.values(CustomServiceKind))
  kind: string;

  @IsDefined()
  @IsString()
  name_ar: string;

  @IsOptional()
  @IsString()
  name_en?: string;

  @IsOptional()
  @IsString()
  doctor_notes?: string;

  @IsOptional()
  @IsString()
  doctor_name?: string;

  @IsOptional()
  @IsString()
  prescription_image?: string;

  @IsOptional()
  @IsArray()
  attachments?: unknown[];

  @IsOptional()
  @IsIn(CUSTOM_SERVICE_PRIORITIES)
  priority?: string;
}

export class UpdateStatusDto {
  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  note?: string;

}
