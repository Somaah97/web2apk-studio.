import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Pool, PoolClient, QueryResultRow } from 'pg';
import { AppConfig, CONFIG } from './config';

// Append only: never edit an entry that has already been deployed.
const MIGRATIONS = [
  `
  create table users (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    email text not null unique,
    password_hash text not null,
    role text not null default 'user' check (role in ('admin', 'user')),
    daily_build_limit int,
    created_at timestamptz not null default now()
  );
  create table projects (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references users(id) on delete cascade,
    app_name text not null,
    website_url text not null,
    package_id text not null,
    icon bytea,
    icon_full_bleed boolean not null default false,
    primary_color text not null,
    splash_color text not null,
    splash_text text not null,
    dark_mode boolean not null default false,
    orientation text not null default 'auto' check (orientation in ('auto', 'portrait', 'landscape')),
    last_version int not null default 0,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (user_id, package_id)
  );
  create table builds (
    id uuid primary key default gen_random_uuid(),
    project_id uuid not null references projects(id) on delete cascade,
    version int not null,
    status text not null default 'queued'
      check (status in ('queued', 'preparing', 'building', 'signing', 'succeeded', 'failed')),
    progress int,
    external_id text,
    apk_path text,
    apk_size int,
    apk_sha256 text,
    apk_expires_at timestamptz,
    signing text check (signing in ('permanent', 'temporary')),
    error_message text,
    build_log text,
    created_at timestamptz not null default now(),
    started_at timestamptz,
    completed_at timestamptz,
    unique (project_id, version)
  );
  create index builds_recent on builds (created_at desc);
  create unique index builds_one_active on builds (project_id)
    where status in ('queued', 'preparing', 'building', 'signing');
  `,
  `
  alter table projects
    add column allow_camera boolean not null default false,
    add column allow_location boolean not null default false,
    add column app_lock boolean not null default false,
    add column share_token text unique;
  `,
  `
  create table site_files (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references users(id) on delete cascade,
    data bytea not null,
    sha256 text not null,
    file_count int not null,
    size int not null,
    created_at timestamptz not null default now()
  );
  alter table projects
    add column site_id uuid references site_files(id),
    add column share_button boolean not null default false,
    add column tap_vibration boolean not null default false,
    add column live jsonb not null default '{}',
    add column live_key text not null unique default replace(gen_random_uuid()::text, '-', '');
  `,
];

@Injectable()
export class Db implements OnModuleInit, OnModuleDestroy {
  private readonly pool: Pool;

  constructor(@Inject(CONFIG) config: AppConfig) {
    this.pool = new Pool({ connectionString: config.databaseUrl, max: 5 });
    // A dropped idle connection must not take the server down; the pool reconnects.
    this.pool.on('error', (e) => console.error('Database connection dropped:', e.message));
  }

  async onModuleInit() {
    await this.tx(async (c) => {
      await c.query('select pg_advisory_xact_lock(727272)');
      await c.query('create table if not exists schema_version (version int primary key)');
      const { rows } = await c.query('select coalesce(max(version), 0) as v from schema_version');
      for (let i = rows[0].v; i < MIGRATIONS.length; i++) {
        await c.query(MIGRATIONS[i]);
        await c.query('insert into schema_version values ($1)', [i + 1]);
      }
    });
  }

  onModuleDestroy() {
    return this.pool.end();
  }

  async rows<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pool.query<T>(sql, params)).rows;
  }

  async one<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.rows<T>(sql, params))[0];
  }

  async tx<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      const result = await work(client);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
}
