#!/usr/bin/env node
/**
 * The stand-in for file storage, for the browser tests (scripts/run.mjs starts it): the API's own stand-in
 * (apps/api/src/media/storage-stand-in.ts), which keeps files in memory and checks every signed address as storage
 * does. It answers the web app's address only, as the real bucket's CORS rule does.
 */
import { startStorageStandIn } from '../../api/dist/media/storage-stand-in.js';
import { E2E } from '../ports.mjs';

const stand = await startStorageStandIn({ port: E2E.storagePort, allowedOrigin: E2E.appUrl });
console.log(`storage stand-in listening on ${stand.url}`);
// Keeps the process alive until scripts/run.mjs stops it.
setInterval(() => {}, 1 << 30);
