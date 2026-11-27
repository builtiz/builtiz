import { createEngine, wrapClsx } from 'cn/engine';
import tables from './cn-tables.generated';

/**
 * Joins class names and drops the ones a later class overrides, knowing the app's named text sizes (`cn-config.ts`).
 * Every component imports it from here, never from the `cn` package.
 */
const engine = createEngine(tables);
export const cn = wrapClsx(engine.mergeString, engine);
