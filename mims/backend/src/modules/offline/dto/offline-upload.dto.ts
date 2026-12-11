import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Gender, GuardianType, PatientIdType, VisitType } from '@prisma/client';

export const MAX_RECORDS_PER_UPLOAD = 50;

export class OfflineLabTestDto {
  @IsUUID()
  labTestId: string;

  @IsUUID()
  orderId: string;

  @IsString()
  @MaxLength(40)
  offlineNumber: string;

  @IsUUID()
  receiptId: string;

  @IsString()
  @MaxLength(40)
  receiptOfflineNumber: string;

  @IsNumber()
  @IsOptional()
  amount?: number;
}

export class OfflineRecordDto {
  @IsIn(['registration', 'lab_order'])
  type: 'registration' | 'lab_order';

  @IsUUID()
  id: string;

  @IsISO8601()
  capturedAt: string;

  @IsUUID()
  userId: string;

  @ValidateIf((r) => r.type === 'registration')
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  fullName?: string;

  @IsEnum(Gender)
  @IsOptional()
  gender?: Gender;

  @IsInt()
  @Min(0)
  @IsOptional()
  age?: number;

  @IsString()
  @IsOptional()
  @MaxLength(30)
  mobile?: string;

  @IsString()
  @IsOptional()
  @MaxLength(30)
  cnic?: string;

  @IsEnum(PatientIdType)
  @IsOptional()
  idType?: PatientIdType;

  @IsEnum(GuardianType)
  @IsOptional()
  guardianType?: GuardianType;

  @ValidateIf((r) => r.type === 'registration')
  @IsEnum(VisitType)
  visitType?: VisitType;

  @IsUUID()
  @IsOptional()
  clinicId?: string;

  @IsUUID()
  @IsOptional()
  departmentId?: string;

  @IsUUID()
  @IsOptional()
  patientId?: string;

  @IsUUID()
  @IsOptional()
  existingPatientId?: string;

  @Matches(/^\d{6}$/)
  @IsOptional()
  mrnCode?: string;

  @ValidateIf((r) => r.type === 'registration')
  @IsString()
  @MaxLength(40)
  visitOfflineNumber?: string;

  @IsInt()
  @IsOptional()
  tokenNumber?: number;

  @IsUUID()
  @IsOptional()
  receiptId?: string;

  @IsString()
  @IsOptional()
  @MaxLength(40)
  receiptOfflineNumber?: string;

  @IsNumber()
  @IsOptional()
  amount?: number;

  @IsUUID()
  @IsOptional()
  visitId?: string;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  clinicalNotes?: string;

  @ValidateIf((r) => r.type === 'lab_order')
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => OfflineLabTestDto)
  tests?: OfflineLabTestDto[];
}

export class OfflineUploadDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_RECORDS_PER_UPLOAD)
  @ValidateNested({ each: true })
  @Type(() => OfflineRecordDto)
  records: OfflineRecordDto[];

  @IsInt()
  @Min(0)
  @IsOptional()
  pendingCount?: number;
}

export type OfflineRegistrationRecordDto = OfflineRecordDto & {
  type: 'registration';
  fullName: string;
  visitType: VisitType;
  visitOfflineNumber: string;
};

export type OfflineLabRecordDto = OfflineRecordDto & {
  type: 'lab_order';
  patientId: string;
  tests: OfflineLabTestDto[];
};
