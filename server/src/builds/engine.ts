// The rest of the server only knows this contract. To move builds to a dedicated server
// or a Redis/BullMQ worker, add another implementation and select it in app.module.ts.

export interface BuildConfig {
  websiteUrl: string;
  appName: string;
  packageId: string;
  versionCode: number;
  versionName: string;
  iconWebp: string | null;
  iconFullBleed: boolean;
  primaryColor: string;
  splashColor: string;
  splashText: string;
  darkMode: boolean;
  orientation: string;
  allowCamera: boolean;
  allowLocation: boolean;
  appLock: boolean;
  shareButton: boolean;
  tapVibration: boolean;
  liveUrl: string | null;
  /** Pages packed inside the app; the engine downloads them from here. */
  site: { url: string; sha256: string } | null;
}

export interface EngineState {
  status: 'queued' | 'preparing' | 'building' | 'signing' | 'succeeded' | 'failed';
  /** Finished steps out of all steps, or null while nothing has been measured. */
  progress: number | null;
  startedAt?: Date;
  failure?: { reason: string; log: string | null };
  result?: { apkPath: string; size: number; sha256: string; signing: 'permanent' | 'temporary'; expiresAt: Date };
}

export abstract class BuildEngine {
  /** Says whether builds can run now, with an Arabic explanation when they cannot. */
  abstract health(): Promise<{ ready: boolean; message: string }>;
  abstract start(buildId: string, config: BuildConfig): Promise<void>;
  /** Finds the engine's own id for a build; null until the engine has picked it up. */
  abstract locate(buildId: string): Promise<string | null>;
  abstract state(externalId: string): Promise<EngineState>;
  abstract readApk(apkPath: string): Promise<Buffer>;
  /** Stops the build if it is running and deletes what it stored. */
  abstract discard(externalId: string | null, apkPath: string | null): Promise<void>;
}

/** A failure whose message is safe and useful to show to the user. */
export class EngineError extends Error {}
