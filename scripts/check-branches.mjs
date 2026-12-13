import { homedir } from 'node:os';
import { resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const base = process.env.COLLAB_BASE || resolve(homedir(), 'collab-base');
await import(pathToFileURL(resolve(base, 'scripts/check-branches.mjs')));
