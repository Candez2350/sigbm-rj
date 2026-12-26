import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { rateLimitMiddleware, structuredLogMiddleware } from './common/observability.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn', 'log'] });

  app.use(structuredLogMiddleware);
  app.use(rateLimitMiddleware);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
        },
      },
      hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
      noSniff: true,
    }),
  );
  app.use(cookieParser());
  app.enableCors({
    origin: process.env['WEB_ORIGIN'] ?? 'http://localhost:3000',
    credentials: true,
  });
  app.setGlobalPrefix('api/v1');

  const swaggerConfig = new DocumentBuilder()
    .setTitle('SIGBM-RJ API')
    .setDescription(
      'Sistema Integrado de Gestão de Bens Móveis do Estado do Rio de Janeiro (Decreto Estadual nº 49.289/2024)',
    )
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  const port = Number(process.env['PORT'] ?? 3001);
  await app.listen(port);
  console.info(`[sigbm-api] Listening on http://localhost:${port}/api/v1 (docs: /api/docs)`);
}

bootstrap().catch((err) => {
  console.error('[sigbm-api] Fatal startup error:', err);
  process.exit(1);
});
