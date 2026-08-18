#!/usr/bin/env node
// The one entry point an installed `agents` command goes through — and, since `agents
// install`, the one the launchd service goes through too.
//
// Source when it is there, build when it is not. That test is not a preference, it is the
// exact question that matters: `files` ships only bin/ and dist/, so `src/` exists in a
// checkout and never in an installed package — and **Node refuses to strip types for
// anything under node_modules** (ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING, no flag lifts
// it). So the published package must load dist/, and a checkout must not: preferring a build
// there would silently run whatever was compiled last, which is the kind of stale-artifact
// bug that costs an afternoon.
//
// Nothing local could have caught the original version of this. `pnpm start` runs tsx, the
// service used to run `node src/index.ts` from a checkout, and the tests import modules —
// three paths that all avoid the one thing an installed user does first.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = new URL('../src/index.ts', import.meta.url);
await import(existsSync(fileURLToPath(source)) ? source.href : new URL('../dist/index.js', import.meta.url).href);
