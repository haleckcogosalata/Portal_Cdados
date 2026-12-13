-- CDADOS: cadastro de alunos (um a um e em lote) e de disciplinas, com equivalência entre disciplinas.
--
-- Equivalência: `cdados_disciplinas.equivalente_a` guarda o código da disciplina PRINCIPAL; o código
-- principal é a chave que agrupa as equivalentes (ex.: LPBC1.equivalente_a = 'LPRC2').
-- A equivalência funciona como CRÉDITO: cada turma continua mostrando as disciplinas que de fato
-- teve (as turmas antigas mantêm AMBC1, AGBC1 e IGBC1 separadas), e quando falta a nota do aluno no
-- código exato, vale a melhor nota do grupo equivalente (aluno antigo que já cursou a disciplina).
-- A principal não pode ser equivalente a outra (sem cadeias). Os dados das coletas não são alterados.

-- ---------------------------------------------------------------------------
-- Chave de nome (a mesma regra de packages/core normalizeName), criada só se ainda não existir
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.cdados_nome_chave(text)') is null then
    execute $f$
      create function public.cdados_nome_chave(p_nome text)
      returns text
      language sql
      immutable
      as $body$
        select upper(btrim(regexp_replace(
          regexp_replace(
            translate(coalesce(p_nome, ''),
              'áàâãäÁÀÂÃÄéèêëÉÈÊËíìîïÍÌÎÏóòôõöÓÒÔÕÖúùûüÚÙÛÜçÇñÑ',
              'aaaaaAAAAAeeeeEEEEiiiiIIIIoooooOOOOOuuuuUUUUcCnN'),
            '^\s*\((desistente|trancado|cancelado)\)\s*', '', 'i'),
          '\s+', ' ', 'g')))
      $body$
    $f$;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Equivalência entre disciplinas
-- ---------------------------------------------------------------------------
alter table public.cdados_disciplinas
  add column equivalente_a text
    references public.cdados_disciplinas (codigo) on update cascade on delete set null,
  add constraint cdados_disciplinas_equivalente_propria
    check (equivalente_a is null or equivalente_a <> codigo);

create function public.cdados_disciplina_valida_equivalencia()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.equivalente_a is not null then
    if exists (select 1 from public.cdados_disciplinas
                where codigo = new.equivalente_a and equivalente_a is not null) then
      raise exception '% já é equivalente a outra disciplina: informe a disciplina principal.',
        new.equivalente_a;
    end if;
    if exists (select 1 from public.cdados_disciplinas where equivalente_a = new.codigo) then
      raise exception '% é a principal de outras disciplinas e não pode ser equivalente a outra.',
        new.codigo;
    end if;
  end if;
  return new;
end;
$$;

create trigger cdados_disciplinas_equivalencia
  before insert or update of equivalente_a on public.cdados_disciplinas
  for each row execute function public.cdados_disciplina_valida_equivalencia();

-- codigo -> principal (a própria disciplina quando ela não é equivalente a nenhuma outra).
create view public.cdados_v_disciplina_principal
with (security_invoker = true) as
select codigo, coalesce(equivalente_a, codigo) as principal
from public.cdados_disciplinas;

-- ---------------------------------------------------------------------------
-- Views (colunas novas sempre ao final: exigência do create or replace)
-- ---------------------------------------------------------------------------

-- Disciplinas de cada turma, agora com o código principal do grupo de equivalência.
create or replace view public.cdados_v_turma_disciplinas
with (security_invoker = true) as
select
  t.turma_id,
  t.disciplina_codigo,
  d.nome,
  d.nome_curto,
  j.inicio_disciplina,
  j.fim_disciplina,
  j.av_inicio,
  j.av_fim,
  j.rec_inicio,
  j.rec_fim,
  row_number() over (
    partition by t.turma_id
    order by (d.ordem = 0), d.ordem, j.inicio_disciplina nulls last, t.disciplina_codigo
  )::int as ordem,
  coalesce(d.equivalente_a, d.codigo) as principal
from (
  select turma_id, disciplina_codigo from public.cdados_moodle_cursos
  where turma_id is not null and disciplina_codigo is not null and not recuperacao
  union
  select turma_id, disciplina_codigo from public.cdados_cronograma_eventos
  where disciplina_codigo is not null
) t
join public.cdados_disciplinas d on d.codigo = t.disciplina_codigo
left join public.cdados_v_janelas j
  on j.turma_id = t.turma_id and j.disciplina_codigo = t.disciplina_codigo;

-- Matriz: nota exata da disciplina; se faltar, a melhor do grupo equivalente (acad_codigo diz qual).
create or replace view public.cdados_v_matriz
with (security_invoker = true) as
with av as (
  select n.aluno_id, c.turma_id, c.disciplina_codigo, max(n.nota_0_10) as nota
    from public.cdados_moodle_notas n
    join public.cdados_moodle_cursos c on c.id_curso = n.id_curso
   where not c.recuperacao and c.turma_id is not null and c.disciplina_codigo is not null
     and n.aluno_id is not null
   group by n.aluno_id, c.turma_id, c.disciplina_codigo
), rec as (
  select n.aluno_id, c.disciplina_codigo, coalesce(p.principal, c.disciplina_codigo) as principal,
         max(n.nota_0_10) as nota
    from public.cdados_moodle_notas n
    join public.cdados_moodle_cursos c on c.id_curso = n.id_curso
    left join public.cdados_v_disciplina_principal p on p.codigo = c.disciplina_codigo
   where c.recuperacao and c.disciplina_codigo is not null and n.aluno_id is not null
   group by n.aluno_id, c.disciplina_codigo, coalesce(p.principal, c.disciplina_codigo)
), rec_g as (
  select aluno_id, principal, max(nota) as nota from rec group by aluno_id, principal
), ac as (
  select an.aluno_id, an.disciplina_codigo, coalesce(p.principal, an.disciplina_codigo) as principal,
         max(an.media_final) as media,
         bool_or(an.pendente) as pendente,
         (array_agg(an.situacao order by an.media_final desc nulls last))[1] as situacao
    from public.cdados_academico_notas an
    left join public.cdados_v_disciplina_principal p on p.codigo = an.disciplina_codigo
   where an.aluno_id is not null and an.disciplina_codigo is not null
   group by an.aluno_id, an.disciplina_codigo, coalesce(p.principal, an.disciplina_codigo)
), ac_g as (
  select aluno_id, principal,
         (array_agg(disciplina_codigo order by media desc nulls last))[1] as codigo,
         max(media) as media,
         bool_or(pendente) as pendente,
         (array_agg(situacao order by media desc nulls last))[1] as situacao
    from ac group by aluno_id, principal
), mo as (
  select distinct on (p.aluno_id, c.turma_id, c.disciplina_codigo)
         p.aluno_id, c.turma_id, c.disciplina_codigo, p.ultimo_acesso_seg, p.ultimo_acesso_raw
    from public.cdados_moodle_participantes p
    join public.cdados_moodle_cursos c on c.id_curso = p.id_curso
   where not c.recuperacao and c.turma_id is not null and c.disciplina_codigo is not null
     and p.aluno_id is not null
   order by p.aluno_id, c.turma_id, c.disciplina_codigo, p.ultimo_acesso_seg nulls last
)
select
  i.turma_id,
  i.aluno_id,
  a.nome as aluno_nome,
  td.disciplina_codigo,
  av.nota as moodle_avaliacao,
  coalesce(rec.nota, rec_g.nota) as moodle_pos_rec,
  case when ac.aluno_id is not null then ac.media else acg.media end as acad_media,
  coalesce(case when ac.aluno_id is not null then ac.pendente else acg.pendente end, false) as acad_pendente,
  case when ac.aluno_id is not null then ac.situacao else acg.situacao end as acad_situacao,
  mo.ultimo_acesso_seg,
  mo.ultimo_acesso_raw,
  (mo.aluno_id is not null or av.aluno_id is not null) as inscrito_moodle,
  case when ac.aluno_id is not null then td.disciplina_codigo else acg.codigo end as acad_codigo
from public.cdados_inscricoes i
join public.cdados_alunos a on a.id = i.aluno_id
join public.cdados_v_turma_disciplinas td on td.turma_id = i.turma_id
left join av    on av.aluno_id = i.aluno_id and av.turma_id = i.turma_id
               and av.disciplina_codigo = td.disciplina_codigo
left join rec   on rec.aluno_id = i.aluno_id and rec.disciplina_codigo = td.disciplina_codigo
left join rec_g on rec_g.aluno_id = i.aluno_id and rec_g.principal = td.principal
left join ac    on ac.aluno_id = i.aluno_id and ac.disciplina_codigo = td.disciplina_codigo
left join ac_g acg on acg.aluno_id = i.aluno_id and acg.principal = td.principal
left join mo    on mo.aluno_id = i.aluno_id and mo.turma_id = i.turma_id
               and mo.disciplina_codigo = td.disciplina_codigo;

-- Histórico com o código principal, para as regras enxergarem tentativas em disciplinas equivalentes.
create or replace view public.cdados_v_historico
with (security_invoker = true) as
select
  n.aluno_id,
  c.disciplina_codigo,
  case when c.recuperacao then 'RECUPERAÇÃO' else c.turma_id end as turma,
  max(n.nota_0_10) as nota,
  coalesce(p.principal, c.disciplina_codigo) as principal
from public.cdados_moodle_notas n
join public.cdados_moodle_cursos c on c.id_curso = n.id_curso
left join public.cdados_v_disciplina_principal p on p.codigo = c.disciplina_codigo
where n.aluno_id is not null and c.disciplina_codigo is not null
group by n.aluno_id, c.disciplina_codigo, coalesce(p.principal, c.disciplina_codigo),
         case when c.recuperacao then 'RECUPERAÇÃO' else c.turma_id end;

create or replace view public.cdados_v_disciplinas_resumo
with (security_invoker = true) as
select
  d.codigo, d.nome, d.nome_curto, d.carga_horaria, d.ordem, d.ativa,
  coalesce(t.turmas, 0) as turmas,
  coalesce(s.alunos, 0) as alunos,
  s.media_acad,
  coalesce(s.aprovados, 0) as aprovados,
  coalesce(s.reprovados, 0) as reprovados,
  coalesce(s.pendentes, 0) as pendentes,
  d.equivalente_a
from public.cdados_disciplinas d
left join (
  select disciplina_codigo, count(distinct turma_id)::int as turmas
    from public.cdados_v_turma_disciplinas group by disciplina_codigo
) t on t.disciplina_codigo = d.codigo
left join (
  select disciplina_codigo,
         count(distinct aluno_id)::int as alunos,
         round(avg(media_final), 2) as media_acad,
         (count(*) filter (where media_final >= 7))::int as aprovados,
         (count(*) filter (where media_final < 7))::int as reprovados,
         (count(*) filter (where pendente))::int as pendentes
    from public.cdados_academico_notas group by disciplina_codigo
) s on s.disciplina_codigo = d.codigo;

-- A matriz da turma passa a trazer o histórico de todo o grupo de equivalência.
create or replace function public.cdados_matriz_turma(p_turma text)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with ins as (
    select aluno_id, situacao from public.cdados_inscricoes where turma_id = p_turma
  ), discs as (
    select * from public.cdados_v_turma_disciplinas where turma_id = p_turma
  )
  select jsonb_build_object(
    'disciplinas', coalesce((select jsonb_agg(to_jsonb(d) order by d.ordem) from discs d), '[]'::jsonb),
    'linhas', coalesce((select jsonb_agg(to_jsonb(m)) from public.cdados_v_matriz m
                         where m.turma_id = p_turma), '[]'::jsonb),
    'inscricoes', coalesce((select jsonb_agg(to_jsonb(i)) from ins i), '[]'::jsonb),
    'alunos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'nome', a.nome, 'tipo', a.tipo, 'whatsapp', a.whatsapp,
        'ultimo_acesso_seg', ac.ultimo_acesso_seg, 'ultimo_acesso_raw', ac.ultimo_acesso_raw,
        'ultimo_acesso_turma', ac.turma_id))
        from public.cdados_alunos a
        left join public.cdados_v_aluno_acesso ac on ac.aluno_id = a.id
       where a.id in (select aluno_id from ins)), '[]'::jsonb),
    'historico', coalesce((
      select jsonb_agg(to_jsonb(h)) from public.cdados_v_historico h
       where h.aluno_id in (select aluno_id from ins)
         and h.principal in (select principal from discs)), '[]'::jsonb),
    'regras', (select r.config from public.cdados_regras r where r.ativa limit 1)
  )
$$;

revoke all on public.cdados_v_disciplina_principal from anon;

-- ---------------------------------------------------------------------------
-- Cadastro de disciplina (cria ou atualiza). Só administradores.
-- ---------------------------------------------------------------------------
create function public.cdados_salvar_disciplina(
  p_codigo text,
  p_nome text,
  p_nome_curto text default null,
  p_carga_horaria integer default null,
  p_equivalente_a text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_codigo text := upper(btrim(coalesce(p_codigo, '')));
  v_nome text := btrim(regexp_replace(coalesce(p_nome, ''), '\s+', ' ', 'g'));
  v_equiv text := nullif(upper(btrim(coalesce(p_equivalente_a, ''))), '');
begin
  if not public.cdados_is_admin() then
    raise exception 'Acesso negado';
  end if;
  if v_codigo = '' or v_nome = '' then
    raise exception 'Informe a sigla e o nome completo da disciplina';
  end if;
  if v_equiv is not null and not exists (select 1 from public.cdados_disciplinas where codigo = v_equiv) then
    raise exception 'A disciplina principal % não está cadastrada', v_equiv;
  end if;

  insert into public.cdados_disciplinas (codigo, nome, nome_curto, carga_horaria, equivalente_a)
  values (v_codigo, v_nome, nullif(btrim(coalesce(p_nome_curto, '')), ''), p_carga_horaria, v_equiv)
  on conflict (codigo) do update
    set nome = excluded.nome,
        nome_curto = excluded.nome_curto,
        carga_horaria = excluded.carga_horaria,
        equivalente_a = excluded.equivalente_a;

  -- o robô casa o nome do curso do Moodle com este nome para descobrir a disciplina
  insert into public.cdados_disciplina_nomes (nome, codigo)
  values (v_nome, v_codigo)
  on conflict (nome) do nothing;
end;
$$;

-- ---------------------------------------------------------------------------
-- Cadastro de alunos em uma turma (um ou muitos). Só administradores.
-- p_alunos: [{"nome": "...", "email": "..."}]. Cria a turma se ela ainda não existir.
-- ---------------------------------------------------------------------------
create function public.cdados_cadastrar_alunos(p_turma text, p_alunos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_turma text := btrim(coalesce(p_turma, ''));
  v_item jsonb;
  v_nome text;
  v_email text;
  v_chave text;
  v_id uuid;
  v_email_atual text;
  v_linhas integer;
  v_vistos text[] := '{}';
  v_criados integer := 0;
  v_existentes integer := 0;
  v_inscritos integer := 0;
  v_ja_inscritos integer := 0;
  v_emails integer := 0;
  v_ignorados integer := 0;
  v_divergentes jsonb := '[]'::jsonb;
begin
  if not public.cdados_is_admin() then
    raise exception 'Acesso negado';
  end if;
  if v_turma = '' then
    raise exception 'Informe a turma';
  end if;
  if jsonb_typeof(p_alunos) is distinct from 'array' or jsonb_array_length(p_alunos) = 0 then
    raise exception 'Nenhum aluno informado';
  end if;

  insert into public.cdados_turmas (id, periodo, numero)
  values (
    v_turma,
    coalesce(substring(v_turma from '^\d{4}_\d+'), v_turma),
    nullif(substring(v_turma from 'turma_(\d+)'), '')::integer
  )
  on conflict (id) do nothing;

  for v_item in select * from jsonb_array_elements(p_alunos) loop
    v_nome := btrim(regexp_replace(coalesce(v_item ->> 'nome', ''), '\s+', ' ', 'g'));
    v_email := nullif(lower(btrim(coalesce(v_item ->> 'email', ''))), '');
    v_chave := public.cdados_nome_chave(v_nome);

    if v_nome = '' or v_chave = any (v_vistos) then
      v_ignorados := v_ignorados + 1;
      continue;
    end if;
    v_vistos := v_vistos || v_chave;

    select id, email into v_id, v_email_atual from public.cdados_alunos where nome_chave = v_chave;
    if v_id is null then
      insert into public.cdados_alunos (nome, nome_chave, email)
      values (v_nome, v_chave, v_email)
      returning id into v_id;
      v_criados := v_criados + 1;
    else
      v_existentes := v_existentes + 1;
      if v_email is not null then
        if coalesce(btrim(v_email_atual), '') = '' then
          update public.cdados_alunos set email = v_email where id = v_id;
          v_emails := v_emails + 1;
        elsif lower(btrim(v_email_atual)) <> v_email then
          v_divergentes := v_divergentes || to_jsonb(v_nome);
        end if;
      end if;
    end if;

    insert into public.cdados_inscricoes (aluno_id, turma_id)
    values (v_id, v_turma)
    on conflict (aluno_id, turma_id) do nothing;
    get diagnostics v_linhas = row_count;
    if v_linhas > 0 then
      v_inscritos := v_inscritos + 1;
    else
      v_ja_inscritos := v_ja_inscritos + 1;
    end if;
  end loop;

  -- notas e participantes do Moodle que estavam sem aluno passam a ser ligados aos novos nomes
  perform public.cdados_religar_alunos();

  return jsonb_build_object(
    'criados', v_criados,
    'existentes', v_existentes,
    'inscritos', v_inscritos,
    'ja_inscritos', v_ja_inscritos,
    'emails_preenchidos', v_emails,
    'ignorados', v_ignorados,
    'email_divergente', v_divergentes
  );
end;
$$;

revoke all on function
  public.cdados_salvar_disciplina(text, text, text, integer, text),
  public.cdados_cadastrar_alunos(text, jsonb)
  from public, anon;
grant execute on function
  public.cdados_salvar_disciplina(text, text, text, integer, text),
  public.cdados_cadastrar_alunos(text, jsonb)
  to authenticated, service_role;

notify pgrst, 'reload schema';
