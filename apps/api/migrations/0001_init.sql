create extension if not exists pgcrypto;

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  role text not null check (role in ('producer', 'transporter', 'verifier', 'admin')),
  password_hash text not null,
  created_at timestamptz not null default now()
);

create table sites (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('mine', 'weighbridge', 'border')),
  country text not null,
  lat double precision not null,
  lng double precision not null,
  created_at timestamptz not null default now()
);

create table device_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id),
  public_key char(64) not null,
  label text not null default '',
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (user_id, public_key)
);

create sequence lot_code_seq start 1;

create table lots (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  mineral text not null,
  mine_site_id uuid not null references sites(id),
  status text not null default 'at_mine'
    check (status in ('at_mine', 'in_transit', 'at_border', 'cleared', 'held')),
  head_hash char(64),
  client_lot_ref uuid unique,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);

create table photos (
  sha256 char(64) primary key,
  mime text not null,
  bytes bytea not null,
  size_bytes integer not null,
  uploaded_by uuid not null references users(id),
  created_at timestamptz not null default now()
);

create table custody_events (
  id uuid primary key default gen_random_uuid(),
  capture_id uuid not null unique,
  lot_id uuid not null references lots(id),
  seq integer not null,
  type text not null check (type in ('ORIGIN', 'PICKUP', 'WEIGHBRIDGE', 'DELIVERY', 'BORDER_INSPECTION')),
  actor_user_id uuid not null references users(id),
  device_key_id uuid not null references device_keys(id),
  payload jsonb not null,
  payload_hash char(64) not null,
  prev_hash char(64) not null,
  event_hash char(64) not null,
  signature char(128) not null,
  captured_at timestamptz not null,
  received_at timestamptz not null,
  unique (lot_id, seq)
);

create index custody_events_lot_idx on custody_events (lot_id, seq);

-- Custody events are append-only AT THE DATABASE LEVEL. The application is not
-- trusted for this property; any UPDATE or DELETE raises.
create function forbid_custody_event_change() returns trigger as $$
begin
  raise exception 'custody_events is append-only: % is forbidden', tg_op;
end;
$$ language plpgsql;

create trigger custody_events_append_only
  before update or delete on custody_events
  for each row execute function forbid_custody_event_change();

create table flags (
  id uuid primary key default gen_random_uuid(),
  lot_id uuid not null references lots(id),
  event_id uuid references custody_events(id),
  type text not null,
  severity text not null check (severity in ('info', 'warning', 'critical')),
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create index flags_lot_idx on flags (lot_id);

create table share_links (
  token text primary key,
  lot_id uuid not null references lots(id),
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);

create table api_keys (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  key_hash char(64) not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
