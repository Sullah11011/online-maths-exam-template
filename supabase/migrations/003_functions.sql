-- All examination rules live here, inside the database, so that each step is
-- one atomic transaction with the attempt row locked.
-- Every function takes one jsonb argument and returns jsonb.
-- A refusal is returned as {"error": code, "message": text}.

-- ---------- small helpers ----------
create function public._err(code text, msg text) returns jsonb
language sql immutable set search_path = public, extensions, pg_temp as
$$ select jsonb_build_object('error', code, 'message', msg) $$;

create function public._hash(t text) returns text
language sql immutable set search_path = public, extensions, pg_temp as
$$ select encode(digest(coalesce(t,''), 'sha256'), 'hex') $$;

create function public._log(k text, r text, d text) returns void
language sql set search_path = public, extensions, pg_temp as
$$ insert into events(kind, roll, detail) values (k, left(r,40), left(d,400)) $$;

-- "7", "07" and "007" are the same student; so are "a-12" and "A-12".
create function public._roll_key(r text) returns text
language sql immutable set search_path = public, extensions, pg_temp as
$$ select regexp_replace(upper(regexp_replace(coalesce(r,''), '\s', '', 'g')), '(^|[^0-9])0+([0-9])', '\1\2', 'g') $$;

create function public._clean(t text, n int) returns text
language sql immutable set search_path = public, extensions, pg_temp as
$$ select left(btrim(regexp_replace(regexp_replace(coalesce(t,''), '[[:cntrl:]<>]', ' ', 'g'), '\s+', ' ', 'g')), n) $$;

create function public._resume_code() returns text
language plpgsql volatile set search_path = public, extensions, pg_temp as $$
declare abc text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; b bytea := gen_random_bytes(6); s text := '';
begin
  for i in 0..5 loop s := s || substr(abc, (get_byte(b,i) % 32) + 1, 1); end loop;
  return s;
end $$;

-- Reads a typed number kindly: "1,000", " 35 ", "Rs 35", "35 rupees" and "35.0" all work.
create function public._number(v text) returns text
language sql immutable set search_path = public, extensions, pg_temp as $$
  select coalesce((
    select ltrim(m[1], '0') || case when ltrim(m[1],'0') = '' then '0' else '' end
    from regexp_matches(lower(regexp_replace(coalesce(v,''), '[,\s]', '', 'g')), '^(?:rs\.?)?([0-9]{1,12})(?:\.0*)?[a-z]*\.?$') m), '')
$$;

create function public._is_right(kind text, answer text, v text) returns boolean
language sql immutable set search_path = public, extensions, pg_temp as
$$ select case when kind = 'mcq' then coalesce(v,'') = answer else _number(v) = answer end $$;

-- ---------- marking ----------
create function public._finish(aid uuid, at_time timestamptz, reason text) returns void
language plpgsql set search_path = public, extensions, pg_temp as $$
declare got int; tot int;
begin
  update attempt_answers aa
     set is_correct = _is_right(q.kind, q.answer, aa.value),
         marks = case when _is_right(q.kind, q.answer, aa.value) then q.marks else 0 end
    from questions q where q.q = aa.q and aa.attempt_id = aid;
  select coalesce(sum(aa.marks),0) into got from attempt_answers aa where attempt_id = aid;
  select sum(marks) into tot from questions;
  update attempts set status = 'submitted', submitted_at = at_time, submit_reason = reason,
         receipt = 'MATH-' || upper(encode(gen_random_bytes(4),'hex')),
         total_marks = tot, marks = got, percentage = round(got * 100.0 / tot, 2),
         current_q = null, q_opened_at = null, sheet_status = 'pending'
   where id = aid and status = 'in_progress';
end $$;

-- ---------- the clock ----------
-- Moves an attempt forward to "now" by the server's clock. Each question owns
-- question_seconds; time passes only on the open question. When it runs out the
-- question locks and the next one with time left opens. The whole-exam end time
-- always wins. Returns the locked, up-to-date row.
create function public._advance(aid uuid) returns public.attempts
language plpgsql set search_path = public, extensions, pg_temp as $$
declare a attempts; lim numeric; used numeric; gone numeric; nxt int; t timestamptz;
begin
  select * into a from attempts where id = aid for update;
  if a.status is distinct from 'in_progress' then return a; end if;
  t := least(clock_timestamp(), a.ends_at);
  select question_seconds into lim from settings;
  loop
    select used_seconds into used from attempt_answers where attempt_id = aid and q = a.current_q;
    gone := extract(epoch from t - a.q_opened_at);
    exit when used + gone < lim - 0.01;
    a.q_opened_at := a.q_opened_at + make_interval(secs => greatest(lim - used, 0)::float8);
    update attempt_answers set used_seconds = lim, locked_at = a.q_opened_at where attempt_id = aid and q = a.current_q;
    select aa.q into nxt from attempt_answers aa where attempt_id = aid and aa.used_seconds < lim - 0.01
      order by (aa.q <= a.current_q), aa.q limit 1;
    if nxt is null then
      perform _finish(aid, least(a.q_opened_at, a.ends_at), 'time_up');
      select * into a from attempts where id = aid; return a;
    end if;
    a.current_q := nxt;
  end loop;
  if clock_timestamp() >= a.ends_at then
    perform _finish(aid, a.ends_at, 'time_up');
  else
    update attempts set current_q = a.current_q, q_opened_at = a.q_opened_at where id = aid;
  end if;
  select * into a from attempts where id = aid;
  return a;
end $$;

-- Marks every paper whose two hours are over, even if the browser was closed.
create function public.exam_finalize_expired() returns int
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare r record; n int := 0;
begin
  for r in select id from attempts where status = 'in_progress' and ends_at <= clock_timestamp() order by id loop
    perform _advance(r.id); n := n + 1;
  end loop;
  return n;
end $$;

create function public._results_open() returns boolean
language sql stable set search_path = public, extensions, pg_temp as $$
  select case s.results_mode
    when 'immediate' then true
    when 'hidden' then false
    else not exists (select 1 from attempts where status <> 'submitted')
     and not (s.roster_only and exists (select 1 from roster r where not exists (select 1 from students st where st.roll_key = r.roll_key)))
  end from settings s
$$;

create function public._review(aid uuid) returns jsonb
language sql stable set search_path = public, extensions, pg_temp as $$
  select jsonb_agg(jsonb_build_object('q', q.q, 'topic', q.topic, 'prompt', q.prompt, 'marks', q.marks, 'got', aa.marks,
    'correct', aa.is_correct, 'unit', q.unit,
    'yours', case when q.kind='mcq' then (select o->>'text' from jsonb_array_elements(q.options) o where o->>'id' = aa.value) else aa.value end,
    'answer', case when q.kind='mcq' then (select o->>'text' from jsonb_array_elements(q.options) o where o->>'id' = q.answer) else q.answer end) order by q.q)
  from attempt_answers aa join questions q on q.q = aa.q where aa.attempt_id = aid
$$;

create function public._state(aid uuid) returns jsonb
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare a attempts; s students; c settings; r jsonb; now_ timestamptz := clock_timestamp();
begin
  select * into a from attempts where id = aid;
  select * into s from students where id = a.student_id;
  select * into c from settings;
  r := jsonb_build_object('status', a.status, 'school', s.school, 'title', c.exam_title,
    'student', jsonb_build_object('name', s.name, 'roll', s.roll, 'class', s.class, 'section', s.section));
  if a.status = 'in_progress' then
    r := r || jsonb_build_object(
      'current', a.current_q,
      'totalLeft', greatest(0, extract(epoch from a.ends_at - now_)),
      'qLimit', c.question_seconds,
      'questions', (select jsonb_agg(jsonb_build_object('q', aa.q, 'v', aa.value,
          'left', greatest(0, c.question_seconds - aa.used_seconds - case when aa.q = a.current_q then extract(epoch from now_ - a.q_opened_at) else 0 end)) order by aa.q)
        from attempt_answers aa where aa.attempt_id = aid));
  elsif a.status = 'submitted' then
    r := r || jsonb_build_object('receipt', a.receipt, 'submittedAt', a.submitted_at, 'startedAt', a.started_at, 'reason', a.submit_reason,
      'answered', (select count(*) from attempt_answers where attempt_id = aid and coalesce(value,'') <> ''));
    if _results_open() then
      r := r || jsonb_build_object('result', jsonb_build_object('marks', a.marks, 'total', a.total_marks, 'percentage', a.percentage));
      if c.show_answers then r := r || jsonb_build_object('review', _review(aid)); end if;
    end if;
  end if;
  return r;
end $$;

-- ---------- student actions ----------
create function public.exam_info(p jsonb) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as $$
  select jsonb_build_object('school', school_name, 'title', exam_title, 'open', exam_open,
    'questions', (select count(*) from questions), 'marks', (select sum(marks) from questions), 'questionSeconds', question_seconds) from settings
$$;

create function public.exam_register(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare c settings; nm text := _clean(p->>'name',80); rl text := upper(_clean(p->>'roll',20)); k text := _roll_key(p->>'roll');
  cl text := _clean(p->>'class',30); se text := _clean(p->>'section',30); sc text := _clean(p->>'school',100);
  sid uuid; tok text; code text;
begin
  select * into c from settings;
  if not c.exam_open then return _err('closed','The exam is not open right now. Please ask your teacher.'); end if;
  if nm = '' or rl = '' or cl = '' or se = '' or sc = '' then return _err('missing','Please fill in every box.'); end if;
  if nm !~ '[[:alpha:]]' or nm ~ '[0-9]' then return _err('bad_name','Please write your name using letters.'); end if;
  if k !~ '^[A-Z0-9][A-Z0-9/-]{0,19}$' or k !~ '[0-9]' then
    return _err('bad_roll','Please check your roll number. It needs a number, like 12 or 3A-12.'); end if;
  if c.roster_only and not exists (select 1 from roster where roll_key = k) then
    perform _log('not_on_list', k, nm);
    return _err('not_listed','This roll number is not on the class list. Please ask your teacher.'); end if;

  -- The unique index on roll_key decides: if two devices register together, exactly one wins.
  insert into students(roll_key, roll, name, class, section, school) values (k, rl, nm, cl, se, sc)
    on conflict (roll_key) do nothing returning id into sid;
  if sid is null then
    perform _log('duplicate_registration', k, 'Tried again with the name ' || nm);
    return _err('duplicate','This roll number has already been used. If this is your exam, use your exam code to continue.'); end if;

  tok := encode(gen_random_bytes(32),'hex'); code := _resume_code();
  insert into attempts(student_id, token_hash, resume_hash, replaces_old)
    values (sid, _hash(tok), _hash(k||':'||code), exists(select 1 from events where kind='attempt_reset' and roll=k));
  perform _log('registered', k, nm);
  return jsonb_build_object('token', tok, 'code', code);
end $$;

create function public.exam_resume(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare k text := _roll_key(p->>'roll'); code text := upper(regexp_replace(coalesce(p->>'code',''),'[^A-Za-z0-9]','','g')); aid uuid; h text; tok text;
begin
  perform pg_advisory_xact_lock(hashtext('resume:'||k));
  if (select count(*) from events where kind='resume_failed' and roll=left(k,40) and at > clock_timestamp() - interval '10 minutes') >= 6 then
    return _err('wait','Too many tries. Please ask your teacher for a new exam code.'); end if;
  select a.id, a.resume_hash into aid, h from attempts a join students s on s.id=a.student_id where s.roll_key=k;
  if aid is null or h <> _hash(k||':'||code) then
    perform _log('resume_failed', k, null);
    return _err('bad_code','The roll number or exam code is not right. Please check both.'); end if;
  tok := encode(gen_random_bytes(32),'hex');
  update attempts set token_hash=_hash(tok) where id=aid;  -- the old device stops working
  perform _log('resumed', k, null);
  return jsonb_build_object('token', tok);
end $$;

create function public._who(p jsonb) returns uuid
language sql stable set search_path = public, extensions, pg_temp as
$$ select id from attempts where token_hash = _hash(p->>'token') $$;

create function public.exam_state(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare aid uuid := _who(p);
begin
  if aid is null then return _err('signed_out','This exam is open on another device. Use your exam code to continue here.'); end if;
  perform _advance(aid);
  return _state(aid);
end $$;

create function public.exam_start(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare aid uuid := _who(p); a attempts; c settings; n int;
begin
  if aid is null then return _err('signed_out','Please register or use your exam code.'); end if;
  select * into a from attempts where id=aid for update;
  if a.status = 'registered' then
    select * into c from settings;
    if not c.exam_open then return _err('closed','The exam is not open right now. Please ask your teacher.'); end if;
    select count(*) into n from questions;
    insert into attempt_answers(attempt_id, q) select aid, q from questions;
    update attempts set status='in_progress', started_at=clock_timestamp(),
      ends_at=clock_timestamp() + make_interval(secs => c.question_seconds * n),
      current_q=(select min(q) from questions), q_opened_at=clock_timestamp() where id=aid;
    perform _log('started', (select roll_key from students where id=a.student_id), null);
  else perform _advance(aid); end if;
  return _state(aid);
end $$;

-- The questions, without answers, and only once the exam has started.
create function public.exam_paper(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare aid uuid := _who(p);
begin
  if aid is null then return _err('signed_out','Please use your exam code.'); end if;
  if (select status from attempts where id=aid) <> 'in_progress' then return _err('not_started','The exam is not running.'); end if;
  return (select jsonb_build_object('paper', jsonb_agg(jsonb_build_object('q',q,'topic',topic,'kind',kind,'marks',marks,'prompt',prompt,'options',options,'art',art,'unit',unit) order by q)) from questions);
end $$;

-- Save an answer and/or move to another question: {answer:{q,v}, goto:n}
create function public.exam_act(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare aid uuid := _who(p); a attempts; lim numeric; aq int; av text; row_ attempt_answers; g int; note text;
begin
  if aid is null then return _err('signed_out','This exam is open on another device. Use your exam code to continue here.'); end if;
  a := _advance(aid);
  if a.status <> 'in_progress' then return _state(aid); end if;
  select question_seconds into lim from settings;

  if p->'answer' is not null and jsonb_typeof(p->'answer') = 'object' then
    aq := (p->'answer'->>'q')::int; av := nullif(_clean(p->'answer'->>'v', 30),'');
    select * into row_ from attempt_answers where attempt_id=aid and q=aq;
    -- an answer already on its way when the question closed gets 5 seconds to arrive
    if row_.q is not null and (row_.locked_at is null or clock_timestamp() - row_.locked_at < interval '5 seconds') then
      update attempt_answers set value=av where attempt_id=aid and q=aq;
    else note := 'locked'; end if;
  end if;

  if p ? 'goto' then
    g := (p->>'goto')::int;
    if g is distinct from a.current_q then
      if exists (select 1 from attempt_answers where attempt_id=aid and q=g and used_seconds < lim - 0.01) then
        update attempt_answers set used_seconds = least(lim, used_seconds + greatest(0, extract(epoch from clock_timestamp() - a.q_opened_at))) where attempt_id=aid and q=a.current_q;
        update attempts set current_q=g, q_opened_at=clock_timestamp() where id=aid;
      else note := 'no_time_left'; end if;
    end if;
  end if;
  return _state(aid) || case when note is null then '{}'::jsonb else jsonb_build_object('note', note) end;
end $$;

create function public.exam_submit(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare aid uuid := _who(p); a attempts; was text; k text; aq int; l timestamptz;
begin
  if aid is null then return _err('signed_out','Please use your exam code.'); end if;
  select status into was from attempts where id=aid for update;
  select s.roll_key into k from students s join attempts x on x.student_id=s.id where x.id=aid;
  if was = 'registered' then return _err('not_started','The exam has not started.'); end if;
  if was = 'submitted' then
    perform _log('duplicate_submission', k, 'Submitted again; the first paper was kept');
    return _state(aid) || '{"already":true}'::jsonb;
  end if;
  a := _advance(aid);
  if a.status = 'in_progress' then
    if jsonb_typeof(p->'answer') = 'object' then
      aq := (p->'answer'->>'q')::int;
      update attempt_answers set value = nullif(_clean(p->'answer'->>'v',30),'') where attempt_id=aid and q=aq
        and (locked_at is null or clock_timestamp() - locked_at < interval '5 seconds');
    end if;
    perform _finish(aid, clock_timestamp(), 'student');
    perform _log('submitted', k, null);
  end if;
  return _state(aid);
end $$;

create function public.exam_left(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare aid uuid := _who(p); n int;
begin
  if aid is null then return '{"ok":false}'; end if;
  update attempts set leave_count = leave_count + 1 where id=aid and status='in_progress' returning leave_count into n;
  if n <= 50 then
    perform _log('left_page', (select s.roll_key from students s join attempts a on a.student_id=s.id where a.id=aid),
      case p->>'why' when 'fullscreen' then 'Left full screen' else 'Went to another tab or app' end);
  end if;
  return '{"ok":true}';
end $$;

-- ---------- administrator ----------
create function public._admin(p jsonb, need_edit boolean) returns public.admins
language plpgsql stable set search_path = public, extensions, pg_temp as $$
declare r admins;
begin
  select a.* into r from admin_sessions s join admins a using (username) where s.token_hash=_hash(p->>'token') and s.expires_at > clock_timestamp();
  if need_edit and r.role is distinct from 'admin' then r := null; end if;
  return r;
end $$;

create function public._new_session(u text) returns jsonb
language plpgsql set search_path = public, extensions, pg_temp as $$
declare tok text := encode(gen_random_bytes(32),'hex');
begin
  delete from admin_sessions where expires_at < clock_timestamp();
  insert into admin_sessions values (_hash(tok), u, clock_timestamp() + interval '8 hours');
  return jsonb_build_object('token', tok, 'username', u, 'role', (select role from admins where username=u));
end $$;

create function public._check_login(u text, pw text) returns text
language sql immutable set search_path = public, extensions, pg_temp as $$
  select case when u !~ '^[a-z0-9._-]{3,30}$' then 'Use 3 to 30 letters or numbers for the username.'
    when length(coalesce(pw,'')) < 10 then 'Use at least 10 characters for the password.'
    when octet_length(pw) > 72 then 'Use a shorter password (72 characters at most).' end
$$;

-- First administrator: needs a one-time setup code, and works only while there is no administrator.
create function public.admin_setup(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare u text := lower(btrim(coalesce(p->>'username',''))); e text;
begin
  perform pg_advisory_xact_lock(hashtext('admin_setup'));
  if exists (select 1 from admins) then return _err('done','Setup is already finished. Please sign in.'); end if;
  if (select count(*) from events where kind='setup_failed' and at > clock_timestamp() - interval '1 hour') >= 10 then
    return _err('wait','Too many wrong codes. Try again in an hour.'); end if;
  if not exists (select 1 from setup_codes where code_hash=_hash(upper(btrim(coalesce(p->>'code','')))) and expires_at > clock_timestamp()) then
    perform _log('setup_failed', null, null); return _err('bad_code','That setup code is not right, or it has expired.'); end if;
  e := _check_login(u, p->>'password'); if e is not null then return _err('weak', e); end if;
  insert into admins values (u, crypt(p->>'password', gen_salt('bf',10)), 'admin');
  delete from setup_codes where true;  -- Supabase refuses a delete without a condition
  perform _log('admin_created', null, u);
  return _new_session(u);
end $$;

create function public.admin_login(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare u text := left(lower(btrim(coalesce(p->>'username',''))),30); h text;
begin
  perform pg_advisory_xact_lock(hashtext('login:'||u));
  if (select count(*) from events where kind='login_failed' and detail=u and at > clock_timestamp() - interval '10 minutes') >= 8 then
    return _err('wait','Too many wrong tries. Please wait 10 minutes.'); end if;
  select pass_hash into h from admins where username=u;
  if crypt(coalesce(p->>'password',''), coalesce(h, '$2a$10$abcdefghijklmnopqrstuuJ8a1Yw0J5m3v6b0cQ0lT9yqkqk1m3yS')) is distinct from h then
    perform _log('login_failed', null, u); return _err('bad_login','The username or password is not right.'); end if;
  return _new_session(u);
end $$;

create function public.admin_logout(p jsonb) returns jsonb
language sql security definer set search_path = public, extensions, pg_temp as
$$ with d as (delete from admin_sessions where token_hash=_hash(p->>'token')) select '{"ok":true}'::jsonb $$;

create function public.admin_needs_setup(p jsonb) returns jsonb
language sql stable security definer set search_path = public, extensions, pg_temp as
$$ select jsonb_build_object('needsSetup', not exists (select 1 from admins)) $$;

create function public.admin_overview(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare me admins := _admin(p,false); c settings;
begin
  if me.username is null then return _err('signed_out','Please sign in.'); end if;
  perform exam_finalize_expired();
  select * into c from settings;
  return jsonb_build_object('me', jsonb_build_object('username',me.username,'role',me.role), 'now', clock_timestamp(),
    'students', coalesce((select jsonb_agg(x order by x->>'created') from (select jsonb_build_object(
        'id', a.id, 'name', s.name, 'roll', s.roll, 'class', s.class, 'section', s.section, 'school', s.school, 'created', s.created_at,
        'status', a.status, 'started', a.started_at, 'submitted', a.submitted_at, 'ends', a.ends_at, 'reason', a.submit_reason,
        'current', a.current_q, 'answered', (select count(*) from attempt_answers z where z.attempt_id=a.id and coalesce(z.value,'')<>''),
        'total', a.total_marks, 'marks', a.marks, 'percentage', a.percentage, 'left', a.leave_count, 'receipt', a.receipt,
        'duplicates', (select count(*) from events e where e.roll=s.roll_key and e.kind in ('duplicate_registration','duplicate_submission') and e.at >= s.created_at),
        'sheet', a.sheet_status, 'sheetError', a.sheet_error) x
      from attempts a join students s on s.id=a.student_id) t), '[]'),
    'missing', case when c.roster_only then coalesce((select jsonb_agg(jsonb_build_object('roll',roll_key,'name',name) order by roll_key) from roster r where not exists (select 1 from students s where s.roll_key=r.roll_key)),'[]') else '[]' end,
    'topics', coalesce((select jsonb_agg(jsonb_build_object('topic',topic,'pct',pct) order by o) from (select q.topic, min(q.q) o, round(100.0*sum(aa.marks)/sum(q.marks),1) pct from attempt_answers aa join questions q on q.q=aa.q join attempts a on a.id=aa.attempt_id where a.status='submitted' group by q.topic) t),'[]'),
    'hardest', coalesce((select jsonb_agg(jsonb_build_object('q',q,'prompt',prompt,'pct',pct) order by pct, q) from (select q.q, q.prompt, round(100.0*avg(aa.is_correct::int),0) pct from attempt_answers aa join questions q on q.q=aa.q join attempts a on a.id=aa.attempt_id where a.status='submitted' group by q.q, q.prompt order by 3, 1 limit 5) t),'[]'),
    'events', coalesce((select jsonb_agg(jsonb_build_object('at',at,'kind',kind,'roll',roll,'detail',detail) order by id desc) from (select * from events where kind in ('duplicate_registration','duplicate_submission','not_on_list','resume_failed','resumed','left_page','attempt_reset','force_submitted','new_code') order by id desc limit 200) e),'[]'),
    'settings', jsonb_build_object('school',c.school_name,'title',c.exam_title,'open',c.exam_open,'rosterOnly',c.roster_only,'resultsMode',c.results_mode,'showAnswers',c.show_answers,
        'resultsOpen', _results_open(), 'rosterCount',(select count(*) from roster))
      || case when me.role='admin' then jsonb_build_object('sheetUrl',c.sheet_url,'sheetKey',c.sheet_key,
        'roster', coalesce((select string_agg(roll_key || case when name='' then '' else ', '||name end, E'\n' order by roll_key) from roster),''),
        'staff',(select jsonb_agg(jsonb_build_object('username',username,'role',role) order by created_at) from admins)) else '{}' end);
end $$;

create function public.admin_student(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare me admins := _admin(p,false); aid uuid := (p->>'id')::uuid;
begin
  if me.username is null then return _err('signed_out','Please sign in.'); end if;
  return jsonb_build_object('status',(select status from attempts where id=aid),
    'review', case when (select status from attempts where id=aid)='submitted' then _review(aid) end,
    'events', coalesce((select jsonb_agg(jsonb_build_object('at',e.at,'kind',e.kind,'detail',e.detail) order by e.id) from events e where e.roll=(select s.roll_key from students s join attempts a on a.student_id=s.id where a.id=aid)),'[]'));
end $$;

create function public.admin_settings(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare me admins := _admin(p,true); url text;
begin
  if me.username is null then return _err('forbidden','Only an administrator can change this.'); end if;
  if p ? 'sheetUrl' then
    url := nullif(btrim(p->>'sheetUrl'),'');
    if url is not null and url !~ '^https://script\.google\.com/(a/macros/[A-Za-z0-9.-]+|macros)/s/[A-Za-z0-9_-]+/exec$' then
      return _err('bad_url','Paste the Web app URL from Apps Script. It starts with https://script.google.com/ and ends with /exec.'); end if;
    if url is distinct from (select sheet_url from settings) then
      update attempts set sheet_status='pending', sheet_tries=0, sheet_error=null, sheet_claimed_at=null where status='submitted'; end if;
    update settings set sheet_url=url where true;
  end if;
  update settings set
    school_name = case when _clean(p->>'school',100)<>'' then _clean(p->>'school',100) else school_name end,
    exam_title  = case when _clean(p->>'title',100)<>'' then _clean(p->>'title',100) else exam_title end,
    exam_open   = coalesce((p->>'open')::boolean, exam_open),
    roster_only = coalesce((p->>'rosterOnly')::boolean, roster_only),
    show_answers= coalesce((p->>'showAnswers')::boolean, show_answers),
    results_mode= coalesce(p->>'resultsMode', results_mode) where true;
  if p ? 'roster' then
    delete from roster where true;
    insert into roster(roll_key, name)
      select distinct on (_roll_key(split_part(l,',',1))) _roll_key(split_part(l,',',1)), _clean(substr(l, length(split_part(l,',',1))+2), 80)
      from regexp_split_to_table(left(p->>'roster',200000), E'\r?\n') l where _roll_key(split_part(l,',',1)) ~ '^[A-Z0-9/-]*[0-9][A-Z0-9/-]*$';
  end if;
  perform _log('settings_changed', null, me.username);
  return '{"ok":true}';
end $$;

-- new_code | force_submit | reset
create function public.admin_attempt(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare me admins := _admin(p,true); a attempts; s students; code text; why text := _clean(p->>'reason',200);
begin
  if me.username is null then return _err('forbidden','Only an administrator can do this.'); end if;
  select * into a from attempts where id=(p->>'id')::uuid;
  if a.id is null then return _err('gone','This student is no longer in the list.'); end if;
  a := _advance(a.id);
  select * into s from students where id=a.student_id;
  if p->>'do' = 'new_code' then
    code := _resume_code();
    update attempts set resume_hash=_hash(s.roll_key||':'||code) where id=a.id;
    delete from events where kind='resume_failed' and roll=s.roll_key;
    perform _log('new_code', s.roll_key, 'By '||me.username);
    return jsonb_build_object('code', code);
  elsif p->>'do' = 'force_submit' then
    if a.status <> 'in_progress' then return _err('not_running','This exam is not in progress.'); end if;
    perform _finish(a.id, clock_timestamp(), 'teacher');
    perform _log('force_submitted', s.roll_key, 'By '||me.username);
    return '{"ok":true}';
  elsif p->>'do' = 'reset' then
    if length(why) < 3 then return _err('reason','Please write a reason.'); end if;
    perform _log('attempt_reset', s.roll_key, format('By %s. Reason: %s. Old attempt: %s, %s, marks %s, receipt %s', me.username, why, s.name, a.status, coalesce(a.marks::text,'none'), coalesce(a.receipt,'none')));
    delete from students where id=s.id;
    return '{"ok":true}';
  end if;
  return _err('bad_request','Unknown action.');
end $$;

create function public.admin_staff(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare me admins := _admin(p,true); u text := lower(btrim(coalesce(p->>'username',''))); e text;
begin
  if me.username is null then return _err('forbidden','Only an administrator can do this.'); end if;
  if p->>'do' = 'add' then
    e := _check_login(u, p->>'password'); if e is not null then return _err('weak', e); end if;
    if p->>'role' not in ('admin','viewer') then return _err('bad_request','Choose a role.'); end if;
    insert into admins values (u, crypt(p->>'password', gen_salt('bf',10)), p->>'role') on conflict do nothing;
    if not found then return _err('exists','That username is already used.'); end if;
  elsif p->>'do' = 'remove' then
    if u = me.username then return _err('self','You cannot remove yourself.'); end if;
    delete from admins where username=u;
  elsif p->>'do' = 'password' then
    e := _check_login(me.username, p->>'password'); if e is not null then return _err('weak', e); end if;
    if not exists (select 1 from admins where username=me.username and pass_hash=crypt(coalesce(p->>'old',''),pass_hash)) then return _err('bad_login','The current password is not right.'); end if;
    update admins set pass_hash=crypt(p->>'password', gen_salt('bf',10)) where username=me.username;
    delete from admin_sessions where username=me.username and token_hash<>_hash(p->>'token');
  end if;
  perform _log('staff_changed', null, format('%s %s by %s', p->>'do', u, me.username));
  return '{"ok":true}';
end $$;

-- ---------- Google Sheets outbox ----------
-- Hands a batch of unsent results to one sender at a time.
create function public.sheet_claim(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare c settings; ids uuid[]; force boolean := false;
begin
  if p ? 'token' then
    if (_admin(p,true)).username is null then return _err('forbidden','Only an administrator can do this.'); end if;
    force := true;
  end if;
  perform exam_finalize_expired();
  select * into c from settings;
  if c.sheet_url is null then return case when force then _err('no_sheet','Connect a Google Sheet first.') else '{"rows":[]}'::jsonb end; end if;
  select array_agg(id) into ids from (select id from attempts where status='submitted' and sheet_status<>'sent'
      and (sheet_claimed_at is null or sheet_claimed_at < clock_timestamp() - case when force then interval '30 seconds' else make_interval(mins => least(60, 1 + sheet_tries*2)) end)
      order by submitted_at limit 15 for update skip locked) x;
  update attempts set sheet_claimed_at=clock_timestamp(), sheet_tries=sheet_tries+1 where id = any(ids);
  return jsonb_build_object('url', c.sheet_url, 'key', c.sheet_key, 'rows', coalesce((select jsonb_agg(jsonb_build_object(
      'attemptId',a.id,'name',s.name,'roll',s.roll,'rollKey',s.roll_key,'class',s.class,'section',s.section,'school',s.school,
      'startedAt',a.started_at,'submittedAt',a.submitted_at,'seconds',round(extract(epoch from a.submitted_at-a.started_at)),
      'totalMarks',a.total_marks,'marks',a.marks,'percentage',a.percentage,
      'examStatus', case a.submit_reason when 'student' then 'Completed' when 'time_up' then 'Auto-submitted (time up)' else 'Submitted by teacher' end,
      'attemptStatus','Locked','receipt',a.receipt,'replacesOld',a.replaces_old))
    from attempts a join students s on s.id=a.student_id where a.id = any(ids)),'[]'));
end $$;

create function public.sheet_done(p jsonb) returns jsonb
language sql security definer set search_path = public, extensions, pg_temp as $$
  with u as (update attempts set sheet_status = case when (p->>'ok')::boolean then 'sent' else 'error' end,
    sheet_error = left(p->>'error',200), sheet_sent_at = case when (p->>'ok')::boolean then clock_timestamp() end
    where id=(p->>'id')::uuid) select '{"ok":true}'::jsonb
$$;

-- ---------- permissions: only the server may call any of this ----------
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p where p.pronamespace='public'::regnamespace
      and (p.proname like 'exam\_%' or p.proname like 'admin\_%' or p.proname like 'sheet\_%' or p.proname like '\_%')
      and p.prokind='f' and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
