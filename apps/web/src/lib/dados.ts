import type { RuleSet } from "@cdados/core";
import { useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";

// biome-ignore lint/suspicious/noExplicitAny: sem tipos gerados, o builder do PostgREST é genérico demais para descrever.
export type Consulta = any;

const TAMANHO_PAGINA = 1000;

/**
 * Lê todas as linhas de uma tabela/view. O PostgREST devolve no máximo 1000 por chamada,
 * então pagina com `range`. `ordem` mantém as páginas estáveis.
 */
export async function listar<T>(
  tabela: string,
  opcoes: { colunas?: string; ordem: string[]; filtro?: (q: Consulta) => Consulta },
): Promise<T[]> {
  const linhas: T[] = [];
  for (let ini = 0; ; ini += TAMANHO_PAGINA) {
    let q = supabase.from(tabela).select(opcoes.colunas ?? "*");
    if (opcoes.filtro) q = opcoes.filtro(q);
    // A ordem precisa ser total (inclua a chave) para as páginas não repetirem nem pularem linhas.
    for (const coluna of opcoes.ordem) q = q.order(coluna);
    const { data, error } = await q.range(ini, ini + TAMANHO_PAGINA - 1);
    if (error) throw new Error(error.message);
    linhas.push(...(data as T[]));
    if (data.length < TAMANHO_PAGINA) return linhas;
  }
}

/** Divide uma lista em blocos (a URL do PostgREST tem limite de tamanho para `in`). */
export function emBlocos<T>(itens: T[], tamanho: number): T[][] {
  const blocos: T[][] = [];
  for (let i = 0; i < itens.length; i += tamanho) blocos.push(itens.slice(i, i + tamanho));
  return blocos;
}

export async function carregarRegrasAtivas(): Promise<RuleSet | null> {
  const { data, error } = await supabase
    .from("cdados_regras")
    .select("config")
    .eq("ativa", true)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.config as RuleSet | undefined) ?? null;
}

interface Estado<T> {
  dados: T | null;
  erro: string | null;
  carregando: boolean;
}

// Última resposta de cada consulta. Ao voltar a uma tela (ou trocar de turma e voltar) os dados
// aparecem na hora e são atualizados em segundo plano.
const cache = new Map<string, unknown>();

/** Busca em segundo plano e guarda no cache, para a tela abrir já com os dados. */
export function precarregar(chave: string, carregar: () => Promise<unknown>): void {
  if (cache.has(chave)) return;
  carregar()
    .then((dados) => cache.set(chave, dados))
    .catch(() => undefined);
}

/**
 * Executa `carregar` quando `chave` (ou `versao`) muda e devolve o estado da carga.
 * Aumentar `versao` força uma nova busca, mantendo na tela os dados antigos até chegarem os novos.
 */
export function useCarga<T>(chave: string, carregar: () => Promise<T>, versao = 0): Estado<T> {
  const inicial = (): Estado<T> =>
    cache.has(chave)
      ? { dados: cache.get(chave) as T, erro: null, carregando: false }
      : { dados: null, erro: null, carregando: true };
  const [estado, setEstado] = useState<Estado<T>>(inicial);
  const ultima = useRef(carregar);
  ultima.current = carregar;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `chave` e `versao` são o gatilho da recarga; a função vem por ref.
  useEffect(() => {
    let ativo = true;
    setEstado(inicial());
    ultima
      .current()
      .then((dados) => {
        cache.set(chave, dados);
        if (ativo) setEstado({ dados, erro: null, carregando: false });
      })
      .catch((e: unknown) => {
        if (ativo) {
          setEstado({
            dados: null,
            erro: e instanceof Error ? e.message : String(e),
            carregando: false,
          });
        }
      });
    return () => {
      ativo = false;
    };
  }, [chave, versao]);

  return estado;
}
