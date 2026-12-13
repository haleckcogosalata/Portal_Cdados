-- CDADOS: o crédito de equivalência vale só entre a disciplina e a sua principal.
-- Antes, disciplinas antigas equivalentes à mesma principal (AMBC1, AGBC1 e IGBC1 -> BDRC2) emprestavam
-- nota entre si, mas elas eram disciplinas diferentes. Agora:
--  * coluna da principal (BDRC2): sem a nota exata, vale a melhor nota das equivalentes;
--  * coluna de uma equivalente (AMBC1): sem a nota exata, vale só a nota da principal.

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
), rec_eq as (
  -- melhor recuperação entre as equivalentes de cada principal
  select aluno_id, principal, max(nota) as nota
    from rec where disciplina_codigo <> principal group by aluno_id, principal
), ac as (
  select an.aluno_id, an.disciplina_codigo, coalesce(p.principal, an.disciplina_codigo) as principal,
         max(an.media_final) as media,
         bool_or(an.pendente) as pendente,
         (array_agg(an.situacao order by an.media_final desc nulls last))[1] as situacao
    from public.cdados_academico_notas an
    left join public.cdados_v_disciplina_principal p on p.codigo = an.disciplina_codigo
   where an.aluno_id is not null and an.disciplina_codigo is not null
   group by an.aluno_id, an.disciplina_codigo, coalesce(p.principal, an.disciplina_codigo)
), ac_eq as (
  -- melhor nota do acadêmico entre as equivalentes de cada principal
  select aluno_id, principal,
         (array_agg(disciplina_codigo order by media desc nulls last))[1] as codigo,
         max(media) as media,
         bool_or(pendente) as pendente,
         (array_agg(situacao order by media desc nulls last))[1] as situacao
    from ac where disciplina_codigo <> principal group by aluno_id, principal
), mo as (
  select distinct on (p.aluno_id, c.turma_id, c.disciplina_codigo)
         p.aluno_id, c.turma_id, c.disciplina_codigo, p.ultimo_acesso_seg, p.ultimo_acesso_raw
    from public.cdados_moodle_participantes p
    join public.cdados_moodle_cursos c on c.id_curso = p.id_curso
   where not c.recuperacao and c.turma_id is not null and c.disciplina_codigo is not null
     and p.aluno_id is not null
   order by p.aluno_id, c.turma_id, c.disciplina_codigo, p.ultimo_acesso_seg nulls last
), linhas as (
  select
    i.turma_id,
    i.aluno_id,
    a.nome as aluno_nome,
    td.disciplina_codigo,
    av.nota as moodle_avaliacao,
    av.aluno_id as av_aluno,
    coalesce(rec.nota,
             case when td.disciplina_codigo = td.principal then rq.nota else rp.nota end) as moodle_pos_rec,
    -- origem da nota do acadêmico: a própria, a principal (coluna equivalente) ou uma equivalente
    case when ac.aluno_id is not null then 'proprio'
         when td.disciplina_codigo <> td.principal and acp.aluno_id is not null then 'principal'
         when td.disciplina_codigo = td.principal and acq.aluno_id is not null then 'equivalente'
    end as origem,
    ac.media as m_proprio, ac.pendente as p_proprio, ac.situacao as s_proprio,
    acp.media as m_principal, acp.pendente as p_principal, acp.situacao as s_principal,
    acq.media as m_equiv, acq.pendente as p_equiv, acq.situacao as s_equiv, acq.codigo as c_equiv,
    td.principal,
    mo.aluno_id as mo_aluno,
    mo.ultimo_acesso_seg,
    mo.ultimo_acesso_raw
  from public.cdados_inscricoes i
  join public.cdados_alunos a on a.id = i.aluno_id
  join public.cdados_v_turma_disciplinas td on td.turma_id = i.turma_id
  left join av      on av.aluno_id = i.aluno_id and av.turma_id = i.turma_id
                   and av.disciplina_codigo = td.disciplina_codigo
  left join rec     on rec.aluno_id = i.aluno_id and rec.disciplina_codigo = td.disciplina_codigo
  left join rec rp  on rp.aluno_id = i.aluno_id and rp.disciplina_codigo = td.principal
                   and td.disciplina_codigo <> td.principal
  left join rec_eq rq on rq.aluno_id = i.aluno_id and rq.principal = td.principal
  left join ac      on ac.aluno_id = i.aluno_id and ac.disciplina_codigo = td.disciplina_codigo
  left join ac acp  on acp.aluno_id = i.aluno_id and acp.disciplina_codigo = td.principal
                   and td.disciplina_codigo <> td.principal
  left join ac_eq acq on acq.aluno_id = i.aluno_id and acq.principal = td.principal
  left join mo      on mo.aluno_id = i.aluno_id and mo.turma_id = i.turma_id
                   and mo.disciplina_codigo = td.disciplina_codigo
)
select
  turma_id,
  aluno_id,
  aluno_nome,
  disciplina_codigo,
  moodle_avaliacao,
  moodle_pos_rec,
  case origem when 'proprio' then m_proprio when 'principal' then m_principal
              when 'equivalente' then m_equiv end as acad_media,
  coalesce(case origem when 'proprio' then p_proprio when 'principal' then p_principal
                       when 'equivalente' then p_equiv end, false) as acad_pendente,
  case origem when 'proprio' then s_proprio when 'principal' then s_principal
              when 'equivalente' then s_equiv end as acad_situacao,
  ultimo_acesso_seg,
  ultimo_acesso_raw,
  (mo_aluno is not null or av_aluno is not null) as inscrito_moodle,
  case origem when 'proprio' then disciplina_codigo when 'principal' then principal
              when 'equivalente' then c_equiv end as acad_codigo
from linhas;
