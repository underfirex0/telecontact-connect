-- Telecontact Connect: run once in Supabase > SQL Editor.
create table if not exists conversations (
  wa_number  text primary key,
  id         uuid not null,
  state      text not null,
  data       jsonb not null default '{}',
  version    int  not null default 1,
  updated_at timestamptz not null default now()
);

create sequence if not exists lead_seq;

create table if not exists leads (
  id               bigint generated always as identity primary key,
  reference        text not null unique
                   default 'TC-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('lead_seq')::text, 5, '0'),
  conversation_id  uuid not null unique,
  status           text not null default 'NEW',
  company_name     text not null,
  intent           text not null,
  need             text not null,
  details          jsonb not null default '{}',
  customer_name    text not null,
  contact_phone    text not null,
  wa_number        text not null,
  share_with_others boolean not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists consent_events (
  id              bigint generated always as identity primary key,
  conversation_id uuid not null,
  wa_number       text not null,
  kind            text not null,   -- SELECTED_COMPANY or OTHER_PROFESSIONALS
  granted         boolean not null,
  company_name    text not null,
  text_version    text not null,
  text_shown      text not null,
  data_shared     text not null,
  created_at      timestamptz not null default now(),
  unique (conversation_id, kind)
);

create table if not exists messages (
  id              bigint generated always as identity primary key,
  conversation_id uuid not null,
  direction       text not null,   -- IN or OUT
  body            text not null,
  created_at      timestamptz not null default now()
);

create table if not exists processed_messages (
  id         text primary key,
  created_at timestamptz not null default now()
);

-- Locked: only the server key can read or write. The public key gets nothing.
alter table conversations      enable row level security;
alter table leads              enable row level security;
alter table consent_events     enable row level security;
alter table messages           enable row level security;
alter table processed_messages enable row level security;
