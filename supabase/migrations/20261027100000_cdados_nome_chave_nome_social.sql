-- CDADOS: a chave de nome passa a ignorar aspas e a 2ª linha "Nome Civil: ..." que o SIORG mostra
-- para quem usa nome social (mesma regra de cdados_comum.nome_chave e de core normalizeName).
-- O parâmetro continua se chamando "t" (create or replace não permite renomear).
create or replace function public.cdados_nome_chave(t text)
returns text
language sql
immutable
set search_path to 'public'
as $$
  select upper(btrim(regexp_replace(
    regexp_replace(
      translate(
        translate(regexp_replace(t, '(\r|\n|nome\s+civil\s*:).*$', '', 'i'), '"“”', ''),
        'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñ',
        'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNn'),
      '^\s*\((desistente|trancado|cancelado)\)\s*', '', 'i'),
    '\s+', ' ', 'g')))
$$;
