import { ApiProperty } from '@nestjs/swagger';
import { IWorksiteCosts } from '@chantia/shared';

export class WorksiteCostsResponseDto implements IWorksiteCosts {
  @ApiProperty() worksiteId: string;
  @ApiProperty({ description: 'Σ hoursWorked × hourlyRate' }) laborCost: number;
  @ApiProperty({ description: 'Σ expenses of no subcontract, plus what each subcontract’s last statement certifies (docs/35)' }) expensesCost: number;
  @ApiProperty({
    description: 'Σ each assigned machine’s daily cost over its whole period, future days included',
  })
  equipmentCost: number;
  @ApiProperty({ description: 'Σ of each delivery line: quantity received × its order line’s unit price' })
  purchasesCost: number;
  @ApiProperty({ description: 'laborCost + expensesCost + equipmentCost + purchasesCost' }) actualCost: number;
  @ApiProperty({ nullable: true }) totalBudget: number | null;
  @ApiProperty({ nullable: true, description: 'totalBudget - actualCost' }) variance: number | null;
  @ApiProperty({ description: 'Days worked at no rate yet: counted 0 in laborCost' }) unratedDays: number;
  @ApiProperty({ description: 'Machines assigned at no price yet: counted 0 in equipmentCost' })
  unpricedAssignments: number;

  static fromDomain(costs: IWorksiteCosts): WorksiteCostsResponseDto {
    const dto = new WorksiteCostsResponseDto();
    dto.worksiteId = costs.worksiteId;
    dto.laborCost = costs.laborCost;
    dto.expensesCost = costs.expensesCost;
    dto.equipmentCost = costs.equipmentCost;
    dto.purchasesCost = costs.purchasesCost;
    dto.actualCost = costs.actualCost;
    dto.totalBudget = costs.totalBudget;
    dto.variance = costs.variance;
    dto.unratedDays = costs.unratedDays;
    dto.unpricedAssignments = costs.unpricedAssignments;
    return dto;
  }
}
