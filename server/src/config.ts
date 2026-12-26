export interface AppConfig {
  port: number;
  databaseUrl: string;
  appPassword: string;
  sessionSecret: string;
  production: boolean;
  dailyBuildLimit: number;
  github: { apiUrl: string; repo: string; branch: string; token: string };
}

export const CONFIG = Symbol('CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const problems: string[] = [];
  const need = (name: string, min: number) => {
    const value = env[name] ?? '';
    if (value.length < min) problems.push(`${name} مطلوب، وأقل طول له ${min} حرف`);
    return value;
  };
  const config: AppConfig = {
    port: Number(env.PORT) || 3000,
    databaseUrl: need('DATABASE_URL', 1),
    appPassword: need('APP_PASSWORD', 10),
    sessionSecret: need('SESSION_SECRET', 32),
    production: env.NODE_ENV === 'production',
    dailyBuildLimit: Number(env.DAILY_BUILD_LIMIT) || 20,
    github: {
      apiUrl: env.GITHUB_API_URL || 'https://api.github.com',
      repo: env.GITHUB_REPO ?? '',
      branch: env.GITHUB_BRANCH || 'main',
      // Optional: the platform opens without it, but says clearly that building is off.
      token: env.GITHUB_TOKEN ?? '',
    },
  };
  if (problems.length) throw new Error(`إعدادات ناقصة:\n- ${problems.join('\n- ')}`);
  return config;
}
