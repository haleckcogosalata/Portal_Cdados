/**
 * Edição do cronograma, compartilhada pela grade (padrão da planilha) e pela proposta de linha do
 * tempo: estado da grade, histórico (Ctrl+Z / Ctrl+Y), pintura por arraste e gravação.
 */
import {
  type EventoGrade,
  ehPausa,
  gradeParaGravar,
  type LinhaGrade,
  montarGrade,
  semanasDoCronograma,
} from "@cdados/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listar } from "../../lib/dados";
import { hojeIso } from "../../lib/formato";
import { supabase } from "../../lib/supabase";
import type {
  DisciplinaCadastro,
  EventoCronograma,
  LinhaCronograma,
  TurmaCronograma,
} from "../../lib/tipos";

export const SEMANAS_PADRAO = 80;
/** Quantos passos o Ctrl+Z guarda. */
const LIMITE_HISTORICO = 200;

export interface Base {
  linhas: LinhaGrade[];
  eventos: EventoCronograma[];
}

export async function carregarBase(turma: string): Promise<Base> {
  const [linhas, eventos] = await Promise.all([
    listar<LinhaCronograma>("cdados_cronograma_linhas", {
      ordem: ["posicao"],
      filtro: (q) => q.eq("turma_id", turma),
    }),
    listar<EventoCronograma>("cdados_cronograma_eventos", {
      colunas: "turma_id,disciplina_codigo,titulo,tipo,data_inicio,data_fim,id",
      ordem: ["data_inicio", "id"],
      filtro: (q) => q.eq("turma_id", turma),
    }),
  ]);
  return {
    linhas: linhas.map((l) => ({ disciplina_codigo: l.disciplina_codigo, titulo: l.titulo })),
    eventos,
  };
}

export interface Grade {
  inicio: string;
  semanas: number;
  linhas: LinhaGrade[];
  celulas: string[][];
}

interface Historico {
  atual: Grade;
  desfazer: Grade[];
  refazer: Grade[];
}

/** Onde o arraste aplica: uma célula ou a semana inteira (todas as linhas). */
interface Arraste {
  valor: string;
  semanaInteira: boolean;
  /**
   * Modo pausa (linha do tempo): férias/recesso só ocupam semanas vazias ou de pausa e apagar só
   * tira pausas, então nenhuma atividade é perdida ao marcar um feriado.
   */
  modoPausa: boolean;
}

/** Novo valor de uma célula no modo pausa. */
function valorPausa(atual: string, valor: string): string {
  if (valor === "") return ehPausa(atual) ? "" : atual;
  return atual === "" || ehPausa(atual) ? valor : atual;
}

export function useEdicaoCronograma({
  dona,
  base,
  disciplinas,
  aoMudarSujo,
  aoSalvar,
}: {
  dona: TurmaCronograma;
  base: Base;
  disciplinas: DisciplinaCadastro[];
  aoMudarSujo: (sujo: boolean) => void;
  aoSalvar: () => void;
}) {
  const inicioOriginal = dona.cronograma_inicio ?? hojeIso();
  const semanasOriginal = dona.cronograma_semanas ?? SEMANAS_PADRAO;
  const montada = useMemo(
    () => montarGrade(base.linhas, base.eventos, inicioOriginal, semanasOriginal),
    [base, inicioOriginal, semanasOriginal],
  );
  const inicial = useMemo<Grade>(
    () => ({
      inicio: inicioOriginal,
      semanas: semanasOriginal,
      linhas: base.linhas,
      celulas: montada.celulas,
    }),
    [inicioOriginal, semanasOriginal, base, montada],
  );

  const [hist, setHist] = useState<Historico>(() => ({
    atual: inicial,
    desfazer: [],
    refazer: [],
  }));
  const { inicio, semanas: qtdSemanas, linhas, celulas } = hist.atual;
  // Há alteração não salva enquanto houver algo para desfazer.
  const sujo = hist.desfazer.length > 0;
  const [pincel, setPincel] = useState<string>("AS");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const arraste = useRef<Arraste | null>(null);
  // Um arraste inteiro vira um único passo no histórico.
  const arrasteRegistrado = useRef(false);

  const semanas = useMemo(() => semanasDoCronograma(inicio, qtdSemanas), [inicio, qtdSemanas]);
  const porCodigo = useMemo(() => new Map(disciplinas.map((d) => [d.codigo, d])), [disciplinas]);
  const disponiveis = useMemo(
    () =>
      disciplinas
        .filter((d) => !linhas.some((l) => l.disciplina_codigo === d.codigo))
        .sort(
          (a, b) => (a.ordem || 999) - (b.ordem || 999) || a.nome.localeCompare(b.nome, "pt-BR"),
        ),
    [disciplinas, linhas],
  );

  /** Aplica uma alteração; `registrar` = guardar o estado anterior para o Ctrl+Z. */
  const alterar = useCallback((fn: (g: Grade) => Grade, registrar = true) => {
    setHist((h) => {
      const nova = fn(h.atual);
      if (nova === h.atual) return h;
      if (!registrar) return { ...h, atual: nova };
      return {
        atual: nova,
        desfazer: [...h.desfazer, h.atual].slice(-LIMITE_HISTORICO),
        refazer: [],
      };
    });
  }, []);

  const desfazer = useCallback(() => {
    setHist((h) => {
      const anterior = h.desfazer[h.desfazer.length - 1];
      if (!anterior) return h;
      return {
        atual: anterior,
        desfazer: h.desfazer.slice(0, -1),
        refazer: [h.atual, ...h.refazer],
      };
    });
  }, []);

  const refazer = useCallback(() => {
    setHist((h) => {
      const [proxima, ...resto] = h.refazer;
      if (!proxima) return h;
      return { atual: proxima, desfazer: [...h.desfazer, h.atual], refazer: resto };
    });
  }, []);

  useEffect(() => {
    aoMudarSujo(sujo);
  }, [sujo, aoMudarSujo]);

  useEffect(() => {
    const soltar = () => {
      arraste.current = null;
    };
    window.addEventListener("mouseup", soltar);
    return () => window.removeEventListener("mouseup", soltar);
  }, []);

  useEffect(() => {
    const atalho = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      // Dentro de um campo de texto/data, o Ctrl+Z é o do próprio campo.
      const alvo = e.target as HTMLElement | null;
      if (alvo?.closest("input, textarea, select, [contenteditable='true']")) return;
      const tecla = e.key.toLowerCase();
      if (tecla === "z" && !e.shiftKey) {
        e.preventDefault();
        desfazer();
      } else if (tecla === "y" || (tecla === "z" && e.shiftKey)) {
        e.preventDefault();
        refazer();
      }
    };
    window.addEventListener("keydown", atalho);
    return () => window.removeEventListener("keydown", atalho);
  }, [desfazer, refazer]);

  useEffect(() => {
    if (!sujo) return;
    const avisar = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", avisar);
    return () => window.removeEventListener("beforeunload", avisar);
  }, [sujo]);

  function novoValor(atual: string, a: Arraste): string {
    return a.modoPausa ? valorPausa(atual, a.valor) : a.valor;
  }

  function aplicar(linha: number, semana: number, a: Arraste) {
    const alvo = (i: number) => a.semanaInteira || i === linha;
    const igual = celulas.every(
      (l, i) => !alvo(i) || novoValor(l[semana] ?? "", a) === (l[semana] ?? ""),
    );
    if (igual) return;
    const registrar = !arrasteRegistrado.current;
    arrasteRegistrado.current = true;
    alterar(
      (g) => ({
        ...g,
        celulas: g.celulas.map((l, i) =>
          alvo(i) ? l.map((v, s) => (s === semana ? novoValor(v, a) : v)) : l,
        ),
      }),
      registrar,
    );
  }

  /**
   * Começa a pintar com o pincel. Clicar onde já está o código do pincel apaga.
   * `semanaInteira`: aplica à semana em todas as linhas (feriados, recessos).
   */
  function iniciarArraste(linha: number, semana: number, semanaInteira = false, modoPausa = false) {
    // No modo pausa, "já tem" = todas as semanas livres (vazias ou de pausa) já estão com o pincel.
    const livres = modoPausa
      ? celulas.filter((l) => (l[semana] ?? "") === "" || ehPausa(l[semana] ?? ""))
      : celulas;
    const jaTem = semanaInteira
      ? livres.length > 0 && livres.every((l) => l[semana] === pincel)
      : (celulas[linha]?.[semana] ?? "") === pincel;
    arraste.current = { valor: pincel && jaTem ? "" : pincel, semanaInteira, modoPausa };
    arrasteRegistrado.current = false;
    aplicar(linha, semana, arraste.current);
  }

  function continuarArraste(linha: number, semana: number) {
    if (arraste.current) aplicar(linha, semana, arraste.current);
  }

  function ajustarSemanas(n: number) {
    if (!Number.isInteger(n) || n < 1 || n > 260 || n === qtdSemanas) return;
    if (n < qtdSemanas && celulas.some((l) => l.slice(n).some(Boolean))) {
      if (
        !window.confirm(
          `As semanas depois da ${n}ª têm códigos preenchidos, que serão apagados. Continuar?`,
        )
      )
        return;
    }
    alterar((g) => ({
      ...g,
      semanas: n,
      celulas: g.celulas.map((l) =>
        n <= l.length ? l.slice(0, n) : [...l, ...Array(n - l.length).fill("")],
      ),
    }));
  }

  function mudarInicio(valor: string) {
    if (!valor || valor === inicio) return;
    alterar((g) => ({ ...g, inicio: valor }));
  }

  function mover(i: number, delta: number) {
    const j = i + delta;
    if (j < 0 || j >= linhas.length) return;
    const troca = <T>(lista: T[]) => {
      const nova = [...lista];
      [nova[i], nova[j]] = [nova[j] as T, nova[i] as T];
      return nova;
    };
    alterar((g) => ({ ...g, linhas: troca(g.linhas), celulas: troca(g.celulas) }));
  }

  function remover(i: number) {
    const l = linhas[i];
    if (!l) return;
    if (
      (celulas[i] ?? []).some(Boolean) &&
      !window.confirm(`Remover a linha “${l.titulo}” e os códigos dela? (Ctrl+Z desfaz)`)
    )
      return;
    alterar((g) => ({
      ...g,
      linhas: g.linhas.filter((_, k) => k !== i),
      celulas: g.celulas.filter((_, k) => k !== i),
    }));
  }

  function renomear(i: number) {
    const l = linhas[i];
    if (!l) return;
    const novo = window.prompt("Texto da linha no cronograma:", l.titulo)?.trim();
    if (!novo || novo === l.titulo) return;
    if (
      !l.disciplina_codigo &&
      linhas.some((x, k) => k !== i && !x.disciplina_codigo && x.titulo === novo)
    )
      return setErro(`Já existe uma linha “${novo}”.`);
    alterar((g) => ({
      ...g,
      linhas: g.linhas.map((x, k) => (k === i ? { ...x, titulo: novo } : x)),
    }));
  }

  function adicionar(valor: string) {
    let nova: LinhaGrade | null = null;
    if (valor === "__evento__") {
      const titulo = window.prompt("Texto da nova linha (ex.: Fala com a Coordenação):")?.trim();
      if (!titulo) return;
      if (linhas.some((x) => !x.disciplina_codigo && x.titulo === titulo))
        return setErro(`Já existe uma linha “${titulo}”.`);
      nova = { disciplina_codigo: null, titulo };
    } else {
      const d = porCodigo.get(valor);
      if (!d) return;
      nova = { disciplina_codigo: d.codigo, titulo: d.nome };
    }
    const linhaNova = nova;
    alterar((g) => ({
      ...g,
      linhas: [...g.linhas, linhaNova],
      celulas: [...g.celulas, Array(g.semanas).fill("")],
    }));
  }

  function descartar() {
    if (!window.confirm("Descartar todas as alterações não salvas?")) return;
    setHist({ atual: inicial, desfazer: [], refazer: [] });
    setErro(null);
  }

  async function salvar() {
    setErro(null);
    setSalvando(true);
    const { error } = await supabase.rpc("cdados_salvar_cronograma", {
      p_turma: dona.id,
      p_inicio: inicio,
      p_semanas: qtdSemanas,
      p_linhas: gradeParaGravar(linhas, celulas),
    });
    setSalvando(false);
    if (error) return setErro(error.message);
    aoMudarSujo(false);
    aoSalvar();
  }

  return {
    inicio,
    inicioOriginal,
    qtdSemanas,
    linhas,
    celulas,
    semanas,
    fora: montada.fora as EventoGrade[],
    porCodigo,
    disponiveis,
    sujo,
    podeDesfazer: hist.desfazer.length > 0,
    podeRefazer: hist.refazer.length > 0,
    desfazer,
    refazer,
    pincel,
    setPincel,
    salvando,
    erro,
    setErro,
    iniciarArraste,
    continuarArraste,
    ajustarSemanas,
    mudarInicio,
    mover,
    remover,
    renomear,
    adicionar,
    descartar,
    salvar,
  };
}

export type EdicaoCronograma = ReturnType<typeof useEdicaoCronograma>;
