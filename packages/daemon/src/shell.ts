import { delimiter, join } from 'node:path';

/** Default interactive shell: PowerShell 7 if installed, else Windows PowerShell; $SHELL elsewhere. */
export function defaultShell(
  platform: NodeJS.Platform,
  env: Record<string, string | undefined>,
  exists: (path: string) => boolean,
): { shell: string; args: string[] } {
  if (platform === 'win32') {
    const dirs = (env['PATH'] ?? env['Path'] ?? '').split(';').filter(Boolean);
    const pwsh = dirs.map((d) => join(d, 'pwsh.exe')).find(exists);
    return { shell: pwsh ?? 'powershell.exe', args: ['-NoLogo'] };
  }
  const dirs = (env['PATH'] ?? '').split(delimiter);
  const sh = env['SHELL'] || (dirs.some((d) => exists(join(d, 'bash'))) ? 'bash' : 'sh');
  return { shell: sh, args: ['-l'] };
}
