"""Funções compartilhadas pelo importador da planilha, pela ingestão dos robôs e pelo worker."""

import re
import unicodedata
from typing import Callable

TURMA_RE = re.compile(r"^\d{4}_\d+(_turma_\d+)?$")
_TURMA_NO_NOME = re.compile(r"\((\d{4})_0?(\d+)(?:_turma_(\d+))?\)")
_RECUPERACAO = re.compile(r"-\s*recupera[cç][aã]o", re.I)


def sem_acento(t: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", t) if unicodedata.category(c) != "Mn")


# O SIORG mostra o nome social e, numa segunda linha, "Nome Civil: ..."; aspas vêm de CSV mal fechado.
_NOME_CIVIL = re.compile(r"[\r\n]|nome\s+civil\s*:", re.I)
_ASPAS = re.compile(r"[\"“”]")


def limpar_nome(nome: str) -> str:
    """Nome para gravar/exibir: só a 1ª linha (sem 'Nome Civil: ...'), sem aspas, espaços colapsados."""
    t = _NOME_CIVIL.split(str(nome), maxsplit=1)[0]
    return re.sub(r"\s+", " ", _ASPAS.sub("", t)).strip()


def nome_civil(nome: str) -> str | None:
    """'ALEX ...\\n Nome Civil: MARIA ...' -> 'MARIA ...' (None quando não há)."""
    m = re.search(r"nome\s+civil\s*:\s*(.+)", str(nome), re.I | re.S)
    return limpar_nome(m[1]) or None if m else None


def nome_chave(nome: str) -> str:
    """Mesma regra de packages/core normalizeName e de public.cdados_nome_chave."""
    t = sem_acento(limpar_nome(nome))
    t = re.sub(r"^\s*\((desistente|trancado|cancelado)\)\s*", "", t, flags=re.I)
    return re.sub(r"\s+", " ", t).strip().upper()


PREFIXO_SITUACAO = re.compile(r"^\s*\((desistente|trancado|cancelado)\)\s*", re.I)
_PREFIXO_EMAIL = re.compile(r"^(desistente|trancado|cancelado)[_.-]+", re.I)


def nome_para_busca(nome: str) -> str:
    """Nome do Moodle pronto para a busca no SIORG: sem '(Desistente)', sem aspas, espaços colapsados."""
    return PREFIXO_SITUACAO.sub("", limpar_nome(nome)).strip()


def email_chave(email: str | None) -> str | None:
    """Mesma regra de public.cdados_email_chave: minúsculo e sem o prefixo 'desistente_' do Moodle."""
    e = _PREFIXO_EMAIL.sub("", (email or "").strip().lower())
    return e or None


def texto_normalizado(t: str) -> str:
    """Para comparar nomes de disciplina: sem acento, minúsculo, sem ponto, espaços colapsados."""
    return re.sub(r"\s+", " ", sem_acento(t).replace(".", "")).strip().lower()


def turma_do_curso(nome_curso: str) -> dict | None:
    """'Nome (2025_2)' -> {'id': '2025_2', 'periodo': '2025_2', 'numero': None}; sem turma -> None."""
    m = _TURMA_NO_NOME.search(nome_curso)
    if not m:
        return None
    periodo = f"{m[1]}_{m[2]}"
    return {
        "id": periodo + (f"_turma_{m[3]}" if m[3] else ""),
        "periodo": periodo,
        "numero": int(m[3]) if m[3] else None,
    }


def eh_recuperacao(nome_curso: str) -> bool:
    return bool(_RECUPERACAO.search(nome_curso))


def base_do_curso(nome_curso: str) -> str:
    """Nome da disciplina sem '(turma)' e sem '- Recuperação'."""
    t = re.sub(r"\s*-\s*recupera[cç][aã]o\s*$", "", nome_curso, flags=re.I)
    t = re.sub(r"\s*\([^()]*\)\)?\s*$", "", t)
    return re.sub(r"\s*-\s*recupera[cç][aã]o\s*$", "", t, flags=re.I).strip()


_UNIDADES = [(r"(\d+)\s*anos?", 365 * 86400), (r"(\d+)\s*dias?", 86400), (r"(\d+)\s*horas?", 3600),
             (r"(\d+)\s*min(?:uto)?s?", 60), (r"(\d+)\s*seg(?:undo)?s?", 1)]


def segundos_do_acesso(texto: str | None) -> int | None:
    """'3 dias 4 horas' -> segundos. 'Nunca'/vazio -> None (mesma regra de core/access.ts)."""
    if not texto or re.match(r"^\s*nunca", texto, re.I):
        return None
    total, achou = 0, False
    for padrao, fator in _UNIDADES:
        m = re.search(padrao, texto, re.I)
        if m:
            total += int(m[1]) * fator
            achou = True
    return total if achou else None


def paginar(
    client, tabela: str, colunas: str, filtro: Callable | None = None, ordem: str | list[str] | None = None
) -> list[dict]:
    """Lê todas as linhas (o PostgREST limita 1000 por chamada). `ordem` precisa ser total para
    as páginas não repetirem nem pularem linhas."""
    linhas, ini = [], 0
    while True:
        q = client.table(tabela).select(colunas)
        if filtro:
            q = filtro(q)
        for coluna in ([ordem] if isinstance(ordem, str) else ordem or []):
            q = q.order(coluna)
        r = q.range(ini, ini + 999).execute()
        linhas.extend(r.data)
        if len(r.data) < 1000:
            return linhas
        ini += 1000


def em_blocos(itens: list, tamanho: int = 500):
    for i in range(0, len(itens), tamanho):
        yield itens[i : i + tamanho]
