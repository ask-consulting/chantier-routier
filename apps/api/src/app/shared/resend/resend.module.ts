import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { RunOnceInterceptor } from './run-once.interceptor';
import { SEND_LIMITS, SendMarks } from './send-marks';

/** One set of marks for the whole API; only the routes marked `@RunOnce()` use it. */
@Module({
  providers: [
    { provide: SendMarks, useFactory: () => new SendMarks(SEND_LIMITS) },
    { provide: APP_INTERCEPTOR, useClass: RunOnceInterceptor },
  ],
})
export class ResendModule {}
