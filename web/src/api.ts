import { useCallback, useEffect, useRef, useState } from 'react';

export type BuildStatus = 'queued' | 'preparing' | 'building' | 'signing' | 'succeeded' | 'failed';

export interface Build {
  id: string;
  projectId: string;
  versionName: string;
  status: BuildStatus;
  progress: number | null;
  errorMessage: string | null;
  hasLog: boolean;
  apkSize: number | null;
  apkSha256: string | null;
  apkExpiresAt: string | null;
  downloadable: boolean;
  signing: 'permanent' | 'temporary' | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}
export type BuildWithApp = Build & { appName: string };
export type Orientation = 'auto' | 'portrait' | 'landscape';

export interface Project {
  id: string;
  appName: string;
  /** null when the app's pages are packed inside it. */
  websiteUrl: string | null;
  site: { fileCount: number; size: number } | null;
  liveActive: boolean;
  packageId: string;
  iconUrl: string | null;
  primaryColor: string;
  splashColor: string;
  splashText: string;
  darkMode: boolean;
  orientation: Orientation;
  allowCamera: boolean;
  allowLocation: boolean;
  appLock: boolean;
  shareToken: string | null;
  shareButton: boolean;
  tapVibration: boolean;
  lastVersion: number;
  createdAt: string;
  updatedAt: string;
}
export type ProjectWithBuild = Project & { latestBuild: Build | null };
export type ProjectWithBuilds = Project & { builds: Build[] };
export interface Stats { projects: number; apps: number; succeeded: number; failed: number; running: number }
export interface Engine { ready: boolean; message: string; repo: string; dailyBuildLimit: number }
export interface SiteCheck { finalUrl: string; title: string | null; framable: boolean; warning: string | null }

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly field?: string) {
    super(message);
  }
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { 'x-requested-with': 'web2apk', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('تعذّر الاتصال بالمنصة، تأكد من الإنترنت', 0);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (res.ok && data !== null) return data;
  if (res.status === 401 && path !== '/auth/login' && path !== '/auth/me') window.dispatchEvent(new Event('signed-out'));
  throw new ApiError(data?.message ?? 'صار خطأ غير متوقع، حاول مرة أخرى', res.status, data?.field);
}

export interface Live {
  url: string;
  banner: { on: boolean; text: string; color: string; link: string };
  message: { on: boolean; title: string; body: string; button: string; link: string };
  update: { on: boolean; notes: string; required: boolean };
}

export async function uploadSite(file: File) {
  let res: Response;
  try {
    res = await fetch('/api/uploads', {
      method: 'POST',
      headers: { 'x-requested-with': 'web2apk', 'content-type': 'application/octet-stream' },
      body: file,
    });
  } catch {
    throw new ApiError('انقطع الاتصال أثناء الرفع، حاول مرة أخرى', 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new ApiError(data?.message ?? 'تعذّر رفع الملف، حاول مرة أخرى', res.status, 'site');
  return data as { id: string; fileCount: number; size: number };
}

export const isActive = (status: BuildStatus) => status !== 'succeeded' && status !== 'failed';

/** Loads data and, while `keepFresh` says so, refreshes it every few seconds. */
export function useData<T>(path: string, keepFresh?: (data: T) => boolean) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const fresh = useRef(keepFresh);
  fresh.current = keepFresh;

  const load = useCallback(async () => {
    try {
      const next = await api<T>(path);
      setData(next);
      setError(null);
    } catch (e) {
      setError(e as ApiError);
    }
  }, [path]);

  useEffect(() => {
    setData(null);
    void load();
  }, [load]);

  const refreshing = data !== null && !!fresh.current?.(data);
  useEffect(() => {
    if (!refreshing) return;
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [refreshing, load]);

  return { data, error, reload: load };
}

const LOCALE = 'ar-SA-u-ca-gregory-nu-latn';
export const formatDate = (iso: string) =>
  new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
export const formatSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} كيلوبايت` : `${(bytes / 1024 / 1024).toFixed(2)} ميجابايت`;
