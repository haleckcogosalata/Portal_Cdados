-- CDADOS: coleta (robôs Moodle/SIORG) acionada pela web.
-- A web cria linhas em cdados_jobs; o robô local (worker.py) executa e grava o progresso.

alter table public.cdados_jobs
  add column resultado jsonb not null default '{}',
  add column criado_por uuid default auth.uid();

create index cdados_jobs_status_idx on public.cdados_jobs (status, criado_em);

-- Batimento do robô local: a web mostra "robô conectado" quando visto_em é recente.
create table public.cdados_robo_status (
  id text primary key default 'principal',
  visto_em timestamptz not null default now(),
  info jsonb not null default '{}'
);

alter table public.cdados_robo_status enable row level security;
revoke all on public.cdados_robo_status from anon;
create policy cdados_robo_status_admin on public.cdados_robo_status
  for select to authenticated using (public.cdados_is_admin());

-- Nota 0-10 do Moodle (porta de courseScale + moodleNota0a10 de packages/core/src/grade.ts).
-- Recalcula só os cursos informados (ou todos, se nulo). Uso interno do robô (service_role).
create function public.cdados_recalcular_notas_moodle(p_cursos integer[] default null)
returns void
language sql
set search_path = public
as $$
  with base as (
    select n.id_curso, n.email,
      btrim(coalesce(n.nota_raw, '')) as raw,
      case when btrim(coalesce(n.nota_raw, '')) ~ '^-?\d+([.,]\d+)?$'
           then replace(btrim(n.nota_raw), ',', '.')::numeric end as numerica
    from public.cdados_moodle_notas n
    where p_cursos is null or n.id_curso = any (p_cursos)
  ), arr as (
    select id_curso,
           array_agg(numerica order by numerica desc) filter (where numerica is not null) as a,
           coalesce(max(numerica) filter (where numerica <= 10), 0) as max_ate_10
    from base group by id_curso
  ), escala as (
    select id_curso, max_ate_10,
      coalesce(a[1], 0) as m1,
      case when coalesce(cardinality(a), 0) >= 2 then a[2] else coalesce(a[1], 0) end as m2,
      case when coalesce(cardinality(a), 0) >= 3 then a[3]
           when coalesce(cardinality(a), 0) = 2 then a[2] else coalesce(a[1], 0) end as m3,
      case when coalesce(cardinality(a), 0) >= 4 then a[4]
           when coalesce(cardinality(a), 0) = 3 then a[3]
           when coalesce(cardinality(a), 0) = 2 then a[2] else coalesce(a[1], 0) end as m4
    from arr
  ), final as (
    select id_curso,
      case when m1 > 10 and (m2 <= 10 or m3 <= 10 or m4 <= 10) then max_ate_10 else m1 end as escala
    from escala
  ), cursos as (
    update public.cdados_moodle_cursos cu set nota_maxima = f.escala
    from final f where f.id_curso = cu.id_curso
    returning cu.id_curso
  )
  update public.cdados_moodle_notas n set nota_0_10 =
    case when b.raw in ('', '-') then null
         else (case when split_part(b.raw, ' ', 1) ~ '^-?\d+([.,]\d+)?$'
                    then replace(split_part(b.raw, ' ', 1), ',', '.')::numeric else 0 end)
              / case when f.escala > 10 then 10 else 1 end
    end
  from base b join final f on f.id_curso = b.id_curso
  where n.id_curso = b.id_curso and n.email = b.email;
$$;

-- Liga notas/participantes do Moodle sem aluno aos alunos pelo nome (ou apelido).
create function public.cdados_religar_alunos()
returns void
language sql
set search_path = public
as $$
  update public.cdados_moodle_notas n set aluno_id = coalesce(a.id, al.aluno_id)
  from (select n2.id_curso, n2.email, public.cdados_nome_chave(n2.nome_moodle) as k
          from public.cdados_moodle_notas n2 where n2.aluno_id is null) x
  left join public.cdados_alunos a on a.nome_chave = x.k
  left join public.cdados_aluno_alias al on al.alias_chave = x.k
  where n.id_curso = x.id_curso and n.email = x.email and coalesce(a.id, al.aluno_id) is not null;

  update public.cdados_moodle_participantes n set aluno_id = coalesce(a.id, al.aluno_id)
  from (select n2.id_curso, n2.email, public.cdados_nome_chave(n2.nome_moodle) as k
          from public.cdados_moodle_participantes n2 where n2.aluno_id is null) x
  left join public.cdados_alunos a on a.nome_chave = x.k
  left join public.cdados_aluno_alias al on al.alias_chave = x.k
  where n.id_curso = x.id_curso and n.email = x.email and coalesce(a.id, al.aluno_id) is not null;
$$;

revoke all on function public.cdados_recalcular_notas_moodle(integer[]), public.cdados_religar_alunos()
  from public, anon, authenticated;
grant execute on function public.cdados_recalcular_notas_moodle(integer[]), public.cdados_religar_alunos()
  to service_role;

-- Quem precisa ser (re)buscado no acadêmico: alunos do Moodle sem registro no acadêmico, ou cuja
-- extração do Moodle é mais recente que a do acadêmico (mesma regra do antigo comparar_bases.py).
create view public.cdados_v_pendentes_academico
with (security_invoker = true) as
with moodle as (
  select n.aluno_id,
         (array_agg(n.nome_moodle order by n.extraido_em desc))[1] as nome,
         (array_agg(n.email order by n.extraido_em desc))[1] as email,
         max(n.extraido_em) as moodle_em
    from public.cdados_moodle_notas n
   where n.aluno_id is not null
   group by n.aluno_id
), acad as (
  select aluno_id, max(extraido_em) as acad_em
    from public.cdados_academico_notas where aluno_id is not null group by aluno_id
)
select m.aluno_id, m.nome, m.email, m.moodle_em, a.acad_em,
       case when a.acad_em is null then 'sem_registro' else 'desatualizado' end as motivo
  from moodle m left join acad a on a.aluno_id = m.aluno_id
 where a.acad_em is null or m.moodle_em > a.acad_em
union all
-- nomes do Moodle que ainda não foram ligados a nenhum aluno
select null::uuid, n.nome_moodle, min(n.email), max(n.extraido_em), null::timestamptz, 'sem_vinculo'
  from public.cdados_moodle_notas n
 where n.aluno_id is null
 group by n.nome_moodle;

revoke all on public.cdados_v_pendentes_academico from anon;
