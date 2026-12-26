import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AppModule } from './app.module';
import { MAX_SITE_UPLOAD } from './projects/site-files';
import { AppConfig, loadConfig } from './config';

export async function createApp(config: AppConfig) {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.with(config), {
    logger: ['log', 'warn', 'error'],
    bodyParser: false,
  });
  // One hosting proxy sits in front; needed for correct rate limits per visitor.
  app.set('trust proxy', 1);
  app.enableShutdownHooks();
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          styleSrc: ["'self'", "'unsafe-inline'"],
          // The preview shows the user's own site in a sandboxed frame.
          frameSrc: ['https:'],
          upgradeInsecureRequests: config.production ? [] : null,
        },
      },
    }),
  );
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/api/uploads', express.raw({ type: 'application/octet-stream', limit: MAX_SITE_UPLOAD }));
  app.use(express.json({ limit: '3mb' }));

  const web = join(__dirname, '../../../web/dist');
  if (existsSync(web)) {
    app.use('/assets', express.static(join(web, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
    app.use(express.static(web, { index: false }));
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' || req.path === '/api' || req.path.startsWith('/api/')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(join(web, 'index.html'));
    });
  }
  return app;
}

if (require.main === module) {
  (async () => {
    const config = loadConfig();
    const app = await createApp(config);
    await app.listen(config.port, '0.0.0.0');
    console.log(`Web2APK Studio is running on port ${config.port}`);
  })().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
