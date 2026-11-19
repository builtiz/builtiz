import 'reflect-metadata';
import { Module, type DynamicModule, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Database } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { HealthController } from './health.controller.js';
import { PostsController } from './posts.controller.js';
import { DB, QUEUE } from './tokens.js';

export interface AppDeps {
  db: Database;
  queue: Queue;
}

@Module({})
export class AppModule {
  static register(deps: AppDeps): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, PostsController],
      providers: [
        { provide: DB, useValue: deps.db },
        { provide: QUEUE, useValue: deps.queue },
      ],
    };
  }
}

/** Builds the HTTP app. Shared by main.ts and the tests. */
export async function createApp(deps: AppDeps): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.register(deps), { logger: ['error', 'warn', 'log'] });
  app.setGlobalPrefix('api');
  return app;
}
