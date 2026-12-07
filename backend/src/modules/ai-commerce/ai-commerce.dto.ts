import { IsArray, IsDefined, IsIn, IsNumber, IsOptional, IsString, ValidateNested, ArrayMaxSize, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';

export class CheckoutSessionItemDto {
  @IsDefined()
  @IsIn(['medicine', 'consultation'])
  type: 'medicine' | 'consultation';

  @IsDefined()
  @IsString()
  id: string;

  @IsOptional()
  @IsNumber()
  // F-3b: a public, unauthenticated checkout must not accept unbounded quantities.
  @Min(1)
  @Max(100)
  quantity?: number;

  @IsOptional()
  @IsString()
  slot?: string;
}

export class CreateCheckoutSessionDto {
  @IsDefined()
  @IsArray()
  // F-3b: cap the cart size on this public endpoint.
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CheckoutSessionItemDto)
  items: CheckoutSessionItemDto[];

  @IsOptional()
  @IsString()
  patient_phone?: string;

  @IsOptional()
  @IsString()
  locale?: string;

  @IsOptional()
  @IsString()
  source_agent?: string;
}
