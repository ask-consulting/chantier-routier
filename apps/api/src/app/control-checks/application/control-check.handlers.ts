import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { ControlResult, IControlCheck, ICreateControlCheck, saysSomething } from '@chantia/shared';
import { ACCOUNT_DIRECTORY, AccountDirectory } from '@shared/accounts/account-directory.port';
import { namedAuthor } from '@shared/accounts/named-author';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { FILE_STORE, FileStore } from '@src/app/files/domain/file.ports';
import { checkDigest } from '../domain/control-check-rules';
import {
  ControlClientIdTakenException,
  ControlPhotoGoneException,
  ControlPhotoTakenException,
  InvalidControlCheckException,
  NotAControlException,
} from '../domain/control-check.exceptions';
import { CONTROL_CHECK_PORT, ControlCheckPort, ControlCheckRow } from '../domain/control-check.port';

/** The photos' short-lived links, made on the way out; a file gone meanwhile is left out. */
async function withLinks(files: FileStore, worksiteId: string, rows: readonly ControlCheckRow[]): Promise<IControlCheck[]> {
  return Promise.all(
    rows.map(async ({ photoFileIds, ...check }) => {
      const links = await Promise.all(photoFileIds.map((fileId) => files.signedLink(fileId, worksiteId, 'control_photo')));
      return { ...check, photos: links.flatMap((link, index) => (link ? [{ fileId: photoFileIds[index]!, url: link.url, expiresAt: link.expiresAt }] : [])) };
    }),
  );
}

export class RecordControlCheckCommand {
  constructor(
    public readonly organizationId: string,
    public readonly userId: string,
    public readonly taskId: string,
    public readonly data: ICreateControlCheck,
  ) {}
}

/** The check, and whether it was there already under its key — 200 then, rather than 201. */
export interface RecordedControlCheck {
  check: IControlCheck;
  replayed: boolean;
}

/**
 * Takes a check of a control line (docs/02 §3.7), in the order of its
 * contract: the replay first, before anything else is looked at; then the
 * line, the photos, the comment. `progress:record` on the task's worksite:
 * the guard checked it. The time is never refused, brought within bounds.
 */
@CommandHandler(RecordControlCheckCommand)
export class RecordControlCheckHandler implements ICommandHandler<RecordControlCheckCommand> {
  constructor(
    @Inject(CONTROL_CHECK_PORT) private readonly checks: ControlCheckPort,
    @Inject(FILE_STORE) private readonly files: FileStore,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ organizationId, userId, taskId, data }: RecordControlCheckCommand): Promise<RecordedControlCheck> {
    const task = await this.checks.taskFacts(taskId);
    if (!task) {
      throw new ResourceNotFoundException('WorksiteTask', taskId);
    }
    // As sent: the time before it is brought within bounds.
    const digest = checkDigest({ taskId, result: data.result, comment: data.comment ?? null, photoFileIds: data.photoFileIds, checkedAt: data.checkedAt });

    // 1. The replay, before every other check.
    const replay = await this.replayOf(data.clientId, task.worksiteId, userId, digest);
    if (replay) {
      return replay;
    }
    // 2. A control line only.
    if (!task.isControl) {
      throw new NotAControlException();
    }
    // 3. The photos: the author's control photos of this worksite, each on no other check.
    if (new Set(data.photoFileIds).size !== data.photoFileIds.length) {
      throw new InvalidControlCheckException('photoFileIds', 'A photo is named twice');
    }
    const found = await this.checks.photoFiles(data.photoFileIds, task.worksiteId, userId);
    if (found.length !== data.photoFileIds.length) {
      throw new ControlPhotoGoneException();
    }
    if (found.some((file) => file.taken)) {
      // Sent twice at once: the other request may have taken them, under this very key, since step 1.
      return this.racedOr(data.clientId, task.worksiteId, userId, digest, new ControlPhotoTakenException());
    }
    // 4. The comment: a refusal says why.
    const said = data.comment !== null && data.comment !== undefined && saysSomething(data.comment) ? data.comment : null;
    if (data.result === ControlResult.REFUSED && said === null) {
      throw new InvalidControlCheckException('comment', 'A refusal says why');
    }

    const author = await namedAuthor(this.accounts, userId);
    try {
      const row = await this.checks.create({
        organizationId,
        worksiteId: task.worksiteId,
        taskId,
        result: data.result,
        comment: said,
        photoFileIds: data.photoFileIds,
        author,
        sentAt: new Date(data.checkedAt),
        clientId: data.clientId,
        requestDigest: digest,
      });
      const [check] = await withLinks(this.files, task.worksiteId, [row]);
      return { check: check!, replayed: false };
    } catch (error) {
      // Sent twice at once: the other request took the key — or the photos, its check written first — before this one.
      if (error instanceof ControlClientIdTakenException || error instanceof ControlPhotoTakenException) {
        return this.racedOr(data.clientId, task.worksiteId, userId, digest, error);
      }
      throw error;
    }
  }

  /**
   * A clash after step 1: the same request sent at the same time may have
   * just been recorded — given back then; the refusal otherwise.
   */
  private async racedOr(clientId: string, worksiteId: string, userId: string, digest: string, refusal: Error): Promise<RecordedControlCheck> {
    const raced = await this.replayOf(clientId, worksiteId, userId, digest);
    if (raced) {
      return raced;
    }
    throw refusal;
  }

  /**
   * The check already taken under this key: the same request, by the same
   * author, on the same task — given back. Any other use of the key, 409.
   */
  private async replayOf(clientId: string, worksiteId: string, userId: string, digest: string): Promise<RecordedControlCheck | null> {
    const found = await this.checks.findByClientId(clientId);
    if (!found) {
      return null;
    }
    if (found.authorId !== userId || found.requestDigest !== digest) {
      throw new ControlClientIdTakenException();
    }
    const [check] = await withLinks(this.files, worksiteId, [found.check]);
    return { check: check!, replayed: true };
  }
}

export class GetControlChecksQuery {
  constructor(public readonly taskId: string) {}
}

/** A task's checks, newest first, the photos with their links: `worksite:read` on its worksite, checked by the guard. */
@QueryHandler(GetControlChecksQuery)
export class GetControlChecksHandler implements IQueryHandler<GetControlChecksQuery> {
  constructor(
    @Inject(CONTROL_CHECK_PORT) private readonly checks: ControlCheckPort,
    @Inject(FILE_STORE) private readonly files: FileStore,
  ) {}

  async execute({ taskId }: GetControlChecksQuery): Promise<IControlCheck[]> {
    const task = await this.checks.taskFacts(taskId);
    if (!task) {
      throw new ResourceNotFoundException('WorksiteTask', taskId);
    }
    return withLinks(this.files, task.worksiteId, await this.checks.history(taskId));
  }
}

export const CONTROL_CHECK_HANDLERS = [RecordControlCheckHandler, GetControlChecksHandler];
