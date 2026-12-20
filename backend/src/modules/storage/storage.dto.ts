import { IsDefined, IsIn, IsOptional, IsString } from 'class-validator';

export class UploadDto {
  @IsOptional()
  @IsString()
  mime?: string;


  @IsDefined()
  @IsString()
  data_base64: string;

  @IsOptional()
  @IsString()
  original_name?: string;


  @IsOptional()
  @IsString()
  owner_kind?: string;


  @IsOptional()
  @IsString()
  visibility?: string;

  @IsOptional()
  @IsString()
  customKey?: string;


  @IsOptional()
  @IsIn(['r2', 'cloudinary'])
  target?: string;

  // A-05: the upload's purpose drives the inspection (allowed types + size limit
  // per purpose in upload-security.service). Optional: an absent purpose keeps
  // the service default, exactly as before this field existed.
  @IsOptional()
  @IsIn(['prescription', 'avatar', 'lab_report', 'chat_attachment', 'catalogue'])
  purpose?: string;

  @IsOptional()
  @IsString()
  owner_account_id?: string;


}

export class UploadSuggestionImageDto {
  @IsOptional()
  @IsString()
  mime?: string;


  @IsDefined()
  @IsString()
  data_base64: string;

  @IsOptional()
  @IsString()
  original_name?: string;


  @IsOptional()
  @IsString()
  owner_kind?: string;


  @IsOptional()
  @IsString()
  visibility?: string;

  @IsOptional()
  @IsString()
  customKey?: string;


  @IsOptional()
  @IsIn(['r2', 'cloudinary'])
  target?: string;

  @IsOptional()
  @IsString()
  owner_account_id?: string;


}
