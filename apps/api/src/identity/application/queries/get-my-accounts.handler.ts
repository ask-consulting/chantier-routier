import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { IAccountChoice } from '@chantia/shared';
import { USER_REPOSITORY_PORT, UserRepositoryPort } from '../../domain/ports/user-repository.port';
import { GetMyAccountsQuery } from './get-my-accounts.query';

/**
 * The companies the caller may switch to (PR 2b): their own usable accounts,
 * this one marked. Read across companies, for the person about themselves.
 */
@QueryHandler(GetMyAccountsQuery)
export class GetMyAccountsHandler implements IQueryHandler<GetMyAccountsQuery> {
  constructor(@Inject(USER_REPOSITORY_PORT) private readonly users: UserRepositoryPort) {}

  async execute({ accountId }: GetMyAccountsQuery): Promise<IAccountChoice[]> {
    const me = await this.users.findById(accountId);
    if (!me) {
      return [];
    }
    const choices = await this.users.accountChoicesOf(me.personId);
    return choices.map((choice) => ({ ...choice, current: choice.accountId === accountId }));
  }
}
