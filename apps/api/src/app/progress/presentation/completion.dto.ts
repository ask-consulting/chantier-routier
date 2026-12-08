import { ApiProperty } from '@nestjs/swagger';
import { IsString, ValidateIf } from 'class-validator';
import { IMarkTaskDone, IReopenTask, PROGRESS_REASON_MAX } from '@chantia/shared';
import { PlainText } from '@shared/validation/plain-text';
import { IsUuid } from '@shared/validation/uuid';

/** `basedOn`: required, a uuid or `null` — left out is not « none ». */
const BasedOn = (): PropertyDecorator => (target, key) => {
  ValidateIf((dto: { basedOn?: unknown }) => dto.basedOn !== null)(target, key);
  IsUuid()(target, key);
};

export class MarkTaskDoneDto implements IMarkTaskDone {
  @ApiProperty({ format: 'uuid', description: 'The key of the phone’s queue: the same body again, the same mark (200)' })
  @IsUuid()
  clientId: string;

  @ApiProperty({ format: 'uuid', nullable: true, description: 'The task’s latest event as read (`completionId`), `null` for none' })
  @BasedOn()
  basedOn: string | null;
}

export class ReopenTaskDto implements IReopenTask {
  @ApiProperty({ description: `Why, 1 to ${PROGRESS_REASON_MAX} characters once trimmed (\`reasonRequired\`, \`reasonTooLong\`)` })
  @IsString()
  // Nothing hidden in it; its length is judged trimmed, with the box's own codes.
  @PlainText({ max: 8 * PROGRESS_REASON_MAX, multiline: true })
  reason: string;

  @ApiProperty({ format: 'uuid', nullable: true, description: 'The task’s latest event as read (`completionId`)' })
  @BasedOn()
  basedOn: string | null;
}
