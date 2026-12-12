import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { SEND_ID_HEADER } from '@chantia/shared';
import { isAllowedOrigin } from './cors-origins';

type CorsOptions = Exclude<Parameters<NestFastifyApplication['enableCors']>[0], undefined>;

/** What a browser may send here, and from where. A header missing from this list blocks the whole call, not the header. */
export function corsOptions(allowedOrigins: readonly string[]): CorsOptions {
  return {
    origin: (origin, callback) => {
      // No `Origin` header at all: a server-to-server call, curl, or the
      // Swagger page served by this same process. Never a browser request that
      // needs a CORS decision.
      if (!origin || isAllowedOrigin(origin, allowedOrigins)) {
        callback(null, true);
        return;
      }
      // Not an error: an error here reaches Fastify's error handler and answers
      // 500. Refusing is simply answering without CORS headers, and letting the
      // browser block the response.
      callback(null, false);
    },
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', SEND_ID_HEADER],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  };
}
