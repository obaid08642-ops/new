import { IsArray, IsDateString, IsDefined, IsIn, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';

export class CreateShiftDto {
  @IsOptional()
  @IsString()
  department_id?: string;

  @IsDefined()
  @IsString()
  user_id: string;

  @IsDefined()
  @IsString()
  start_time: string;

  @IsDefined()
  @IsString()
  end_time: string;

  @IsDefined()
  @IsString()
  day_of_week: string;

}

export class CreateAnnouncementDto {
  @IsDefined()
  @IsString()
  text: string;
}

export class CreateResourceDto {
  @IsOptional()
  @IsString()
  name_ar?: string;

  @IsOptional()
  @IsString()
  name_en?: string;

  @IsOptional()
  @IsString()
  type?: string;

  @IsOptional()
  @IsString()
  branch_id?: string;

  @IsOptional()
  @IsNumber()
  capacity?: number;
}

export class UpdateResourceDto {
  @IsOptional()
  @IsString()
  name_ar?: string;

  @IsOptional()
  @IsString()
  name_en?: string;

  @IsOptional()
  @IsIn(['active', 'maintenance', 'inactive'])
  status?: 'active' | 'maintenance' | 'inactive';

  @IsOptional()
  @IsNumber()
  capacity?: number;
}

export class CreateWardDto {
  @IsDefined()
  @IsString()
  name: string;

  // F-EH-11: total_beds drives a per-bed create loop — unbounded it could
  // mint thousands of bed rows (or a negative-count ward). Audit bounds.
  @IsDefined()
  @IsNumber()
  @Min(0)
  @Max(500)
  total_beds: number;
}
export class AdmitDto {
  @IsDefined()
  @IsString()
  patient_id: string;

  @IsDefined()
  @IsString()
  bed_id: string;
}
export class CheckInDto {
  @IsOptional()
  @IsNumber()
  lat?: number;

  @IsOptional()
  @IsNumber()
  lng?: number;
}

export class BookSurgeryDto {
  @IsDefined() @IsString() patient_id: string;
  @IsDefined() @IsString() primary_surgeon_id: string;
  @IsOptional() @IsArray() @IsString({ each: true }) assistants?: string[];
  @IsDefined() @IsString() ot_room_number: string;
  @IsDefined() @IsDateString() scheduled_at: string;
  // F-EH-11: a non-positive duration inverts the OT overlap math.
  @IsDefined() @IsNumber() @Min(1) @Max(1440) duration_mins: number;
}

export class DischargeDto {
  @IsOptional()
  @IsString()
  diagnosis?: string;

  @IsOptional()
  @IsString()
  medications?: string;

  @IsOptional()
  @IsString()
  instructions?: string;
}

export class UpdateShiftDto {
  @IsOptional()
  @IsString()
  user_id?: string;

  @IsOptional()
  @IsString()
  department_id?: string;

  @IsOptional()
  @IsString()
  start_time?: string;

  @IsOptional()
  @IsString()
  end_time?: string;

  @IsOptional()
  @IsString()
  day_of_week?: string;

  @IsOptional()
  @IsIn(['scheduled', 'substitute', 'cancelled'])
  status?: string;
}
