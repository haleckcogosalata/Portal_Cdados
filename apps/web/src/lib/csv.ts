import { normalizeName } from "@cdados/core";

export interface LinhaAluno {
  /** Número da linha no arquivo (1 = primeira). */
  linha: number;
  nome: string;
  email: string;
  /** Preenchido quando a linha não pode ser importada. */
  erro?: string;
}

const EMAIL = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/;
const CABECALHO_NOME = new Set(["nome", "aluno", "nome completo", "nome do aluno"]);
const CABECALHO_EMAIL = new Set(["email", "e-mail", "e mail"]);

const minusculo = (t: string) =>
  t
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toLowerCase();

/** Divide texto CSV em linhas de células, com `;` como separador e aspas duplas para escapar. */
export function lerCsv(texto: string, separador = ";"): string[][] {
  const linhas: string[][] = [];
  let linha: string[] = [];
  let celula = "";
  let aspas = false;
  const limpo = texto.replace(/^﻿/, "");

  for (let i = 0; i < limpo.length; i++) {
    const c = limpo[i];
    if (aspas) {
      if (c === '"' && limpo[i + 1] === '"') {
        celula += '"';
        i++;
      } else if (c === '"') aspas = false;
      else celula += c;
    } else if (c === '"') aspas = true;
    else if (c === separador) {
      linha.push(celula);
      celula = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && limpo[i + 1] === "\n") i++;
      linha.push(celula);
      linhas.push(linha);
      linha = [];
      celula = "";
    } else celula += c;
  }
  if (celula !== "" || linha.length > 0) {
    linha.push(celula);
    linhas.push(linha);
  }
  return linhas.filter((l) => l.some((c) => c.trim() !== ""));
}

/**
 * Lê "nome;email". Aceita cabeçalho (colunas nome/aluno e email/e-mail em qualquer ordem); sem
 * cabeçalho, a 1ª coluna é o nome e a 2ª o e-mail. O e-mail é opcional.
 */
export function lerAlunosCsv(texto: string): LinhaAluno[] {
  const linhas = lerCsv(texto);
  if (linhas.length === 0) return [];

  let colNome = 0;
  let colEmail = 1;
  let inicio = 0;
  const primeira = linhas[0]?.map(minusculo) ?? [];
  const iNome = primeira.findIndex((c) => CABECALHO_NOME.has(c));
  if (iNome >= 0) {
    colNome = iNome;
    const iEmail = primeira.findIndex((c) => CABECALHO_EMAIL.has(c));
    colEmail = iEmail >= 0 ? iEmail : -1;
    inicio = 1;
  }

  const vistos = new Map<string, number>();
  return linhas.slice(inicio).map((celulas, i) => {
    const linha = inicio + i + 1;
    const nome = (celulas[colNome] ?? "").replace(/\s+/g, " ").trim();
    const email = colEmail >= 0 ? (celulas[colEmail] ?? "").trim().toLowerCase() : "";
    const item: LinhaAluno = { linha, nome, email };

    if (!nome) item.erro = "Nome em branco";
    else if (email && !EMAIL.test(email)) item.erro = "E-mail inválido";
    else {
      const chave = normalizeName(nome);
      const anterior = vistos.get(chave);
      if (anterior !== undefined) item.erro = `Repetido (já aparece na linha ${anterior})`;
      else vistos.set(chave, linha);
    }
    return item;
  });
}

/** Lê o arquivo como UTF-8 e, se houver caracteres inválidos (Excel antigo), como Windows-1252. */
export async function lerArquivoTexto(arquivo: File): Promise<string> {
  const bytes = await arquivo.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
