import fs from 'node:fs';
import path from 'node:path';

/**
 * Loads key=value pairs from `.env.local` (if present) into `process.env`
 * without overriding variables already injected by the shell or GitHub Actions.
 * Never logs secret values.
 */
export function loadLocalEnv(cwd: string = process.cwd()): {
  loadedFiles: string[];
} {
  const loadedFiles: string[] = [];
  const candidates = ['.env.local', '.env'];

  for (const filename of candidates) {
    const filePath = path.resolve(cwd, filename);
    if (!fs.existsSync(filePath)) continue;

    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      const eqIndex = trimmed.indexOf('=');
      if (eqIndex <= 0) continue;

      const key = trimmed.slice(0, eqIndex).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

      let value = trimmed.slice(eqIndex + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }

      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }

    loadedFiles.push(filename);
  }

  return { loadedFiles };
}
