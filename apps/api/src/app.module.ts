import 'reflect-metadata';
import { Module, type DynamicModule, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Database } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { toNodeHandler } from 'better-auth/node';
import type { NextFunction, Request, Response } from 'express';
import { DraftsController } from './drafts.controller.js';
import { HealthController } from './health.controller.js';
import { PostsController } from './posts.controller.js';
import { hasProxySecret, NOT_THROUGH_THE_APP, ProxySecretGuard } from './proxy-secret.js';
import { readBody } from './request-body.js';
import { CLIENT_ADDRESS_HEADER, type SignIn } from './sign-in/auth.js';
import type { SignInConfig } from './sign-in/config.js';
import { SignInController } from './sign-in/sign-in.controller.js';
import { SignedInGuard } from './sign-in/signed-in.guard.js';
import type { Mailer } from './sign-in/mailer.js';
import { DB, MAILER, QUEUE, SIGN_IN, SIGN_IN_CONFIG } from './tokens.js';

export interface AppDeps {
  db: Database;
  queue: Queue;
  /** When set, every route but the health checks needs the web app proxy's secret header. */
  proxySecrets?: string[];
  /** Sign-in: who is asking, and the library's own routes under /api/auth. */
  signIn: SignIn;
  signInConfig: SignInConfig;
  mailer: Mailer;
}

@Module({})
export class AppModule {
  static register(deps: AppDeps): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, PostsController, DraftsController, SignInController],
      providers: [
        { provide: DB, useValue: deps.db },
        { provide: QUEUE, useValue: deps.queue },
        { provide: SIGN_IN, useValue: deps.signIn },
        { provide: SIGN_IN_CONFIG, useValue: deps.signInConfig },
        { provide: MAILER, useValue: deps.mailer },
      ],
    };
  }
}

/** Builds the HTTP app. Shared by main.ts and the tests. */
export async function createApp(deps: AppDeps): Promise<INestApplication> {
  // The API reads request bodies itself, so a body it cannot read gets a plain sentence.
  const app = await NestFactory.create(AppModule.register(deps), { logger: ['error', 'warn', 'log'], bodyParser: false });
  // The sign-in library answers its own routes and reads their bodies itself, so it comes before the body reader.
  // It sits outside the guards below, so the proxy's secret is checked for it here.
  const signInRoutes = toNodeHandler(deps.signIn);
  const secrets = deps.proxySecrets ?? [];
  app.use((request: Request, response: Response, next: NextFunction) => {
    // Without the proxy's secret nobody is trusted to name the caller's address: it is the connection's own.
    // A header a caller sent is overwritten, so the limits on guessing cannot be dodged by making addresses up.
    // Behind the proxy, a call with no address named is counted by the connection's address as well.
    if (secrets.length === 0 || !request.headers[CLIENT_ADDRESS_HEADER]) request.headers[CLIENT_ADDRESS_HEADER] = request.socket.remoteAddress ?? '';
    if (!request.path.startsWith('/api/auth/')) return next();
    if (secrets.length > 0 && !hasProxySecret(secrets, request.headers)) {
      response.status(403).json({ message: NOT_THROUGH_THE_APP });
      return;
    }
    void signInRoutes(request, response);
  });
  app.use(readBody());
  app.setGlobalPrefix('api');
  // The proxy's secret first, then the signed-in person: every route but the open ones needs both.
  if (secrets.length > 0) app.useGlobalGuards(new ProxySecretGuard(secrets));
  app.useGlobalGuards(new SignedInGuard(deps.signIn, deps.db, deps.signInConfig.appUrl));
  // Do not tell callers which server framework answers them.
  (app.getHttpAdapter().getInstance() as { disable(setting: string): void }).disable('x-powered-by');
  return app;
}
