"""
Grava nas tabelas cdados_* o que os robôs coletam (CSVs do Moodle e do SIORG).

Os robôs continuam gerando CSV como sempre; esta etapa lê o CSV e atualiza o banco:
  - Moodle: cursos, notas, participantes e inscrições por turma;
  - Acadêmico: notas por disciplina e falhas de busca (o que não achou o aluno vai para
    cdados_academico_falhas, nunca para as notas), além de apelidos de nome (Moodle -> SIORG).

Cada coleta substitui os dados anteriores dos mesmos cursos/alunos (como o sync antigo fazia),
então o que saiu do Moodle ou do acadêmico some do banco na próxima coleta.
"""

import csv
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

from cdados_comum import (
    base_do_curso,
    eh_recuperacao,
    em_blocos,
    email_chave,
    limpar_nome,
    nome_chave,
    nome_civil,
    nome_para_busca,
    paginar,
    segundos_do_acesso,
    texto_normalizado,
    turma_do_curso,
)

Log = Callable[[str], None]

# Disciplina do SIORG válida e turma acadêmica válida (o resto são linhas de erro do robô).
CODIGO_VALIDO = re.compile(r"^[A-Z]{2,4}[0-9]{1,2}[A-Z]{0,2}$")
TURMA_ACAD_VALIDA = re.compile(r"^(CDADOS[0-9]*|[0-9]ES[0-9]|ESOPT)$")


def agora() -> str:
    return datetime.now(timezone.utc).isoformat()


def ler_csv(caminho: str | Path) -> list[dict]:
    """CSV dos robôs: 1ª linha = data da extração, 2ª = cabeçalho, separador ';'."""
    with open(caminho, encoding="utf-8-sig", newline="") as f:
        leitor = csv.reader(f, delimiter=";")
        next(leitor, None)
        cabecalho = next(leitor, None)
        if not cabecalho:
            return []
        return [dict(zip(cabecalho, linha)) for linha in leitor if any(c.strip() for c in linha)]


def _inserir(client, tabela: str, linhas: list[dict], conflito: str | None = None, ignorar: bool = False) -> None:
    for bloco in em_blocos(linhas):
        q = client.table(tabela)
        if conflito:
            q.upsert(bloco, on_conflict=conflito, ignore_duplicates=ignorar).execute()
        else:
            q.insert(bloco).execute()


def _mapa_alunos(client) -> tuple[dict[str, str], dict[str, str]]:
    """(nome_chave -> id, alias_chave -> id)."""
    alunos = {a["nome_chave"]: a["id"] for a in paginar(client, "cdados_alunos", "id,nome_chave")}
    aliases = {a["alias_chave"]: a["aluno_id"] for a in paginar(client, "cdados_aluno_alias", "alias_chave,aluno_id")}
    return alunos, aliases


def _mapa_emails(client) -> dict[str, str]:
    """email_chave -> id, só para e-mails que pertencem a um único aluno (cadastro ou Moodle já ligado)."""
    donos: dict[str, set[str]] = {}
    fontes = [
        ("cdados_alunos", "id,email", "id"),
        ("cdados_moodle_notas", "aluno_id,email", "aluno_id"),
        ("cdados_moodle_participantes", "aluno_id,email", "aluno_id"),
    ]
    for tabela, colunas, campo_id in fontes:
        for linha in paginar(client, tabela, colunas, lambda q, c=campo_id: q.not_.is_(c, "null"), ["email", campo_id]):
            e = email_chave(linha.get("email"))
            if e:
                donos.setdefault(e, set()).add(linha[campo_id])
    return {e: next(iter(ids)) for e, ids in donos.items() if len(ids) == 1}


def _achar(alunos: dict, aliases: dict, nome: str, emails: dict | None = None, email: str = "") -> str | None:
    """Pelo nome, por um apelido e, se nada casar, pelo e-mail (nome abreviado, sem sobrenome...)."""
    k = nome_chave(nome)
    return alunos.get(k) or aliases.get(k) or (emails or {}).get(email_chave(email) or "")


def _melhor_linha(atual: dict | None, nova: dict) -> dict:
    """Conta duplicada no Moodle (mesmo e-mail no mesmo curso): fica a linha com nota numérica maior
    ou, nos participantes, a do acesso mais recente."""
    if atual is None:
        return nova

    def peso(l: dict) -> tuple:
        nota = re.match(r"^\s*(-?\d+(?:[.,]\d+)?)", l.get("nota_raw") or "")
        seg = l.get("ultimo_acesso_seg")
        return (nota is not None, float(nota[1].replace(",", ".")) if nota else 0.0, seg is not None, -(seg or 0))

    return nova if peso(nova) > peso(atual) else atual


def _garantir_turmas(client, ids: set[str]) -> None:
    existentes = {t["id"] for t in paginar(client, "cdados_turmas", "id")}
    novas = []
    for tid in sorted(ids - existentes):
        t = turma_do_curso(f"({tid})")
        if t:
            novas.append({"id": t["id"], "periodo": t["periodo"], "numero": t["numero"]})
    _inserir(client, "cdados_turmas", novas, "id", ignorar=True)


# ---------------------------------------------------------------------------------------------
# Moodle
# ---------------------------------------------------------------------------------------------
def ingerir_moodle(
    client,
    notas: list[dict],
    participantes: list[dict],
    log: Log = print,
    com_notas: bool = True,
    com_participantes: bool = True,
) -> dict:
    """Grava a coleta do Moodle. Coletas parciais (só notas ou só participantes) não mexem na outra tabela."""
    # --- cursos ---------------------------------------------------------------------------
    nomes: dict[int, str] = {}
    for linha in [*(notas if com_notas else []), *(participantes if com_participantes else [])]:
        try:
            nomes.setdefault(int(str(linha.get("ID_Curso", "")).strip()), (linha.get("Disciplina") or "").strip())
        except ValueError:
            continue
    if not nomes:
        log("Nenhum curso encontrado nos dados do Moodle; nada a gravar.")
        return {"cursos": 0, "notas": 0, "participantes": 0, "inscricoes": 0, "sem_aluno": 0}

    # Nome do Moodle -> código da disciplina. Prefere códigos do curso (terminam em C1/C2).
    por_nome: dict[str, str] = {}
    for d in sorted(paginar(client, "cdados_disciplinas", "codigo,nome"), key=lambda d: (not re.search(r"C[12]$", d["codigo"]), d["codigo"])):
        por_nome.setdefault(texto_normalizado(d["nome"]), d["codigo"])
    for d in paginar(client, "cdados_disciplina_nomes", "nome,codigo"):
        por_nome[texto_normalizado(d["nome"])] = d["codigo"]
    # Cursos que não são disciplina (Coordenação, Tutoria...): descartados aqui. Não são gravados,
    # não criam turma nem inscrição (antes "Tutoria (2026_1)" criava uma turma 2026_1 com todos os
    # alunos das turmas 7 e 8). O robô do Moodle também já deixa de visitá-los.
    try:
        ignorados = {texto_normalizado(g["nome"]) for g in paginar(client, "cdados_cursos_ignorados", "nome")}
    except Exception:  # tabela criada pela migração cdados_tratamento_dados
        ignorados = set()
    descartados = sorted(n for n in nomes.values() if texto_normalizado(base_do_curso(n)) in ignorados)
    nomes = {i: n for i, n in nomes.items() if texto_normalizado(base_do_curso(n)) not in ignorados}
    if descartados:
        log(f"{len(descartados)} curso(s) que não são disciplina ignorados (ex.: {descartados[0]}).")
    if not nomes:
        log("Só havia cursos que não são disciplina nos dados do Moodle; nada a gravar.")
        return {"cursos": 0, "notas": 0, "participantes": 0, "inscricoes": 0, "sem_aluno": 0}

    turmas = {i: turma_do_curso(n) for i, n in nomes.items()}
    _garantir_turmas(client, {t["id"] for t in turmas.values() if t})
    cursos = [
        {
            "id_curso": i,
            "nome": n,
            "turma_id": turmas[i]["id"] if turmas[i] else None,
            "disciplina_codigo": por_nome.get(texto_normalizado(base_do_curso(n))),
            "recuperacao": eh_recuperacao(n),
            "extraido_em": agora(),
        }
        for i, n in nomes.items()
    ]
    _inserir(client, "cdados_moodle_cursos", cursos, "id_curso")
    sem_disc = [c["nome"] for c in cursos if not c["disciplina_codigo"] and not c["recuperacao"]]
    if sem_disc:
        log(f"{len(sem_disc)} curso(s) sem disciplina cadastrada (ex.: {sem_disc[0]}). Classifique em Ferramentas > Cursos do Moodle.")

    # --- substitui os dados anteriores dos cursos coletados ---------------------------------------------------
    ids = list(nomes)
    for bloco in em_blocos(ids, 50):
        if com_notas:
            client.table("cdados_moodle_notas").delete().in_("id_curso", bloco).execute()
        if com_participantes:
            client.table("cdados_moodle_participantes").delete().in_("id_curso", bloco).execute()

    alunos, aliases = _mapa_alunos(client)
    emails = _mapa_emails(client)
    duplicadas = 0

    def montar(linhas: list[dict], extra) -> list[dict]:
        nonlocal duplicadas
        saida: dict[tuple[int, str], dict] = {}
        for l in linhas:
            try:
                id_curso = int(str(l.get("ID_Curso", "")).strip())
            except ValueError:
                continue
            if id_curso not in nomes:  # curso que não é disciplina (descartado acima)
                continue
            email = (l.get("Email") or "").strip().lower()
            nome = (l.get("Nome_Aluno") or "").strip()
            if not email or "@" not in email or not nome:
                continue
            nova = {
                "id_curso": id_curso,
                "email": email,
                "nome_moodle": nome,
                "aluno_id": _achar(alunos, aliases, nome, emails, email),
                "extraido_em": agora(),
                **extra(l),
            }
            atual = saida.get((id_curso, email))
            if atual is not None:
                duplicadas += 1
            saida[(id_curso, email)] = _melhor_linha(atual, nova)
        return list(saida.values())

    notas = notas if com_notas else []
    participantes = participantes if com_participantes else []
    linhas_notas = montar(notas, lambda l: {"nota_raw": (l.get("Nota_Final") or "").strip() or None})
    linhas_part = montar(
        participantes,
        lambda l: {
            "papel": (l.get("Papel") or "").strip() or None,
            "grupos": (l.get("Grupos") or "").strip() or None,
            "ultimo_acesso_raw": (l.get("Ultimo_Acesso") or "").strip() or None,
            "ultimo_acesso_seg": segundos_do_acesso(l.get("Ultimo_Acesso")),
            "situacao": (l.get("Situacao") or "").strip() or None,
        },
    )
    _inserir(client, "cdados_moodle_notas", linhas_notas, "id_curso,email")
    _inserir(client, "cdados_moodle_participantes", linhas_part, "id_curso,email")

    # --- inscrições: aluno x turma (estudantes de cursos que são disciplina, nunca de recuperação) ----------
    insc: set[tuple[str, str]] = set()
    # Só cursos com disciplina: um curso ainda não classificado (ou de outra natureza) com "(2026_1)"
    # no nome não pode criar inscrições numa turma que não existe.
    por_id = {c["id_curso"]: c for c in cursos if c["turma_id"] and c["disciplina_codigo"] and not c["recuperacao"]}
    for l in linhas_notas:
        if l["id_curso"] in por_id and l["aluno_id"]:
            insc.add((l["aluno_id"], por_id[l["id_curso"]]["turma_id"]))
    for l in linhas_part:
        if l["id_curso"] in por_id and l["aluno_id"] and "estud" in (l.get("papel") or "").lower():
            insc.add((l["aluno_id"], por_id[l["id_curso"]]["turma_id"]))
    _inserir(client, "cdados_inscricoes", [{"aluno_id": a, "turma_id": t} for a, t in insc], "aluno_id,turma_id", ignorar=True)

    if com_notas:
        client.rpc("cdados_recalcular_notas_moodle", {"p_cursos": ids}).execute()
    # Vínculos pelo e-mail, e-mail do aluno e "(Desistente)" -> situação da inscrição.
    client.rpc("cdados_religar_alunos", {}).execute()
    if duplicadas:
        log(f"{duplicadas} linha(s) de conta duplicada no Moodle (mesmo e-mail no mesmo curso): ficou a de maior nota/acesso mais recente.")
    resumo = {
        "cursos": len(cursos),
        "notas": len(linhas_notas),
        "participantes": len(linhas_part),
        "inscricoes": len(insc),
        "sem_aluno": len({l["nome_moodle"] for l in linhas_notas if not l["aluno_id"]}),
    }
    log(
        f"Moodle gravado: {resumo['cursos']} cursos, {resumo['notas']} notas, {resumo['participantes']} participantes; "
        f"{resumo['sem_aluno']} nome(s) ainda sem vínculo com um aluno."
    )
    return resumo


# ---------------------------------------------------------------------------------------------
# Acadêmico (SIORG)
# ---------------------------------------------------------------------------------------------
def ingerir_academico(client, linhas: list[dict], job_id: str | None = None, log: Log = print) -> dict:
    if not linhas:
        log("O CSV do acadêmico está vazio; nada a gravar.")
        return {"alunos": 0, "notas": 0, "falhas": 0}

    consultados = {(l.get("Aluno (CSV)") or "").strip() for l in linhas} - {""}
    validas, falhas = [], []
    for l in linhas:
        codigo, turma = (l.get("Codigo") or "").strip(), (l.get("Turma") or "").strip()
        nome_csv = (l.get("Aluno (CSV)") or "").strip()
        if not nome_csv:
            continue
        if CODIGO_VALIDO.match(codigo) and TURMA_ACAD_VALIDA.match(turma) and (l.get("Nome (Sistema)") or "").strip():
            validas.append(l)
        else:
            motivo = (l.get("Observacoes") or "").strip() or (l.get("Situacao") or "").strip() or "sem detalhe"
            if codigo not in ("", "--"):
                motivo += f" [linha fora do padrão: código={codigo}]"
            falhas.append({"nome_csv": nome_csv, "motivo": motivo, "job_id": job_id, "criado_em": agora()})

    alunos, aliases = _mapa_alunos(client)
    novos = {}
    for l in validas:
        # Só o nome social (1ª linha), sem aspas e sem o prefixo de situação.
        nome_sis = nome_para_busca(l["Nome (Sistema)"])
        k = nome_chave(nome_sis)
        if k in {"NAO ENCONTRADO", "--"}:
            continue
        if k not in alunos:
            novos[k] = {"nome": nome_sis, "nome_chave": k}
    if novos:
        _inserir(client, "cdados_alunos", list(novos.values()), "nome_chave", ignorar=True)
        alunos, aliases = _mapa_alunos(client)
        log(f"{len(novos)} aluno(s) novo(s) cadastrado(s) a partir do nome no acadêmico.")

    registros: dict[tuple, dict] = {}
    apelidos: dict[str, dict] = {}
    for l in validas:
        nome_bruto = l["Nome (Sistema)"]
        nome_sis = limpar_nome(nome_bruto)
        aluno_id = alunos.get(nome_chave(nome_sis))
        # Nome civil na 2ª linha do SIORG vira apelido: buscas pelo nome civil caem no mesmo aluno.
        civil = nome_civil(nome_bruto)
        k_civil = nome_chave(civil) if civil else ""
        if aluno_id and k_civil and k_civil not in alunos and k_civil not in aliases:
            apelidos[k_civil] = {"alias_chave": k_civil, "alias": civil, "aluno_id": aluno_id}
        media_raw = (l.get("Media Final") or "").strip()
        media = float(media_raw.replace(",", ".")) if re.fullmatch(r"\d+([.,]\d+)?", media_raw) else None
        chave = (nome_sis, l["Codigo"].strip(), l["Turma"].strip())
        registros[chave] = {
            "aluno_id": aluno_id,
            "nome_csv": l["Aluno (CSV)"].strip(),
            "nome_sistema": nome_sis,
            "disciplina_codigo": l["Codigo"].strip(),
            "disciplina_nome": (l.get("Disciplina") or "").strip() or None,
            "turma_academica": l["Turma"].strip(),
            "media_final": media,
            "pendente": media_raw == "*",
            "situacao": (l.get("Situacao") or "").strip() or None,
            "observacoes": (l.get("Observacoes") or "").strip() or None,
            "extraido_em": agora(),
        }
        # Aprende o apelido: o nome como veio do Moodle -> o aluno encontrado no SIORG.
        k_csv = nome_chave(l["Aluno (CSV)"])
        if aluno_id and k_csv != nome_chave(nome_sis) and k_csv not in alunos and k_csv not in aliases:
            apelidos[k_csv] = {"alias_chave": k_csv, "alias": limpar_nome(l["Aluno (CSV)"]), "aluno_id": aluno_id}

    # Substitui o que havia dos alunos consultados e as falhas antigas deles.
    for bloco in em_blocos(sorted(consultados), 50):
        client.table("cdados_academico_notas").delete().in_("nome_csv", bloco).execute()
        client.table("cdados_academico_falhas").delete().in_("nome_csv", bloco).execute()
    _inserir(client, "cdados_academico_notas", list(registros.values()), "nome_sistema,disciplina_codigo,turma_academica")
    _inserir(client, "cdados_academico_falhas", falhas)
    _inserir(client, "cdados_aluno_alias", list(apelidos.values()), "alias_chave", ignorar=True)
    if apelidos:
        client.rpc("cdados_religar_alunos", {}).execute()
        log(f"{len(apelidos)} apelido(s) de nome aprendido(s) (Moodle -> acadêmico).")

    resumo = {"alunos": len(consultados), "notas": len(registros), "falhas": len(falhas)}
    log(f"Acadêmico gravado: {resumo['notas']} notas de {resumo['alunos']} aluno(s); {resumo['falhas']} falha(s) de busca.")
    return resumo
