-- CDADOS: nomes equivalentes (mesmo nome sem acento, caixa e prefixo "(Desistente)") não são erro.
-- O vínculo já é feito direto pelo nome; um apelido com a mesma chave só atrapalharia. A função cria o
-- aluno se faltar, descarta um apelido antigo com essa chave e religa as notas/participantes do nome.

create or replace function public.cdados_vincular_nome(p_alias text, p_nome text)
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

  select id into v_aluno from public.cdados_alunos where nome_chave = v_chave;
  if v_aluno is null then
    insert into public.cdados_alunos (nome, nome_chave)
    values (btrim(regexp_replace(p_nome, '\s+', ' ', 'g')), v_chave)
    returning id into v_aluno;
  end if;

  if v_alias = v_chave then
    -- nomes equivalentes: a ligação é direta; nenhum apelido é necessário
    delete from public.cdados_aluno_alias where alias_chave = v_alias;
  else
    insert into public.cdados_aluno_alias (alias_chave, alias, aluno_id)
    values (v_alias, btrim(p_alias), v_aluno)
    on conflict (alias_chave) do update set alias = excluded.alias, aluno_id = excluded.aluno_id;
  end if;

  update public.cdados_moodle_notas set aluno_id = v_aluno
   where public.cdados_nome_chave(nome_moodle) = v_alias;
  update public.cdados_moodle_participantes set aluno_id = v_aluno
   where public.cdados_nome_chave(nome_moodle) = v_alias;
  return v_aluno;
end;
$$;
