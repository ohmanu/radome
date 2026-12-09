import { join } from 'node:path';

/** Default interactive shell (Windows only): PowerShell 7 if it is on PATH, else Windows PowerShell. */
export function defaultShell(
  env: Record<string, string | undefined>,
  exists: (path: string) => boolean,
): { shell: string; args: string[] } {
  const dirs = (env['PATH'] ?? env['Path'] ?? '').split(';').filter(Boolean);
  const pwsh = dirs.map((d) => join(d, 'pwsh.exe')).find(exists);
  return { shell: pwsh ?? 'powershell.exe', args: ['-NoLogo'] };
}
