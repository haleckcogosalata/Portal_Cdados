-- CDADOS: tratamento dos dados coletados (o que a planilha Notas_DB fazia, revisto).
--  1. Escala das notas do Moodle detectada por curso (0-10, 0-20, 0-60, 0-100, 0-300...), resistente a
--     notas fora da curva, com correção manual por curso (escala_manual). Nota final com 2 casas.
--  2. Cursos que não são disciplina (Coordenação, Tutoria...): lista de ignorados e classificação pela web.
--  3. Vínculo pelo e-mail quando o nome do Moodle não casa; e-mail do aluno preenchido pelo Moodle.
--  4. "(Desistente)" no nome ou "desistente_" no e-mail do Moodle marca a inscrição como Desistente.
--  5. Equivalências do antigo Mapa_disciplinas e variações de nome dos cursos.

-- ---------------------------------------------------------------------------
-- Funções de apoio
-- ---------------------------------------------------------------------------

-- E-mail para comparação: minúsculo e sem o prefixo que o Moodle põe em quem saiu ("desistente_x@...").
create function public.cdados_email_chave(p_email text)
returns text
language sql
immutable
set search_path = public
as $$
  select nullif(regexp_replace(lower(btrim(coalesce(p_email, ''))),
                               '^(desistente|trancado|cancelado)[_.-]+', ''), '')
$$;

-- Mesma regra de cdados_comum.texto_normalizado: sem acento, sem ponto, minúsculo, espaços colapsados.
create function public.cdados_texto_normalizado(p_texto text)
returns text
language sql
immutable
set search_path = public
as $$
  select lower(btrim(regexp_replace(replace(
    translate(coalesce(p_texto, ''),
      'áàâãäÁÀÂÃÄéèêëÉÈÊËíìîïÍÌÎÏóòôõöÓÒÔÕÖúùûüÚÙÛÜçÇñÑ',
      'aaaaaAAAAAeeeeEEEEiiiiIIIIoooooOOOOOuuuuUUUUcCnN'),
    '.', ''), '\s+', ' ', 'g')))
$$;

-- Mesma regra de cdados_comum.base_do_curso: nome sem "(turma)" e sem "- Recuperação".
create function public.cdados_base_do_curso(p_nome text)
returns text
language sql
immutable
set search_path = public
as $$
  select btrim(regexp_replace(
    regexp_replace(
      regexp_replace(coalesce(p_nome, ''), '\s*-\s*recupera[cç][aã]o\s*$', '', 'i'),
      '\s*\([^()]*\)\)?\s*$', ''),
    '\s*-\s*recupera[cç][aã]o\s*$', '', 'i'))
$$;

-- ---------------------------------------------------------------------------
-- 1. Escala das notas do Moodle
-- ---------------------------------------------------------------------------
-- nota_maxima passa a ser a escala detectada automaticamente; escala_manual (quando preenchida) vence.
alter table public.cdados_moodle_cursos
  add column escala_manual numeric check (escala_manual is null or escala_manual > 0),
  add column escala_obs text;

-- Escala a partir da maior nota "confiável" do curso:
--  * até 10 -> 0-10;
--  * múltiplo exato de 10 (alguém tirou a nota máxima: 20, 60, 70, 100, 120, 300...) -> ela mesma;
--  * senão, a menor escala usual acima dela (sem 90: entre 80 e 100 a escala quase sempre é 100).
create function public.cdados_escala_padrao(p_ref numeric)
returns numeric
language sql
immutable
set search_path = public
as $$
  select case
    when p_ref is null or p_ref <= 10 then 10
    when p_ref = round(p_ref) and mod(p_ref, 10) = 0 then p_ref
    else coalesce(
      (select min(s) from unnest(array[20, 30, 40, 50, 60, 70, 80, 100, 120, 150, 200, 250, 300,
                                       400, 500, 1000]::numeric[]) s where s >= p_ref),
      ceil(p_ref))
  end
$$;

-- Recalcula escala e nota 0-10 dos cursos informados (ou de todos). Notas fora da curva (acima de
-- 1,5x o percentil 90, quando são no máximo 15% da turma) não definem a escala: num curso 0-10 em
-- que alguns ganharam 20 por erro/bônus, a escala continua 10 e esses ficam acima de 10 (destacados).
create or replace function public.cdados_recalcular_notas_moodle(p_cursos integer[] default null)
returns void
language sql
set search_path = public
as $$
  with base as (
    select n.id_curso, n.email,
      case when split_part(btrim(coalesce(n.nota_raw, '')), ' ', 1) ~ '^-?\d+([.,]\d+)?$'
           then replace(split_part(btrim(n.nota_raw), ' ', 1), ',', '.')::numeric end as v
    from public.cdados_moodle_notas n
    where p_cursos is null or n.id_curso = any (p_cursos)
  ), est as (
    select id_curso,
           count(*) filter (where v > 0) as n,
           percentile_cont(0.9) within group (order by v) filter (where v > 0) as p90
    from base group by id_curso
  ), fora as (
    select e.id_curso, e.n, e.p90,
           count(*) filter (where b.v > 1.5 * e.p90) as n_fora
    from est e join base b on b.id_curso = e.id_curso
    group by e.id_curso, e.n, e.p90
  ), ref as (
    select f.id_curso, f.n_fora,
           (f.n >= 5 and f.n_fora > 0 and f.n_fora <= 0.15 * f.n) as excluiu,
           (select max(b.v) from base b
             where b.id_curso = f.id_curso and b.v > 0
               and (not (f.n >= 5 and f.n_fora > 0 and f.n_fora <= 0.15 * f.n) or b.v <= 1.5 * f.p90)
           ) as r
    from fora f
  ), esc as (
    select r.*, public.cdados_escala_padrao(r.r) as s from ref r
  ), cur as (
    update public.cdados_moodle_cursos c
       set nota_maxima = e.s,
           escala_obs = nullif(concat_ws('; ',
             case when e.excluiu then e.n_fora || ' nota(s) muito acima das demais não definiram a escala' end,
             case when e.r > 10 and e.r <> e.s then 'ninguém atingiu ' || e.s || ' (maior nota ' || e.r || ')' end,
             case when e.s not in (10, 100) then 'escala incomum' end), '')
      from esc e
     where c.id_curso = e.id_curso
    returning c.id_curso, coalesce(c.escala_manual, e.s) as escala
  )
  update public.cdados_moodle_notas n
     set nota_0_10 = case when b.v is null then null else round(b.v / cur.escala * 10, 2) end
    from base b
    join cur on cur.id_curso = b.id_curso
   where n.id_curso = b.id_curso and n.email = b.email;
$$;

-- Correção manual da escala de um curso (null volta para a automática). Só administradores.
create function public.cdados_definir_escala(p_curso integer, p_escala numeric)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.cdados_is_admin() then
    raise exception 'Acesso negado';
  end if;
  if p_escala is not null and p_escala <= 0 then
    raise exception 'A escala deve ser maior que zero';
  end if;
  update public.cdados_moodle_cursos set escala_manual = p_escala where id_curso = p_curso;
  perform public.cdados_recalcular_notas_moodle(array[p_curso]);
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Cursos do Moodle que não são disciplina
-- ---------------------------------------------------------------------------
create table public.cdados_cursos_ignorados (
  nome text primary key,            -- nome do curso sem a turma, como em cdados_disciplina_nomes
  criado_em timestamptz not null default now()
);

alter table public.cdados_cursos_ignorados enable row level security;
revoke all on public.cdados_cursos_ignorados from anon;
create policy cdados_cursos_ignorados_admin on public.cdados_cursos_ignorados
  for all to authenticated using (public.cdados_is_admin()) with check (public.cdados_is_admin());

insert into public.cdados_cursos_ignorados (nome) values
  ('Coordenação do Curso de Especialização em Ciência de Dados'),
  ('Tutoria'),
  ('Aula inaugural'),
  ('Fala com a Coordenação'),
  ('Treinamento em Inteligência Artificial e Visão Computacional'),
  ('Treinamento para Pesquisa em Inteligência Artificial');

-- Cursos coletados com a disciplina, a situação (ignorado) e a escala das notas.
create view public.cdados_v_cursos_moodle
with (security_invoker = true) as
select
  c.id_curso,
  c.nome,
  public.cdados_base_do_curso(c.nome) as base,
  c.turma_id,
  c.recuperacao,
  c.disciplina_codigo,
  exists (select 1 from public.cdados_cursos_ignorados g
           where public.cdados_texto_normalizado(g.nome)
               = public.cdados_texto_normalizado(public.cdados_base_do_curso(c.nome))) as ignorado,
  c.nota_maxima as escala_auto,
  c.escala_manual,
  coalesce(c.escala_manual, c.nota_maxima) as escala,
  c.escala_obs,
  coalesce(s.notas, 0) as notas,
  coalesce(s.numericas, 0) as numericas,
  s.maior,
  coalesce(s.acima_escala, 0) as acima_escala,
  c.extraido_em
from public.cdados_moodle_cursos c
left join (
  select id_curso,
         count(*)::int as notas,
         (count(*) filter (where split_part(btrim(coalesce(nota_raw, '')), ' ', 1) ~ '^-?\d+([.,]\d+)?$'))::int as numericas,
         max(case when split_part(btrim(coalesce(nota_raw, '')), ' ', 1) ~ '^-?\d+([.,]\d+)?$'
                  then replace(split_part(btrim(nota_raw), ' ', 1), ',', '.')::numeric end) as maior,
         (count(*) filter (where nota_0_10 > 10))::int as acima_escala
    from public.cdados_moodle_notas group by id_curso
) s on s.id_curso = c.id_curso;

revoke all on public.cdados_v_cursos_moodle from anon;

-- Liga um nome de curso (sem a turma) a uma disciplina, ou o marca como ignorado (p_codigo nulo).
-- Vale para os cursos já coletados e para as próximas coletas. Devolve quantos cursos mudaram.
create function public.cdados_classificar_curso(p_base text, p_codigo text default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base text := btrim(regexp_replace(coalesce(p_base, ''), '\s+', ' ', 'g'));
  v_chave text := public.cdados_texto_normalizado(p_base);
  v_codigo text := nullif(upper(btrim(coalesce(p_codigo, ''))), '');
  v_n integer;
begin
  if not public.cdados_is_admin() then
    raise exception 'Acesso negado';
  end if;
  if v_base = '' then
    raise exception 'Informe o nome do curso';
  end if;
  if v_codigo is not null and not exists (select 1 from public.cdados_disciplinas where codigo = v_codigo) then
    raise exception 'A disciplina % não está cadastrada', v_codigo;
  end if;

  delete from public.cdados_cursos_ignorados where public.cdados_texto_normalizado(nome) = v_chave;
  delete from public.cdados_disciplina_nomes where public.cdados_texto_normalizado(nome) = v_chave;
  if v_codigo is null then
    insert into public.cdados_cursos_ignorados (nome) values (v_base);
  else
    insert into public.cdados_disciplina_nomes (nome, codigo) values (v_base, v_codigo);
  end if;

  update public.cdados_moodle_cursos set disciplina_codigo = v_codigo
   where public.cdados_texto_normalizado(public.cdados_base_do_curso(nome)) = v_chave;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3 e 4. Vínculo de alunos (nome, apelido, e-mail), e-mail do aluno e desistentes
-- ---------------------------------------------------------------------------
create or replace function public.cdados_religar_alunos()
returns void
language sql
set search_path = public
as $$
  -- a) pelo nome ou por um apelido cadastrado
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

  -- b) pelo e-mail, quando ele pertence a um único aluno (nome abreviado, sem sobrenome...)
  with conhecidos as (
    select public.cdados_email_chave(email) as e, aluno_id from public.cdados_moodle_notas where aluno_id is not null
    union
    select public.cdados_email_chave(email), aluno_id from public.cdados_moodle_participantes where aluno_id is not null
    union
    select public.cdados_email_chave(email), id from public.cdados_alunos where coalesce(btrim(email), '') <> ''
  ), unico as (
    select e, (array_agg(aluno_id))[1] as aluno_id
      from conhecidos where e is not null group by e having count(distinct aluno_id) = 1
  )
  update public.cdados_moodle_notas n set aluno_id = u.aluno_id
  from unico u
  where n.aluno_id is null and public.cdados_email_chave(n.email) = u.e;

  with conhecidos as (
    select public.cdados_email_chave(email) as e, aluno_id from public.cdados_moodle_notas where aluno_id is not null
    union
    select public.cdados_email_chave(email), aluno_id from public.cdados_moodle_participantes where aluno_id is not null
    union
    select public.cdados_email_chave(email), id from public.cdados_alunos where coalesce(btrim(email), '') <> ''
  ), unico as (
    select e, (array_agg(aluno_id))[1] as aluno_id
      from conhecidos where e is not null group by e having count(distinct aluno_id) = 1
  )
  update public.cdados_moodle_participantes n set aluno_id = u.aluno_id
  from unico u
  where n.aluno_id is null and public.cdados_email_chave(n.email) = u.e;

  -- c) inscrição na turma de quem acabou de ser ligado (a ingestão só inscreve quem já tinha vínculo)
  insert into public.cdados_inscricoes (aluno_id, turma_id)
  select distinct x.aluno_id, c.turma_id
    from (select aluno_id, id_curso from public.cdados_moodle_notas where aluno_id is not null
          union
          select aluno_id, id_curso from public.cdados_moodle_participantes
           where aluno_id is not null and papel ilike 'estud%') x
    join public.cdados_moodle_cursos c on c.id_curso = x.id_curso
    join public.cdados_turmas t on t.id = c.turma_id
   where not c.recuperacao
  on conflict (aluno_id, turma_id) do nothing;

  -- d) e-mail do aluno, quando vazio: o mais usado no Moodle (empate: o mais recente)
  with usados as (
    select aluno_id, public.cdados_email_chave(email) as e, count(*) as n, max(extraido_em) as ult
      from (select aluno_id, email, extraido_em from public.cdados_moodle_notas where aluno_id is not null
            union all
            select aluno_id, email, extraido_em from public.cdados_moodle_participantes where aluno_id is not null) x
     group by aluno_id, public.cdados_email_chave(email)
  ), melhor as (
    select distinct on (aluno_id) aluno_id, e from usados where e is not null
     order by aluno_id, n desc, ult desc
  )
  update public.cdados_alunos a set email = m.e
  from melhor m
  where a.id = m.aluno_id and coalesce(btrim(a.email), '') = '';

  -- e) desistentes: o Moodle renomeia a conta inteira, então só a turma mais recente do aluno entre
  --    as marcadas recebe a situação (as turmas anteriores ele pode ter concluído)
  with marcados as (
    select distinct on (x.aluno_id) x.aluno_id, c.turma_id
      from (select aluno_id, id_curso, nome_moodle, email from public.cdados_moodle_notas
            union all
            select aluno_id, id_curso, nome_moodle, email from public.cdados_moodle_participantes) x
      join public.cdados_moodle_cursos c on c.id_curso = x.id_curso
      join public.cdados_turmas t on t.id = c.turma_id
     where x.aluno_id is not null and not c.recuperacao
       and (x.nome_moodle ~* '^\s*\(desistente\)' or x.email ~* '^desistente[_.-]')
     order by x.aluno_id, t.periodo desc, t.numero desc nulls last
  )
  update public.cdados_inscricoes i
     set situacao = case when coalesce(btrim(i.situacao), '') = '' then 'Desistente'
                         else i.situacao || ' (Desistente)' end
    from marcados m
   where i.aluno_id = m.aluno_id and i.turma_id = m.turma_id
     and coalesce(i.situacao, '') !~* 'desistente';
$$;

-- Quem buscar no acadêmico: agora pelo nome do aluno já ligado (o do SIORG) e, para quem ainda não
-- tem vínculo, pelo nome do Moodle sem o prefixo "(Desistente)" e com o e-mail sem "desistente_".
create or replace view public.cdados_v_pendentes_academico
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
select m.aluno_id, coalesce(al.nome, m.nome) as nome,
       coalesce(nullif(btrim(al.email), ''), public.cdados_email_chave(m.email)) as email,
       m.moodle_em, a.acad_em,
       case when a.acad_em is null then 'sem_registro' else 'desatualizado' end as motivo
  from moodle m
  join public.cdados_alunos al on al.id = m.aluno_id
  left join acad a on a.aluno_id = m.aluno_id
 where a.acad_em is null or m.moodle_em > a.acad_em
union all
select null::uuid,
       btrim(regexp_replace(n.nome_moodle, '^\s*\((desistente|trancado|cancelado)\)\s*', '', 'i')),
       public.cdados_email_chave(min(n.email)), max(n.extraido_em), null::timestamptz, 'sem_vinculo'
  from public.cdados_moodle_notas n
 where n.aluno_id is null
 group by btrim(regexp_replace(n.nome_moodle, '^\s*\((desistente|trancado|cancelado)\)\s*', '', 'i'));

-- ---------------------------------------------------------------------------
-- 5. Equivalências (antigo Mapa_disciplinas) e variações de nome dos cursos do Moodle
-- ---------------------------------------------------------------------------
update public.cdados_disciplinas d set equivalente_a = v.principal
from (values ('LPBC1', 'LPRC2'), ('AMBC1', 'BDRC2'), ('AGBC1', 'BDRC2'), ('IGBC1', 'BDRC2'),
             ('IABC1', 'ICDC2'), ('IRBC1', 'ARQC2'), ('RPBC1', 'PIAC2')) v(codigo, principal)
where d.codigo = v.codigo and d.equivalente_a is null
  and exists (select 1 from public.cdados_disciplinas p where p.codigo = v.principal);

insert into public.cdados_disciplina_nomes (nome, codigo)
select v.nome, v.codigo
from (values
  ('Gestão da Inovação com Ciência de Dados', 'GICC2'),
  ('Plan. e Implementação de Algoritmos para Ciência de Dados', 'PIAC2'),
  ('Proc. de Linguagem Natural e Análise de Séries Temporais', 'PLNC2'),
  ('Resolução de Problemas em Ciência de Dados', 'RPBC1')) v(nome, codigo)
where exists (select 1 from public.cdados_disciplinas d where d.codigo = v.codigo)
on conflict (nome) do nothing;

-- ---------------------------------------------------------------------------
-- Permissões e aplicação imediata sobre os dados atuais
-- ---------------------------------------------------------------------------
revoke all on function
  public.cdados_definir_escala(integer, numeric),
  public.cdados_classificar_curso(text, text)
  from public, anon;
grant execute on function
  public.cdados_definir_escala(integer, numeric),
  public.cdados_classificar_curso(text, text)
  to authenticated, service_role;

revoke all on function public.cdados_recalcular_notas_moodle(integer[]), public.cdados_religar_alunos()
  from public, anon, authenticated;
grant execute on function public.cdados_recalcular_notas_moodle(integer[]), public.cdados_religar_alunos()
  to service_role;

select public.cdados_recalcular_notas_moodle(null);
select public.cdados_religar_alunos();

notify pgrst, 'reload schema';
