// Compiles lib/cn-config.ts into lib/cn-tables.generated.ts: `pnpm --filter @builtiz/web cn-tables`.
// lib/utils.test.ts compares the file with tablesSource() and fails while they differ.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileToSource, mergeConfigs } from 'cn/compiler';
import { defaultConfig } from 'cn/config';

export const TABLES_FILE = fileURLToPath(new URL('../lib/cn-tables.generated.ts', import.meta.url));

export function tablesSource(extension) {
  const banner = '// Generated from lib/cn-config.ts by `pnpm --filter @builtiz/web cn-tables`. Do not edit.\n// @ts-nocheck';
  return compileToSource(mergeConfigs(defaultConfig(), extension), { lang: 'ts', banner });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { CN_EXTENSION } = await import('../lib/cn-config.ts');
  writeFileSync(TABLES_FILE, tablesSource(CN_EXTENSION));
  console.log(`Wrote ${TABLES_FILE}`);
}
