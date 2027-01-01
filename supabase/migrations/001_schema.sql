-- Grade 3 Mathematics Online Examination: tables
-- Every table has Row Level Security on and no policies, so the public API keys
-- can read nothing. Only the server function (service_role) reaches this data.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table public.settings (
  id                 int primary key default 1 check (id = 1),
  school_name        text not null default 'Our School',
  exam_title         text not null default 'Grade 3 Mathematics Examination',
  exam_open          boolean not null default true,
  roster_only        boolean not null default false,
  -- immediate = after submitting, after_all = when everyone has finished, hidden = never
  results_mode       text not null default 'immediate' check (results_mode in ('immediate','after_all','hidden')),
  show_answers       boolean not null default false,
  sheet_url          text,
  sheet_key          text not null default encode(extensions.gen_random_bytes(24),'hex'),
  question_seconds   int not null default 180 check (question_seconds between 10 and 3600)
);
insert into public.settings (id) values (1);

create table public.questions (
  q        int primary key check (q between 1 and 200),
  topic    text not null,
  kind     text not null check (kind in ('mcq','fill','number','word')),
  marks    int not null check (marks > 0),
  prompt   text not null,
  options  jsonb,           -- [{id,text}] for mcq
  art      jsonb,           -- picture description drawn by the browser
  unit     text,
  answer   text not null    -- option id, or the number as text. NEVER sent during an exam.
);

create table public.roster (
  roll_key text primary key,
  name     text not null default ''
);

create table public.students (
  id         uuid primary key default gen_random_uuid(),
  roll_key   text not null unique,   -- one roll number = one student = one attempt
  roll       text not null,
  name       text not null,
  class      text not null,
  section    text not null,
  school     text not null,
  created_at timestamptz not null default clock_timestamp()
);

create table public.attempts (
  id            uuid primary key default gen_random_uuid(),
  student_id    uuid not null unique references public.students(id) on delete cascade,
  status        text not null default 'registered' check (status in ('registered','in_progress','submitted')),
  token_hash    text not null unique,
  resume_hash   text not null,
  started_at    timestamptz,
  ends_at       timestamptz,
  current_q     int,
  q_opened_at   timestamptz,
  submitted_at  timestamptz,
  submit_reason text check (submit_reason in ('student','time_up','teacher')),
  receipt       text unique,
  total_marks   int,
  marks         int,
  percentage    numeric(5,2),
  leave_count   int not null default 0,
  replaces_old  boolean not null default false,
  sheet_status  text not null default 'pending' check (sheet_status in ('pending','sent','error')),
  sheet_tries   int not null default 0,
  sheet_error   text,
  sheet_claimed_at timestamptz,
  sheet_sent_at timestamptz
);
create index attempts_status_idx on public.attempts(status, ends_at);

create table public.attempt_answers (
  attempt_id   uuid not null references public.attempts(id) on delete cascade,
  q            int not null references public.questions(q),
  value        text,
  used_seconds numeric not null default 0,
  locked_at    timestamptz,
  is_correct   boolean,
  marks        int,
  primary key (attempt_id, q)
);

create table public.events (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default clock_timestamp(),
  kind       text not null,
  roll       text,
  detail     text
);
create index events_kind_idx on public.events(kind, at desc);
create index events_roll_idx on public.events(roll, at desc);

create table public.admins (
  username   text primary key,
  pass_hash  text not null,
  role       text not null check (role in ('admin','viewer')),
  created_at timestamptz not null default clock_timestamp()
);
create table public.admin_sessions (
  token_hash text primary key,
  username   text not null references public.admins(username) on delete cascade,
  expires_at timestamptz not null
);
create index admin_sessions_user_idx on public.admin_sessions(username);
create table public.setup_codes (
  code_hash  text primary key,
  expires_at timestamptz not null
);

do $$ declare t text; begin
  foreach t in array array['settings','questions','roster','students','attempts','attempt_answers','events','admins','admin_sessions','setup_codes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
