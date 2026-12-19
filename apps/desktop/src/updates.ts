/**
 * Updates of the installed app (ADR-0022): tauri-plugin-updater reads latest.json from the GitHub
 * Releases of the repository, checks its signature with the public key of tauri.conf.json and runs
 * the new installer. In development, and in a browser, there is nothing to update.
 */
export interface AppUpdate {
  version: string;
  notes: string | undefined;
  /** Downloads, verifies and installs; the installer closes the app and opens the new one. */
  install(): Promise<void>;
}

export const updatesSupported = (): boolean => '__TAURI_INTERNALS__' in window && !import.meta.env.DEV;

/** The update on offer, if any (none in development). */
export async function findUpdate(): Promise<AppUpdate | undefined> {
  if (!updatesSupported()) return undefined;
  const { check } = await import('@tauri-apps/plugin-updater');
  const u = await check();
  if (!u) return undefined;
  return {
    version: u.version,
    notes: u.body,
    install: async () => {
      await u.downloadAndInstall();
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    },
  };
}
