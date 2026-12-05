import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { PlainText } from '@shared/validation/plain-text';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsEnum, IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { ICreateSupplier, ISupplier } from '@chantia/shared';
import { Supplier } from '../../domain/entities/supplier.entity';
import { PageNumber, PageSize } from '@shared/validation/page-number';

/** Same loose shape as a client's contact: for a human to dial. */
const PHONE = /^[0-9+().\s-]{6,30}$/;

export class CreateSupplierDto implements ICreateSupplier {
  @ApiProperty({ example: 'Carrière Ben Arous' })
  @PlainText({ max: 150, required: true })
  name: string;

  @ApiPropertyOptional({ nullable: true, example: '1234567A/M/000', description: 'Matricule fiscal. Stored without spaces, upper case.' })
  @PlainText({ max: 30 })
  @IsOptional()
  taxId?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '+216 71 123 456' })
  @Matches(PHONE)
  @IsOptional()
  phone?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsEmail()
  @MaxLength(200)
  @IsOptional()
  email?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @PlainText({ max: 300, multiline: true })
  @IsOptional()
  address?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @PlainText({ max: 2000, multiline: true })
  @IsOptional()
  notes?: string | null;
}

export class UpdateSupplierDto extends PartialType(CreateSupplierDto) {}

export const SUPPLIER_SORT_FIELDS = ['name', 'createdAt'] as const;

export class GetSuppliersDto {
  @PageNumber()
  page?: number;

  @PageSize()
  limit?: number;

  @ApiPropertyOptional({ description: 'Disable pagination — what a supplier picker needs' })
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  @IsOptional()
  paginated?: boolean;

  @ApiPropertyOptional({ description: 'Free-text search on the name, the tax id and the phone' })
  @IsString()
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({ enum: SUPPLIER_SORT_FIELDS })
  @IsIn(SUPPLIER_SORT_FIELDS)
  @IsOptional()
  sortField?: (typeof SUPPLIER_SORT_FIELDS)[number];

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsEnum(['asc', 'desc'])
  @IsOptional()
  sortOrder?: 'asc' | 'desc';
}

export class SupplierResponseDto implements ISupplier {
  @ApiProperty() id: string;
  @ApiProperty() organizationId: string;
  @ApiProperty() name: string;
  @ApiProperty({ nullable: true }) taxId: string | null;
  @ApiProperty({ nullable: true }) phone: string | null;
  @ApiProperty({ nullable: true }) email: string | null;
  @ApiProperty({ nullable: true }) address: string | null;
  @ApiProperty({ nullable: true }) notes: string | null;
  @ApiProperty({ required: false }) createdAt?: string;
  @ApiProperty({ required: false }) updatedAt?: string;

  static fromDomain(supplier: Supplier): SupplierResponseDto {
    return Object.assign(new SupplierResponseDto(), {
      id: supplier.id,
      organizationId: supplier.organizationId,
      ...supplier.fields,
      createdAt: supplier.createdAt?.toISOString(),
      updatedAt: supplier.updatedAt?.toISOString(),
    });
  }
}

export class PaginatedSupplierResponseDto {
  @ApiProperty({ type: [SupplierResponseDto] }) items: SupplierResponseDto[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
}
