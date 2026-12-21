import { INestApplication } from '@nestjs/common';
import { SpanishValidationPipe } from './common/utils/spanish-validation.pipe';
import { HttpAdapterHost } from '@nestjs/core';
import type { Application } from 'express';
import helmet from 'helmet';
import { PrismaClientExceptionFilter } from './common/filters/prisma-client-exception.filter';
import { registerBodyParsers } from './common/middleware/body-parsers';
import { parseCorsOrigins } from './common/utils/cors.util';

/**
 * HTTP setup shared by main.ts and the e2e tests, so tests run the same
 * prefix, body limits, validation and error mapping as production. The app
 * must be created with `bodyParser: false`.
 */
export function configureApp(app: INestApplication) {
  const httpAdapterInstance = app.getHttpAdapter().getInstance() as Application;
  httpAdapterInstance.set('query parser', 'extended');
  // Behind a reverse proxy (Railway…) req.ip is the proxy's: rate limits
  // (login, contact form) would be shared by every visitor. TRUST_PROXY = number
  // of proxy hops to trust (e.g. 1) so req.ip comes from X-Forwarded-For.
  const trustProxy = Number.parseInt(process.env.TRUST_PROXY ?? '', 10);
  if (trustProxy > 0) httpAdapterInstance.set('trust proxy', trustProxy);
  httpAdapterInstance.disable('x-powered-by');
  // Security headers (HSTS, nosniff, frame-ancestors…). The API serves JSON
  // and PDFs only; the CSP is relaxed just enough for the Swagger UI.
  httpAdapterInstance.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          'script-src': ["'self'", "'unsafe-inline'"],
          'img-src': ["'self'", 'data:', 'https:'],
          // JSON API (+ Swagger over plain http locally): nothing to upgrade.
          'upgrade-insecure-requests': null,
        },
      },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  registerBodyParsers(httpAdapterInstance);

  app.setGlobalPrefix('api');

  const { httpAdapter } = app.get(HttpAdapterHost);
  app.useGlobalFilters(new PrismaClientExceptionFilter(httpAdapter));

  app.enableCors({
    origin: parseCorsOrigins(process.env.CORS_ORIGINS),
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    credentials: true,
  });
  app.useGlobalPipes(
    new SpanishValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
}
