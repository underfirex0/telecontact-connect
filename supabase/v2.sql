-- Version 2. Run once in Supabase > SQL Editor, BEFORE pushing the new code.
-- Only adds things: existing requests, consents and messages are kept. Safe to run again.

create table if not exists companies (
  id             bigint generated always as identity primary key,
  code           text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 10),
  name           text not null,
  activity       text not null default '',
  city           text not null default '',
  phone          text not null default '',
  whatsapp       text not null default '',
  contact_person text not null default '',
  email          text not null default '',
  subscription   text not null default 'NONE',   -- NONE, TRIAL, ACTIVE, PAUSED
  notes          text not null default '',
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- One row per click on a listing button. The reference ties the WhatsApp message to the company.
create table if not exists clicks (
  ref        text primary key,
  company_id bigint not null references companies(id) on delete cascade,
  source     text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at    timestamptz
);

-- One row per conversation started, for statistics. No personal data.
create table if not exists sessions (
  id           uuid primary key,
  company_id   bigint references companies(id) on delete set null,
  company_name text not null default '',
  intent       text,
  asked_consent boolean not null default false,
  consent      boolean,
  completed    boolean not null default false,
  created_at   timestamptz not null default now()
);

alter table leads add column if not exists company_id     bigint references companies(id) on delete set null;
alter table leads add column if not exists assigned_to    text;
alter table leads add column if not exists next_action_at timestamptz;
alter table leads add column if not exists outcome        text;
alter table leads add column if not exists client_msg_at  timestamptz;
alter table leads add column if not exists stopped_at     timestamptz;
alter table leads add column if not exists erased_at      timestamptz;

alter table messages add column if not exists wa_id  text;
alter table messages add column if not exists status text;
alter table messages add column if not exists author text;
create index if not exists messages_conversation on messages (conversation_id);
create index if not exists messages_wa_id on messages (wa_id);

create table if not exists lead_events (
  id         bigint generated always as identity primary key,
  lead_id    bigint not null references leads(id) on delete cascade,
  author     text not null,
  kind       text not null,
  body       text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists lead_events_lead on lead_events (lead_id);

-- Every time a client's details are given to a business.
create table if not exists disclosures (
  id           bigint generated always as identity primary key,
  lead_id      bigint not null references leads(id) on delete cascade,
  company_id   bigint references companies(id) on delete set null,
  company_name text not null,
  alternative  boolean not null default false,
  channel      text not null,
  author       text not null,
  created_at   timestamptz not null default now()
);

create table if not exists settings (
  key   text primary key,
  value jsonb not null
);

alter table companies   enable row level security;
alter table clicks      enable row level security;
alter table sessions    enable row level security;
alter table lead_events enable row level security;
alter table disclosures enable row level security;
alter table settings    enable row level security;
