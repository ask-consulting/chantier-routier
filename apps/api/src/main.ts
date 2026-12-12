// First, as the error tracking's SDK asks (it does nothing without SENTRY_DSN).
import './instrument';
import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import { MAX_FILE_BYTES } from '@chantia/shared';
import { AppModule } from './app/app.module';
import { AppConfig } from '@config/app.config';
import { ReportingExceptionFilter } from '@shared/error-tracking';
import { isAllowedOrigin } from '@shared/security/cors-origins';
import { securityHeaderOptions } from '@shared/security/security-headers';
import { validationPipe } from '@shared/presentation/validation-pipe';
import { defaultCacheHeader } from '@shared/presentation/default-cache-header';
import { jsonDepthLimit } from '@shared/presentation/json-depth';
import { routeBodyLimits } from '@shared/presentation/route-body-limits';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({ routerOptions: { ignoreTrailingSlash: true } }),
  );

  const appConfig = app.get(ConfigService).getOrThrow<AppConfig>('app');

  // Registered before the routes exist: Nest mounts them during `init()`, which
  // `listen()` calls, and a Fastify hook only sees what is registered after it.
  await app.register(helmet, securityHeaderOptions(appConfig));
  // No answer is kept by a cache unless its route says so.
  defaultCacheHeader(app.getHttpAdapter().getInstance());
  // A route's own body limit, past Fastify's 1 MiB (the planning proposed, docs/28).
  routeBodyLimits(app.getHttpAdapter().getInstance());
  // A JSON body nested too deep: a 400 as soon as it is read, before the guards and the validation.
  jsonDepthLimit(app.getHttpAdapter().getInstance());
  // One file per request, refused past the limit while it streams in rather
  // than after it has filled the memory.
  await app.register(multipart, {
    limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 1, fieldSize: 1024, parts: 2 },
  });

  app.useGlobalPipes(validationPipe());

  // Business errors are plain `Error`s (see `shared/domain/domain.exception.ts`),
  // turned into HTTP by `DomainExceptionFilter`; the reporting filter hands them
  // to it, reports the unexpected (500 and above) and leaves the rest to Nest.
  // Registered after the pipe so the order reads the way a request flows.
  app.useGlobalFilters(new ReportingExceptionFilter(app.getHttpAdapter()));

  app.enableShutdownHooks();

  const allowedOrigins = ['http://localhost:3000', ...appConfig.corsOrigins];
  app.enableCors({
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
    allowedHeaders: ['Content-Type', 'Authorization'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  // Off in production (see `app.config.ts`). `SwaggerModule.setup` is what calls
  // `useStaticAssets()`, and that is the only thing in this service that loads
  // `@fastify/static` — hence a devDependency.
  if (appConfig.swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Chantia API')
      .setDescription('Road worksite management REST API')
      .setVersion('0.1.0')
      .addBearerAuth()
      .build();
    SwaggerModule.setup('/api', app, SwaggerModule.createDocument(app, swaggerConfig));
  }

  await app.listen(appConfig.port, '0.0.0.0');
}

void bootstrap();
