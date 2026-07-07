export interface Config {
  databaseUrl: string;
  jwtSecret: string;
  port: number;
  host: string;
  /** absolute path to the built web app; empty string disables SPA serving */
  webDist: string;
  /** demo API key seeded for the mock passport service (demo convenience only) */
  seedDemoApiKey: string;
  publicBaseUrl: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    databaseUrl: env.DATABASE_URL ?? 'postgres://terratrace:terratrace@localhost:5432/terratrace',
    jwtSecret: env.JWT_SECRET ?? 'dev-secret-change-me',
    port: Number(env.PORT ?? 8080),
    host: env.HOST ?? '0.0.0.0',
    webDist: env.WEB_DIST ?? '',
    seedDemoApiKey: env.SEED_DEMO_API_KEY ?? 'tt_demo_2f8c1a4be9d7c305',
    publicBaseUrl: env.PUBLIC_BASE_URL ?? 'http://localhost:8080',
  };
}
