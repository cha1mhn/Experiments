-- Private schema: not exposed through Supabase's REST API.
create schema if not exists deal_desk;

create table if not exists deal_desk.approval_requests (
  seq            bigint generated always as identity,
  id             uuid primary key,
  quote_id       text not null,
  deal_id        text not null,
  payload_hash   text not null,
  policy_version text not null,
  status         text not null check (status in ('auto_approved','pending','approved','rejected','superseded')),
  roles          jsonb not null,
  snapshot       jsonb not null,
  created_at     timestamptz not null default now()
);
create index if not exists approval_requests_quote on deal_desk.approval_requests (quote_id, payload_hash);

create table if not exists deal_desk.approval_decisions (
  request_id  uuid not null references deal_desk.approval_requests(id),
  role        text not null,
  approver_id text not null,
  decision    text not null check (decision in ('approved','rejected')),
  note        text,
  decided_at  timestamptz not null default now(),
  primary key (request_id, role)
);

create table if not exists deal_desk.users (
  id            uuid primary key,
  email         text unique not null,
  password_hash text not null,
  is_admin      boolean not null default false,
  approval_role text,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);

alter table deal_desk.approval_requests  enable row level security;
alter table deal_desk.approval_decisions enable row level security;
alter table deal_desk.users              enable row level security;
