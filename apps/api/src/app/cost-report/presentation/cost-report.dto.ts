import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsObject, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { CostPost, ITaskBudgetUpdate } from '@chantia/shared';

/** A post's budget at most, in millimes: a thousand million dinars. */
export const TASK_BUDGET_MAX = 1_000_000_000_000;

const amount = (): PropertyDecorator => {
  const decorators = [
    ApiProperty({ type: Number, nullable: true, description: 'Millimes; null leaves the post without budget' }),
    // Every post is sent: null for none, never left out.
    ValidateIf((_, value) => value !== null),
    IsInt(),
    Min(0),
    Max(TASK_BUDGET_MAX),
  ];
  return (target, key) => decorators.forEach((decorate) => decorate(target, key));
};

export class TaskBudgetPostsDto implements Record<CostPost, number | null> {
  @amount() labor!: number | null;
  @amount() materials!: number | null;
  @amount() equipment!: number | null;
  @amount() subcontracting!: number | null;
  @amount() other!: number | null;
}

export class TaskBudgetUpdateDto implements ITaskBudgetUpdate {
  @ApiProperty({ type: TaskBudgetPostsDto })
  @IsObject()
  @ValidateNested()
  @Type(() => TaskBudgetPostsDto)
  posts!: TaskBudgetPostsDto;

  @ApiProperty({ description: 'The version read: 0 for a task with no budget yet' })
  @IsInt()
  @Min(0)
  version!: number;
}
