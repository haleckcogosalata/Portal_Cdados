/**
 * Comunicados a partir do cronograma, em duas categorias:
 *  - para DOCENTES: liberação de módulo (AA), aula ao vivo (AS), início da disciplina, lançamento de
 *    notas no acadêmico (NP parcial, NF final) e, depois do prazo da recuperação final, verificar as
 *    notas da recuperação final;
 *  - para ALUNOS: lembrete do prazo da recuperação final ("faltam X dias").
 *
 * O WhatsApp dos docentes é um grupo por disciplina (não por turma). Por isso o mesmo evento, na
 * mesma data, em turmas diferentes (ex.: turmas 7 e 8, que têm o mesmo cronograma) vira um aviso só,
 * citando as turmas juntas. Para os alunos o aviso é por turma (turmas com as mesmas disciplinas na
 * mesma recuperação final, como a 7 e a 8, saem juntas).
 *
 * A data da recuperação final (RFN) é um PRAZO FINAL: a prova fica aberta até ela.
 */

import { somarDias } from "./cronograma";

export type Publico = "docentes" | "alunos";

export type TipoComunicado = "inicio" | "AS" | "AA" | "NP" | "NF" | "RFN_NOTAS" | "RFN_PRAZO";

export interface InfoComunicado {
  tipo: TipoComunicado;
  publico: Publico;
  rotulo: string;
  icone: string;
}

/** Ordem em que aparecem no mesmo dia. */
export const TIPOS_COMUNICADO: readonly InfoComunicado[] = [
  { tipo: "inicio", publico: "docentes", rotulo: "Início da disciplina", icone: "🚀" },
  { tipo: "AS", publico: "docentes", rotulo: "Aula ao vivo", icone: "🎥" },
  { tipo: "AA", publico: "docentes", rotulo: "Liberação de módulo", icone: "🔔" },
  { tipo: "NP", publico: "docentes", rotulo: "Nota parcial", icone: "📝" },
  { tipo: "NF", publico: "docentes", rotulo: "Nota final", icone: "✅" },
  {
    tipo: "RFN_NOTAS",
    publico: "docentes",
    rotulo: "Notas da recuperação final",
    icone: "📋",
  },
  {
    tipo: "RFN_PRAZO",
    publico: "alunos",
    rotulo: "Prazo da recuperação final",
    icone: "⏳",
  },
] as const;

export function infoComunicado(tipo: TipoComunicado): InfoComunicado | undefined {
  return TIPOS_COMUNICADO.find((t) => t.tipo === tipo);
}

/** Linha de cdados_v_lista_eventos (eventos do cronograma, sem férias e recessos, e as RFN). */
export interface EventoLista {
  origem: string;
  disciplina_codigo: string | null;
  disciplina: string;
  dado: string;
  data_inicio: string;
  data_fim: string;
  observacoes: string | null;
}

export interface Comunicado {
  /** Identifica o aviso (para marcar como enviado). */
  id: string;
  tipo: TipoComunicado;
  publico: Publico;
  /** Vazio nos avisos aos alunos, que citam várias disciplinas (ver `disciplinas`). */
  disciplina_codigo: string;
  disciplina: string;
  turmas: string[];
  /** Dia em que o aviso deve ser enviado (é por ele que o aviso entra no período). */
  data_inicio: string;
  data_fim: string;
  /** Prazo final da recuperação final (avisos de RFN). */
  prazo?: string;
  /** Disciplinas citadas (avisos aos alunos). */
  disciplinas?: { codigo: string; nome: string }[];
}

const ORDEM = new Map(TIPOS_COMUNICADO.map((t, i) => [t.tipo, i]));

/** Agrupa os eventos em avisos (docentes: um por disciplina, tipo e data; alunos: por turma). */
export function montarComunicados(eventos: readonly EventoLista[]): Comunicado[] {
  const grupos = new Map<string, Comunicado>();
  const adicionar = (e: EventoLista, tipo: TipoComunicado, data: string, prazo?: string) => {
    if (!e.disciplina_codigo) return; // Aula inaugural e outros eventos sem professor
    const id = `${tipo}|${e.disciplina_codigo}|${data}`;
    const atual = grupos.get(id);
    if (atual) {
      if (!atual.turmas.includes(e.origem)) atual.turmas.push(e.origem);
      return;
    }
    grupos.set(id, {
      id,
      tipo,
      publico: "docentes",
      disciplina_codigo: e.disciplina_codigo,
      disciplina: limparNome(e.disciplina),
      turmas: [e.origem],
      data_inicio: data,
      data_fim: prazo ?? e.data_fim,
      prazo,
    });
  };
  // RFN para alunos: prazo -> turma -> disciplinas
  const rfnAlunos = new Map<string, Map<string, Map<string, string>>>();

  for (const e of eventos) {
    const dado = e.dado.trim().toUpperCase();
    if (dado === "RFN") {
      // Docentes: no dia seguinte ao prazo, verificar as notas.
      adicionar(e, "RFN_NOTAS", somarDias(e.data_inicio, 1), e.data_inicio);
      if (e.disciplina_codigo) {
        const porTurma = rfnAlunos.get(e.data_inicio) ?? new Map<string, Map<string, string>>();
        const discs = porTurma.get(e.origem) ?? new Map<string, string>();
        discs.set(e.disciplina_codigo, limparNome(e.disciplina));
        porTurma.set(e.origem, discs);
        rfnAlunos.set(e.data_inicio, porTurma);
      }
      continue;
    }
    if ((e.observacoes ?? "").trim().toLowerCase() === "início da disciplina")
      adicionar(e, "inicio", e.data_inicio);
    if (dado === "AS" || dado === "AA" || dado === "NP" || dado === "NF")
      adicionar(e, dado, e.data_inicio);
  }

  // Alunos: um aviso por turma; turmas com exatamente as mesmas disciplinas saem juntas.
  for (const [prazo, porTurma] of rfnAlunos) {
    const porConjunto = new Map<string, { turmas: string[]; discs: Map<string, string> }>();
    for (const [turma, discs] of porTurma) {
      const chave = [...discs.keys()].sort().join(",");
      const g = porConjunto.get(chave) ?? { turmas: [], discs };
      g.turmas.push(turma);
      porConjunto.set(chave, g);
    }
    for (const g of porConjunto.values()) {
      const turmas = [...g.turmas].sort();
      const id = `RFN_PRAZO|${prazo}|${turmas.join("+")}`;
      grupos.set(id, {
        id,
        tipo: "RFN_PRAZO",
        publico: "alunos",
        disciplina_codigo: "",
        disciplina: "Recuperação final",
        turmas,
        data_inicio: prazo,
        data_fim: prazo,
        prazo,
        disciplinas: [...g.discs]
          .map(([codigo, nome]) => ({ codigo, nome }))
          .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
      });
    }
  }

  return [...grupos.values()]
    .map((c) => ({ ...c, turmas: [...c.turmas].sort() }))
    .sort(
      (a, b) =>
        a.data_inicio.localeCompare(b.data_inicio) ||
        (ORDEM.get(a.tipo) ?? 9) - (ORDEM.get(b.tipo) ?? 9) ||
        a.disciplina.localeCompare(b.disciplina, "pt-BR") ||
        a.id.localeCompare(b.id),
    );
}

/** Nome sem o "(turma)" do Moodle, como fazia o REGEXREPLACE da planilha. */
export function limparNome(nome: string): string {
  return nome.replace(/\s*\([^)]+\)/g, "").trim();
}

const DIAS = [
  "domingo",
  "segunda-feira",
  "terça-feira",
  "quarta-feira",
  "quinta-feira",
  "sexta-feira",
  "sábado",
];

function utc(iso: string): number {
  const [a, m, d] = iso.split("-").map(Number);
  return Date.UTC(a ?? 0, (m ?? 1) - 1, d ?? 1);
}

export function diaDaSemana(iso: string): string {
  return DIAS[new Date(utc(iso)).getUTCDay()] ?? "";
}

export function dataBr(iso: string): string {
  const [a, m, d] = iso.split("-");
  return `${d}/${m}/${a}`;
}

/** Dias de `de` até `ate` (positivo se `ate` é depois). */
export function diasEntre(de: string, ate: string): number {
  return Math.round((utc(ate) - utc(de)) / 86_400_000);
}

/** "termina hoje", "falta 1 dia", "faltam 9 dias" (vazio se o prazo já passou). */
export function textoFaltam(prazo: string, hoje: string): string {
  const n = diasEntre(hoje, prazo);
  if (n < 0) return "";
  if (n === 0) return "termina HOJE";
  return n === 1 ? "falta 1 dia" : `faltam ${n} dias`;
}

/** Junta nomes como na planilha: "A", "A e B", "A, B e C". */
export function juntarTurmas(nomes: readonly string[]): string {
  if (nomes.length <= 1) return nomes[0] ?? "";
  return `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}

/**
 * Texto pronto para o WhatsApp. Os modelos de AA, AS e início são os da planilha antiga; os demais
 * seguem o mesmo estilo. `nomeTurma` converte o id da turma no nome exibido; `hoje` (AAAA-MM-DD)
 * entra na contagem "faltam X dias" do aviso aos alunos.
 */
export function textoComunicado(
  c: Comunicado,
  nomeTurma: (id: string) => string = (id) => id,
  hoje?: string,
): string {
  const disc = c.disciplina;
  const turmas = juntarTurmas(c.turmas.map(nomeTurma));
  const data = dataBr(c.data_inicio);
  const dia = diaDaSemana(c.data_inicio);
  const rodape = (rotuloData: string, valorData: string) =>
    `📚 Disciplina: ${disc}\n👥 Turma: ${turmas}\n📅 ${rotuloData}: ${valorData}`;

  switch (c.tipo) {
    case "AA":
      return (
        "Olá, professor! 👋\n\n" +
        `🔔 Lembrete: Por favor, não esqueça de liberar para este ${dia} o novo módulo (aula offline) da disciplina de ${disc} turma ${turmas}.\n\n` +
        "💡 Caso já tenha liberado ou programado a liberação automática dos módulos, por favor, desconsidere este aviso.\n\n" +
        rodape("Data", data)
      );
    case "AS":
      return (
        "Olá, professor! 👋\n\n" +
        `🎥 Lembrete: Teremos aula AO VIVO nesse(a) ${dia} da disciplina de ${disc} turma ${turmas}!\n\n` +
        rodape("Data", data)
      );
    case "inicio":
      return (
        "Olá, professor! 👋\n\n" +
        `🔔 Lembrete: A disciplina ${disc} começará em breve.\n\n` +
        "📝 Por favor, prepare/revise o conteúdo da disciplina e nos responda nos indicando que está tudo certo para que possamos realizar a liberação para os alunos no sistema.\n\n" +
        rodape("Data de início", data)
      );
    case "NP":
    case "NF": {
      const final = c.tipo === "NF";
      const periodo = `${data} a ${dataBr(c.data_fim)}`;
      return (
        "Olá, professor! 👋\n\n" +
        `📝 Lembrete: Na semana de ${periodo} é o período para o lançamento da NOTA ${final ? "FINAL" : "PARCIAL"} da disciplina de ${disc} turma ${turmas} no Sistema Acadêmico${final ? ", com a assinatura do diário" : " (sem assinatura de diário)"}.\n\n` +
        "💡 Caso já tenha lançado as notas, por favor, desconsidere este aviso.\n\n" +
        rodape("Período", periodo)
      );
    }
    case "RFN_NOTAS": {
      const prazo = dataBr(c.prazo ?? c.data_fim);
      return (
        "Olá, professor! 👋\n\n" +
        `📋 Lembrete: O prazo da RECUPERAÇÃO FINAL da disciplina de ${disc} turma ${turmas} terminou em ${prazo}.\n\n` +
        `📝 Por favor, verifique as provas e as notas dos alunos no curso “${disc} - Recuperação” no Moodle e, se houver alteração, atualize as notas no Sistema Acadêmico.\n\n` +
        "💡 Caso já tenha verificado e lançado as notas, por favor, desconsidere este aviso.\n\n" +
        rodape("Prazo encerrado em", prazo)
      );
    }
    case "RFN_PRAZO": {
      const prazoIso = c.prazo ?? c.data_inicio;
      const prazo = dataBr(prazoIso);
      const faltam = hoje ? textoFaltam(prazoIso, hoje) : "";
      const lista = (c.disciplinas ?? []).map((d) => `• ${d.nome}`).join("\n");
      return (
        "Olá, estudantes! 👋\n\n" +
        `⏳ Atenção: o prazo da RECUPERAÇÃO FINAL termina em ${prazo} (${diaDaSemana(prazoIso)})${faltam ? ` — ${faltam}` : ""}.\n\n` +
        "📝 Se você está inscrito(a) na recuperação final de alguma das disciplinas abaixo, acesse o curso “<disciplina> - Recuperação” no Moodle e realize a prova até o fim do prazo. Esta é a última oportunidade de aprovação na disciplina.\n\n" +
        `📚 Disciplinas:\n${lista}\n\n` +
        "💡 Se você já realizou a prova, desconsidere este aviso.\n\n" +
        `👥 Turma: ${turmas}\n📅 Prazo final: ${prazo}`
      );
    }
  }
}
