import { IsArray, IsDefined, IsIn, IsMongoId, IsObject, IsOptional, IsString } from 'class-validator';

export class ProvisionSubProviderDto {
  @IsMongoId() hospitalId: string;
  @IsMongoId() branchId: string;
  @IsMongoId() staffUserId: string;
  @IsIn(['BRANCH_DOCTOR', 'BRANCH_NURSE', 'BRANCH_LAB', 'BRANCH_RADIOLOGY', 'BRANCH_PHARMACY']) entityType: string;
  @IsArray() @IsString({ each: true }) permissions: string[];
}

export class ResolveLocationDto {
  @IsDefined()
  @IsString()
  text: string;

  @IsOptional()
  @IsString()
  market?: string;
}
