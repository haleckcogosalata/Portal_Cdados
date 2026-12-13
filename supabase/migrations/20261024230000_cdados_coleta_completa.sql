-- CDADOS: recursos da central de execução antiga (main_gui.py) na versão web.
--  * status 'aguardando' (pergunta "retomar de onde parou?") e tipo 'sheets' (envio ao Google Sheets);
--  * níveis de log 'ok' e 'falha' e o contexto por aluno (filtros do log);
--  * ajuste de nomes Moodle -> SIORG (vincular/remover apelido) e listas de apoio.

-- Amplia as listas permitidas (só estas três constraints; nomes conferidos no catálogo).
alter table public.cdados_jobs drop constraint cdados_jobs_tipo_check;
alter table public.cdados_jobs drop constraint cdados_jobs_status_check;
alter table public.cdados_job_logs drop constraint cdados_job_logs_nivel_check;

alter table public.cdados_jobs
  add constraint cdados_jobs_tipo_check
    check (tipo in ('moodle', 'academico', 'pipeline', 'sheets')),
  add constraint cdados_jobs_status_check
    check (status in ('pendente', 'aguardando', 'executando', 'concluido', 'erro', 'cancelado'));

alter table public.cdados_job_logs
  add constraint cdados_job_logs_nivel_check
    check (nivel in ('info', 'ok', 'aviso', 'falha', 'erro')),
  add column contexto text;

create index cdados_job_logs_contexto_idx on public.cdados_job_logs (job_id, contexto);

-- Nomes do Moodle (para autocompletar e conferir digitação) e os que ainda não têm aluno.
create view public.cdados_v_nomes_moodle
with (security_invoker = true) as
select nome_moodle as nome, bool_or(aluno_id is not null) as vinculado, count(*)::int as registros
from (
  select nome_moodle, aluno_id from public.cdados_moodle_notas
  union all
  select nome_moodle, aluno_id from public.cdados_moodle_participantes
) x
group by nome_moodle;

create view public.cdados_v_nomes_sem_vinculo
with (security_invoker = true) as
select nome_moodle as nome, count(*)::int as registros, count(distinct id_curso)::int as cursos,
       min(email) as email, max(extraido_em) as visto_em
from (
  select nome_moodle, id_curso, email, extraido_em from public.cdados_moodle_notas where aluno_id is null
  union all
  select nome_moodle, id_curso, email, extraido_em from public.cdados_moodle_participantes
   where aluno_id is null and papel ilike 'estud%'
) x
group by nome_moodle;

-- Vincula um nome do Moodle a um aluno (cria o aluno se o nome do SIORG ainda não existir) e
-- religa as notas/participantes já coletados com esse nome. Só administradores.
create function public.cdados_vincular_nome(p_alias text, p_nome text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_chave text := public.cdados_nome_chave(p_nome);
  v_alias text := public.cdados_nome_chave(p_alias);
  v_aluno uuid;
begin
  if not public.cdados_is_admin() then
    raise exception 'Acesso negado';
  end if;
  if btrim(coalesce(p_alias, '')) = '' or btrim(coalesce(p_nome, '')) = '' then
    raise exception 'Preencha o nome no Moodle e o nome no SIORG';
  end if;
  if v_alias = v_chave then
    raise exception 'Os dois nomes são iguais (sem acento e caixa): não precisa de apelido';
  end if;

  select id into v_aluno from public.cdados_alunos where nome_chave = v_chave;
  if v_aluno is null then
    insert into public.cdados_alunos (nome, nome_chave)
    values (btrim(regexp_replace(p_nome, '\s+', ' ', 'g')), v_chave)
    returning id into v_aluno;
  end if;

  insert into public.cdados_aluno_alias (alias_chave, alias, aluno_id)
  values (v_alias, btrim(p_alias), v_aluno)
  on conflict (alias_chave) do update set alias = excluded.alias, aluno_id = excluded.aluno_id;

  update public.cdados_moodle_notas set aluno_id = v_aluno
   where public.cdados_nome_chave(nome_moodle) = v_alias;
  update public.cdados_moodle_participantes set aluno_id = v_aluno
   where public.cdados_nome_chave(nome_moodle) = v_alias;
  return v_aluno;
end;
$$;

-- Remove o apelido e desfaz o vínculo que ele criava nas coletas (o nome volta a ficar sem aluno).
create function public.cdados_remover_apelido(p_alias_chave text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_aluno uuid;
begin
  if not public.cdados_is_admin() then
    raise exception 'Acesso negado';
  end if;
  select aluno_id into v_aluno from public.cdados_aluno_alias where alias_chave = p_alias_chave;
  if v_aluno is null then
    return;
  end if;
  delete from public.cdados_aluno_alias where alias_chave = p_alias_chave;
  -- só desliga quando o nome do Moodle não é o próprio nome do aluno
  update public.cdados_moodle_notas set aluno_id = null
   where aluno_id = v_aluno and public.cdados_nome_chave(nome_moodle) = p_alias_chave
     and not exists (select 1 from public.cdados_alunos a where a.id = v_aluno and a.nome_chave = p_alias_chave);
  update public.cdados_moodle_participantes set aluno_id = null
   where aluno_id = v_aluno and public.cdados_nome_chave(nome_moodle) = p_alias_chave
     and not exists (select 1 from public.cdados_alunos a where a.id = v_aluno and a.nome_chave = p_alias_chave);
end;
$$;

revoke all on function public.cdados_vincular_nome(text, text), public.cdados_remover_apelido(text)
  from public, anon;
grant execute on function public.cdados_vincular_nome(text, text), public.cdados_remover_apelido(text)
  to authenticated, service_role;
revoke all on public.cdados_v_nomes_moodle, public.cdados_v_nomes_sem_vinculo from anon;
