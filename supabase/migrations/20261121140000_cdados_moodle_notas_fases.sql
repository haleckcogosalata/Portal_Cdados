-- CDADOS: nota do Moodle "congelada" por fase (avaliação e recuperação regular).
--
-- O Moodle tem uma nota só por curso: durante a disciplina ela é parcial (atividades e trabalhos
-- entregues até ali) e, depois da recuperação regular, já inclui a recuperação. A coleta substitui a
-- nota anterior, então, sem guardar uma cópia, a nota da avaliação se perde quando a recuperação
-- termina. Pelas datas do cronograma (cdados_v_janelas) cada coleta é classificada:
--  * avaliacao:   coletada depois do fim da avaliação (AV) e antes do início da recuperação (REC);
--                 sem REC no cronograma, qualquer coleta depois do fim da avaliação;
--  * recuperacao: coletada depois do fim da recuperação regular (REC).
-- Coletas dentro do período da disciplina ou durante a recuperação não são guardadas (nota parcial).
-- Em cada fase fica a coleta mais recente. Guarda a nota como veio (nota_raw): a nota 0-10 é
-- calculada na view com a escala atual do curso, que pode ser corrigida depois.

create table if not exists public.cdados_moodle_notas_fases (
  id_curso integer not null references public.cdados_moodle_cursos (id_curso) on delete cascade,
  email text not null,
  fase text not null check (fase in ('avaliacao', 'recuperacao')),
  aluno_id uuid references public.cdados_alunos (id) on delete set null,
  nota_raw text,
  extraido_em timestamptz not null,
  primary key (id_curso, email, fase)
);

create index if not exists cdados_moodle_notas_fases_aluno_idx
  on public.cdados_moodle_notas_fases (aluno_id);

alter table public.cdados_moodle_notas_fases enable row level security;
revoke all on public.cdados_moodle_notas_fases from anon;
drop policy if exists cdados_moodle_notas_fases_admin on public.cdados_moodle_notas_fases;
create policy cdados_moodle_notas_fases_admin on public.cdados_moodle_notas_fases
  for all to authenticated using (public.cdados_is_admin()) with check (public.cdados_is_admin());

-- Fase de uma coleta (null = nota parcial, não guardar).
create or replace function public.cdados_fases_da_coleta(
  p_dia date, p_av_fim date, p_rec_inicio date, p_rec_fim date
)
returns text[]
language sql
immutable
set search_path = public
as $$
  select array_remove(array[
    case when p_av_fim is not null and p_dia > p_av_fim
              and (p_rec_inicio is null or p_dia < p_rec_inicio) then 'avaliacao' end,
    case when p_rec_fim is not null and p_dia > p_rec_fim then 'recuperacao' end
  ], null)
$$;

create or replace function public.cdados_congelar_nota_fase()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dia date := (new.extraido_em at time zone 'America/Sao_Paulo')::date;
  v_fase text;
  j record;
begin
  -- O vínculo com o aluno pode ser feito depois da coleta: acompanha nas cópias já guardadas.
  update public.cdados_moodle_notas_fases f
     set aluno_id = new.aluno_id
   where f.id_curso = new.id_curso and f.email = new.email
     and f.aluno_id is distinct from new.aluno_id;

  select jn.av_fim, jn.rec_inicio, jn.rec_fim into j
    from public.cdados_moodle_cursos c
    join public.cdados_v_janelas jn
      on jn.turma_id = c.turma_id and jn.disciplina_codigo = c.disciplina_codigo
   where c.id_curso = new.id_curso and not c.recuperacao;
  if not found then
    return new;
  end if;

  foreach v_fase in array public.cdados_fases_da_coleta(v_dia, j.av_fim, j.rec_inicio, j.rec_fim)
  loop
    insert into public.cdados_moodle_notas_fases
      (id_curso, email, fase, aluno_id, nota_raw, extraido_em)
    values (new.id_curso, new.email, v_fase, new.aluno_id, new.nota_raw, new.extraido_em)
    on conflict (id_curso, email, fase) do update
      set aluno_id = excluded.aluno_id,
          nota_raw = excluded.nota_raw,
          extraido_em = excluded.extraido_em
      where public.cdados_moodle_notas_fases.extraido_em <= excluded.extraido_em;
  end loop;
  return new;
end;
$$;

revoke all on function public.cdados_congelar_nota_fase() from public, anon, authenticated;

drop trigger if exists cdados_moodle_notas_fases_trg on public.cdados_moodle_notas;
create trigger cdados_moodle_notas_fases_trg
  after insert or update of nota_raw, aluno_id, extraido_em on public.cdados_moodle_notas
  for each row execute function public.cdados_congelar_nota_fase();

-- Aproveita as notas que já estão no banco (coleta atual de cada curso).
insert into public.cdados_moodle_notas_fases (id_curso, email, fase, aluno_id, nota_raw, extraido_em)
select n.id_curso, n.email, f.fase, n.aluno_id, n.nota_raw, n.extraido_em
  from public.cdados_moodle_notas n
  join public.cdados_moodle_cursos c on c.id_curso = n.id_curso and not c.recuperacao
  join public.cdados_v_janelas jn
    on jn.turma_id = c.turma_id and jn.disciplina_codigo = c.disciplina_codigo
  cross join lateral unnest(public.cdados_fases_da_coleta(
    (n.extraido_em at time zone 'America/Sao_Paulo')::date, jn.av_fim, jn.rec_inicio, jn.rec_fim
  )) as f(fase)
on conflict (id_curso, email, fase) do nothing;

-- Nota 0-10 de cada fase, com a escala atual do curso (mesma conta de cdados_recalcular_notas_moodle).
create or replace view public.cdados_v_moodle_notas_fases
with (security_invoker = true) as
select
  f.id_curso,
  f.email,
  f.fase,
  f.aluno_id,
  c.turma_id,
  c.disciplina_codigo,
  f.nota_raw,
  case when v.v is null then null
       else round(v.v / coalesce(c.escala_manual, c.nota_maxima, 10) * 10, 2) end as nota_0_10,
  f.extraido_em
from public.cdados_moodle_notas_fases f
join public.cdados_moodle_cursos c on c.id_curso = f.id_curso
cross join lateral (
  select case when split_part(btrim(coalesce(f.nota_raw, '')), ' ', 1) ~ '^-?\d+([.,]\d+)?$'
              then replace(split_part(btrim(f.nota_raw), ' ', 1), ',', '.')::numeric end as v
) v;

revoke all on public.cdados_v_moodle_notas_fases from anon;

notify pgrst, 'reload schema';
