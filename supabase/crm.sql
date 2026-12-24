-- Run once in Supabase > SQL Editor: history of what the team does on each request.
create table if not exists lead_events (
  id         bigint generated always as identity primary key,
  lead_id    bigint not null references leads(id) on delete cascade,
  author     text not null,
  kind       text not null,   -- VIEW, STATUS, NOTE, CALL, DISCLOSURE
  body       text not null default '',
  created_at timestamptz not null default now()
);
alter table lead_events enable row level security;
