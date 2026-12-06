import type { IAccessGrant, ICreateJournalEntry, IJournalWeatherUpdate } from '@chantia/shared';

export class GetJournalDaysQuery {
  constructor(
    public readonly worksiteId: string,
    public readonly from: string | undefined,
    public readonly to: string | undefined,
  ) {}
}

export class GetJournalDayQuery {
  constructor(
    public readonly worksiteId: string,
    public readonly date: string,
  ) {}
}

export class SetJournalWeatherCommand {
  constructor(
    public readonly organizationId: string,
    public readonly worksiteId: string,
    public readonly date: string,
    public readonly data: IJournalWeatherUpdate,
  ) {}
}

export class RecordJournalEntryCommand {
  constructor(
    public readonly organizationId: string,
    public readonly worksiteId: string,
    /** The caller's account, from the token. */
    public readonly userId: string,
    /** The day in the address, as sent. */
    public readonly date: string,
    public readonly data: ICreateJournalEntry,
  ) {}
}

export class WithdrawJournalEntryCommand {
  constructor(
    public readonly id: string,
    public readonly userId: string,
    public readonly grant: IAccessGrant,
    public readonly reason: string,
  ) {}
}

export class CloseJournalDayCommand {
  constructor(
    public readonly organizationId: string,
    public readonly worksiteId: string,
    public readonly date: string,
    public readonly userId: string,
  ) {}
}
