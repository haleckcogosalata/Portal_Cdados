-- CDADOS: docentes/tutores por disciplina e cronograma editável por turma (planilha DADOS.xlsx).
--
-- O cronograma é uma grade semanal: colunas = semanas (sábado a sexta) a partir de
-- cdados_turmas.cronograma_inicio; linhas = cdados_cronograma_linhas; cada célula preenchida é
-- uma linha de cdados_cronograma_eventos (data_inicio/data_fim = a semana da coluna).
-- Turmas que começaram juntas (7 e 8) compartilham o cronograma: cronograma_de aponta para a
-- turma "dona" e cdados_salvar_cronograma grava a mesma grade em todas as turmas do grupo, de modo
-- que as views que já leem cdados_cronograma_eventos por turma continuam funcionando.

-- ---------------------------------------------------------------------------
-- Colunas novas
-- ---------------------------------------------------------------------------

alter table public.cdados_turmas
  add column if not exists cronograma_inicio date,
  add column if not exists cronograma_semanas integer,
  add column if not exists cronograma_de text references public.cdados_turmas (id) on update cascade;

alter table public.cdados_turmas
  drop constraint if exists cdados_turmas_cronograma_de_check,
  add constraint cdados_turmas_cronograma_de_check check (cronograma_de is null or cronograma_de <> id),
  drop constraint if exists cdados_turmas_cronograma_semanas_check,
  add constraint cdados_turmas_cronograma_semanas_check
    check (cronograma_semanas is null or cronograma_semanas between 1 and 260);

alter table public.cdados_docentes
  add column if not exists ativo boolean not null default true;

alter table public.cdados_ofertas
  add column if not exists nome_moodle text,       -- "Arquitetura de Dados (2026_1_turma_7)"
  add column if not exists nome_abreviado text;    -- "CDADOS_ARQDADOS_2026_1_turma_7"

-- Curso da recuperação FINAL (um por disciplina, com alunos de todas as turmas).
alter table public.cdados_disciplinas
  add column if not exists rec_final_url text;

-- ---------------------------------------------------------------------------
-- Linhas da grade (disciplinas e eventos sem disciplina, como "Aula inaugural")
-- ---------------------------------------------------------------------------

create table if not exists public.cdados_cronograma_linhas (
  turma_id text not null references public.cdados_turmas (id) on update cascade on delete cascade,
  posicao integer not null,
  disciplina_codigo text references public.cdados_disciplinas (codigo) on update cascade,
  titulo text not null,  -- rótulo exibido (para disciplina, o nome como está no cronograma)
  primary key (turma_id, posicao),
  unique (turma_id, disciplina_codigo)
);

alter table public.cdados_cronograma_linhas enable row level security;
revoke all on public.cdados_cronograma_linhas from anon;
drop policy if exists cdados_cronograma_linhas_admin on public.cdados_cronograma_linhas;
create policy cdados_cronograma_linhas_admin on public.cdados_cronograma_linhas
  for all to authenticated using (public.cdados_is_admin()) with check (public.cdados_is_admin());

-- ---------------------------------------------------------------------------
-- Lista de eventos (antiga aba Lista_Eventos_DB), calculada do cronograma
-- ---------------------------------------------------------------------------

create or replace view public.cdados_v_lista_eventos
with (security_invoker = true) as
select
  e.turma_id as origem,
  e.disciplina_codigo,
  coalesce(d.nome, e.titulo) as disciplina,
  e.tipo as dado,
  e.data_inicio,
  e.data_fim,
  coalesce(
    e.observacao,
    case when row_number() over (
      partition by e.turma_id, coalesce(e.disciplina_codigo, e.titulo)
      order by e.data_inicio, e.tipo
    ) = 1 then 'Início da disciplina' end
  ) as observacoes
from public.cdados_cronograma_eventos e
left join public.cdados_disciplinas d on d.codigo = e.disciplina_codigo
where e.tipo not in ('FE', 'RC');

revoke all on public.cdados_v_lista_eventos from anon;

-- ---------------------------------------------------------------------------
-- Gravação do cronograma (grade inteira de uma vez, em todas as turmas do grupo)
-- ---------------------------------------------------------------------------
-- p_linhas: [{"disciplina_codigo": "ARQC2" | null, "titulo": "Arquitetura de Dados",
--             "celulas": [{"semana": 0, "tipo": "AS"}, ...]}, ...]  (semana 0 = cronograma_inicio)

create or replace function public.cdados_salvar_cronograma(
  p_turma text,
  p_inicio date,
  p_semanas integer,
  p_linhas jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dona text;
  v_turmas text[];
begin
  if not public.cdados_is_admin() then
    raise exception 'Acesso negado';
  end if;
  if p_inicio is null or p_semanas is null or p_semanas < 1 or p_semanas > 260 then
    raise exception 'Informe a data de início e o número de semanas (1 a 260)';
  end if;

  select coalesce(cronograma_de, id) into v_dona from public.cdados_turmas where id = p_turma;
  if v_dona is null then
    raise exception 'Turma % não encontrada', p_turma;
  end if;
  select array_agg(id) into v_turmas
    from public.cdados_turmas where id = v_dona or cronograma_de = v_dona;

  update public.cdados_turmas
     set cronograma_inicio = p_inicio, cronograma_semanas = p_semanas
   where id = any (v_turmas);

  delete from public.cdados_cronograma_eventos where turma_id = any (v_turmas);
  delete from public.cdados_cronograma_linhas where turma_id = any (v_turmas);

  insert into public.cdados_cronograma_linhas (turma_id, posicao, disciplina_codigo, titulo)
  select t, l.ord::int, nullif(l.v ->> 'disciplina_codigo', ''), btrim(l.v ->> 'titulo')
    from unnest(v_turmas) t,
         jsonb_array_elements(p_linhas) with ordinality as l(v, ord);

  -- toda disciplina da grade passa a ter oferta na turma (link e equipe ficam na tela de docentes)
  insert into public.cdados_ofertas (turma_id, disciplina_codigo)
  select t, l.v ->> 'disciplina_codigo'
    from unnest(v_turmas) t, jsonb_array_elements(p_linhas) l(v)
   where nullif(l.v ->> 'disciplina_codigo', '') is not null
  on conflict do nothing;

  insert into public.cdados_cronograma_eventos (turma_id, disciplina_codigo, titulo, tipo, data_inicio, data_fim)
  select t,
         nullif(l.v ->> 'disciplina_codigo', ''),
         case when nullif(l.v ->> 'disciplina_codigo', '') is null then btrim(l.v ->> 'titulo') end,
         upper(c.v ->> 'tipo'),
         p_inicio + 7 * (c.v ->> 'semana')::int,
         p_inicio + 7 * (c.v ->> 'semana')::int + 6
    from unnest(v_turmas) t,
         jsonb_array_elements(p_linhas) l(v),
         jsonb_array_elements(coalesce(l.v -> 'celulas', '[]'::jsonb)) c(v)
   where (c.v ->> 'semana')::int between 0 and p_semanas - 1;
end;
$$;

-- ---------------------------------------------------------------------------
-- Gravação de uma oferta (links e equipe de docentes/tutores)
-- ---------------------------------------------------------------------------

create or replace function public.cdados_salvar_oferta(
  p_turma text,
  p_disciplina text,
  p_nome_moodle text,
  p_nome_abreviado text,
  p_moodle_url text,
  p_grupo_whatsapp text,
  p_docentes uuid[],
  p_tutores uuid[]
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text := nullif(btrim(coalesce(p_moodle_url, '')), '');
begin
  if not public.cdados_is_admin() then
    raise exception 'Acesso negado';
  end if;

  insert into public.cdados_ofertas
    (turma_id, disciplina_codigo, nome_moodle, nome_abreviado, moodle_url, moodle_id_curso, grupo_whatsapp)
  values (
    p_turma, p_disciplina,
    nullif(btrim(coalesce(p_nome_moodle, '')), ''),
    nullif(btrim(coalesce(p_nome_abreviado, '')), ''),
    v_url,
    (substring(v_url from 'course/view\.php\?id=(\d+)'))::int,
    nullif(btrim(coalesce(p_grupo_whatsapp, '')), '')
  )
  on conflict (turma_id, disciplina_codigo) do update
    set nome_moodle = excluded.nome_moodle,
        nome_abreviado = excluded.nome_abreviado,
        moodle_url = excluded.moodle_url,
        moodle_id_curso = excluded.moodle_id_curso,
        grupo_whatsapp = excluded.grupo_whatsapp;

  delete from public.cdados_oferta_docentes
   where turma_id = p_turma and disciplina_codigo = p_disciplina;

  insert into public.cdados_oferta_docentes (turma_id, disciplina_codigo, docente_id, ordem)
  select p_turma, p_disciplina, x.id, x.ord::int
    from unnest(coalesce(p_docentes, '{}')) with ordinality as x(id, ord)
  union all
  select p_turma, p_disciplina, x.id, x.ord::int
    from unnest(coalesce(p_tutores, '{}')) with ordinality as x(id, ord)
  on conflict do nothing;
end;
$$;

revoke all on function
  public.cdados_salvar_cronograma(text, date, integer, jsonb),
  public.cdados_salvar_oferta(text, text, text, text, text, text, uuid[], uuid[])
  from public, anon;
grant execute on function
  public.cdados_salvar_cronograma(text, date, integer, jsonb),
  public.cdados_salvar_oferta(text, text, text, text, text, text, uuid[], uuid[])
  to authenticated, service_role;

notify pgrst, 'reload schema';
