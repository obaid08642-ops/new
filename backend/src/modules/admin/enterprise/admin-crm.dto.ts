import { IsDefined, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateRequestDto {
  @IsOptional()
  @IsString()
  user_id?: string;

  @IsOptional()
  @IsString()
  type?: string;

}

/** FP-A-36 (E-9 part 2): one patient tag to assign on the CRM patient detail. */
export class PatientTagDto {
  @IsDefined()
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  tag: string;
}
