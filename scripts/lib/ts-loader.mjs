import fs from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CANDIDATE_SUFFIXES = [
  '.ts',
  '.tsx',
  '.mts',
  '.mjs',
  '.js',
  '/index.ts',
  '/index.tsx',
  '/index.mjs',
  '/index.js',
];

function isExistingFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Lightweight Node 22.15+/24 ESM resolution hook so server scripts can directly
 * import extensionless TypeScript modules from `src/` (Expo/Metro convention)
 * without requiring third-party runtime transpilers.
 */
if (typeof module.registerHooks === 'function') {
  module.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (
        (specifier.startsWith('./') || specifier.startsWith('../')) &&
        context.parentURL &&
        context.parentURL.startsWith('file://')
      ) {
        const parentDir = path.dirname(fileURLToPath(context.parentURL));
        const basePath = path.resolve(parentDir, specifier);

        if (!isExistingFile(basePath)) {
          for (const suffix of CANDIDATE_SUFFIXES) {
            const candidate = `${basePath}${suffix}`;
            if (isExistingFile(candidate)) {
              return nextResolve(pathToFileURL(candidate).href, context);
            }
          }
        }
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url.endsWith('.json') && !context.importAttributes?.type) {
        return nextLoad(url, {
          ...context,
          importAttributes: { ...context.importAttributes, type: 'json' },
        });
      }
      return nextLoad(url, context);
    },
  });
}
