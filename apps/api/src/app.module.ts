import 'reflect-metadata';
import { Module, type DynamicModule, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Database } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { DraftsController } from './drafts.controller.js';
import { HealthController } from './health.controller.js';
import { PostsController } from './posts.controller.js';
import { ProxySecretGuard } from './proxy-secret.js';
import { readJsonBody } from './request-body.js';
import { DB, QUEUE } from './tokens.js';

export interface AppDeps {
  db: Database;
  queue: Queue;
  /** When set, every route but the health checks needs the web app proxy's secret header. */
  proxySecrets?: string[];
}

@Module({})
export class AppModule {
  static register(deps: AppDeps): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, PostsController, DraftsController],
      providers: [
        { provide: DB, useValue: deps.db },
        { provide: QUEUE, useValue: deps.queue },
      ],
    };
  }
}

/** Builds the HTTP app. Shared by main.ts and the tests. */
export async function createApp(deps: AppDeps): Promise<INestApplication> {
  // The API reads request bodies itself, so a body it cannot read gets a plain sentence.
  const app = await NestFactory.create(AppModule.register(deps), { logger: ['error', 'warn', 'log'], bodyParser: false });
  app.use(readJsonBody());
  app.setGlobalPrefix('api');
  if (deps.proxySecrets?.length) app.useGlobalGuards(new ProxySecretGuard(deps.proxySecrets));
  // Do not tell callers which server framework answers them.
  (app.getHttpAdapter().getInstance() as { disable(setting: string): void }).disable('x-powered-by');
  return app;
}
