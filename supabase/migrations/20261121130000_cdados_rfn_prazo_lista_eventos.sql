-- CDADOS: recuperação final (RFN) como PRAZO FINAL e na Lista de eventos.
--
-- A data cadastrada em cdados_recuperacoes_finais é a data LIMITE: a prova da recuperação final fica
-- aberta até ela (o aluno pode fazer antes). Cada disciplina de cada turma entra na primeira RFN cujo
-- prazo é posterior ao fim da sua recuperação regular (REC do cronograma).
--
-- Esta migração é autossuficiente: inclui o que a 20261121120000 cria (tabela e view das levas), então
-- pode ser aplicada tendo ou não aplicado aquela.

create table if not exists public.cdados_recuperacoes_finais (
  id uuid primary key default gen_random_uuid(),
  data date not null unique,
  descricao text,
  criado_em timestamptz not null default now()
);

comment on table public.cdados_recuperacoes_finais is
  'Recuperações finais (RFN): universais, valem para todas as turmas.';
comment on column public.cdados_recuperacoes_finais.data is
  'Prazo final (data limite) da recuperação final; a prova fica aberta até esta data.';

alter table public.cdados_recuperacoes_finais enable row level security;
revoke all on public.cdados_recuperacoes_finais from anon;
drop policy if exists cdados_recuperacoes_finais_admin on public.cdados_recuperacoes_finais;
create policy cdados_recuperacoes_finais_admin on public.cdados_recuperacoes_finais
  for all to authenticated using (public.cdados_is_admin()) with check (public.cdados_is_admin());

-- Leva de cada disciplina em cada turma: a primeira RFN com prazo depois do fim da REC.
create or replace view public.cdados_v_recuperacao_final_levas
with (security_invoker = true) as
select
  j.turma_id,
  j.disciplina_codigo,
  j.rec_fim,
  (select min(r.data) from public.cdados_recuperacoes_finais r where r.data > j.rec_fim) as data_rfn
from public.cdados_v_janelas j
where j.rec_fim is not null;

revoke all on public.cdados_v_recuperacao_final_levas from anon;

-- Lista de eventos (antiga Lista_Eventos_DB): agora com uma linha "RFN" por disciplina em cada turma,
-- na data do prazo final da recuperação final em que ela entra. Colunas iguais às de antes.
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
where e.tipo not in ('FE', 'RC')
union all
select
  l.turma_id as origem,
  l.disciplina_codigo,
  d.nome as disciplina,
  'RFN' as dado,
  l.data_rfn as data_inicio,
  l.data_rfn as data_fim,
  'Prazo final da recuperação final' as observacoes
from public.cdados_v_recuperacao_final_levas l
join public.cdados_disciplinas d on d.codigo = l.disciplina_codigo
where l.data_rfn is not null;

revoke all on public.cdados_v_lista_eventos from anon;

notify pgrst, 'reload schema';
