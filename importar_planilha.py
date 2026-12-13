"""
Importa para o Supabase os cadastros que viviam na planilha de controle (ex.: 2025_2.xlsx).

Abas lidas:
  Cronograma_DB          -> cdados_cronograma_eventos, só com --cronograma (o cronograma agora é
                            editado no portal e vem de DADOS.xlsx via importar_dados.py)
  Nota_DB_Moodle         -> cdados_aluno_alias, cdados_alunos (nomes novos), cdados_inscricoes
  Notas_Turma_*          -> cdados_inscricoes (lista da turma) e situação "Desistente"
  Matricular v2.0        -> cdados_alunos.tipo, situação "Desistente"
  Disiplinas_Pagamentos  -> cdados_alunos (cidade, uf, formação, whatsapp, e-mail), só campos vazios

Uso:  python importar_planilha.py [caminho.xlsx] [--simular] [--cronograma]
Requer SUPABASE_SERVICE_ROLE_KEY no .env (ver .env.example). Pode rodar várias vezes.
"""

import re
import sys
import unicodedata
from collections import defaultdict
from datetime import date, datetime
from pathlib import Path

import openpyxl

sys.path.insert(0, str(Path(__file__).resolve().parent))
from supabase_sync import get_supabase_client  # noqa: E402

SIMULAR = "--simular" in sys.argv
ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
ARQUIVO = ARGS[0] if ARGS else "2025_2.xlsx"

UF = {
    "acre": "AC", "alagoas": "AL", "amapa": "AP", "amazonas": "AM", "bahia": "BA", "ceara": "CE",
    "distrito federal": "DF", "espirito santo": "ES", "goias": "GO", "maranhao": "MA",
    "mato grosso": "MT", "mato grosso do sul": "MS", "minas gerais": "MG", "para": "PA",
    "paraiba": "PB", "parana": "PR", "pernambuco": "PE", "piaui": "PI", "rio de janeiro": "RJ",
    "rio grande do norte": "RN", "rio grande do sul": "RS", "rondonia": "RO", "roraima": "RR",
    "santa catarina": "SC", "sao paulo": "SP", "sergipe": "SE", "tocantins": "TO",
}
TURMA_RE = re.compile(r"^\d{4}_\d+(_turma_\d+)?$")
# Textos da coluna "Nome no sistema acadêmico" que NÃO são nome de pessoa.
SEM_NOME_NO_SIORG = {"NAO ENCONTRADO", "--", "N/A", "#N/A"}


def sem_acento(t: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", t) if unicodedata.category(c) != "Mn")


from cdados_comum import nome_chave  # noqa: E402  (regra única de comparação de nomes)


def texto(v) -> str | None:
    if v is None:
        return None
    s = str(v).strip()
    return s or None


def como_data(v) -> date | None:
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    return None


def whatsapp(v) -> str | None:
    s = texto(v)
    if not s:
        return None
    digitos = re.sub(r"\D", "", s)
    return digitos or None


def paginar(client, tabela: str, colunas: str) -> list[dict]:
    linhas, ini = [], 0
    while True:
        r = client.table(tabela).select(colunas).range(ini, ini + 999).execute()
        linhas.extend(r.data)
        if len(r.data) < 1000:
            return linhas
        ini += 1000


def em_blocos(itens: list, tamanho: int = 500):
    for i in range(0, len(itens), tamanho):
        yield itens[i : i + tamanho]


def main() -> int:
    client = get_supabase_client()
    if client is None:
        print("[IMPORTAR] Sem conexão. Confira SUPABASE_SERVICE_ROLE_KEY no .env.")
        return 1
    wb = openpyxl.load_workbook(ARQUIVO, data_only=True)
    print(f"[IMPORTAR] Planilha: {ARQUIVO}{'  (SIMULAÇÃO: nada será gravado)' if SIMULAR else ''}")

    def gravar(tabela, linhas, conflito=None):
        if SIMULAR or not linhas:
            return
        for bloco in em_blocos(linhas):
            q = client.table(tabela)
            (q.upsert(bloco, on_conflict=conflito) if conflito else q.insert(bloco)).execute()

    # --- estado atual do banco --------------------------------------------------------------
    alunos = paginar(client, "cdados_alunos", "id,nome,nome_chave,email,whatsapp,cidade,uf,formacao,tipo")
    por_chave = {a["nome_chave"]: a for a in alunos}
    aliases = {a["alias_chave"]: a["aluno_id"] for a in paginar(client, "cdados_aluno_alias", "alias_chave,aluno_id")}
    turmas_banco = {t["id"] for t in paginar(client, "cdados_turmas", "id")}
    disciplinas_banco = {d["codigo"] for d in paginar(client, "cdados_disciplinas", "codigo")}

    def achar(nome: str | None) -> dict | None:
        if not nome:
            return None
        k = nome_chave(nome)
        if k in por_chave:
            return por_chave[k]
        aid = aliases.get(k)
        return next((a for a in por_chave.values() if a["id"] == aid), None) if aid else None

    def garantir_turmas(ids: set[str]) -> None:
        novas = []
        for t in sorted(ids - turmas_banco):
            m = re.match(r"^(\d{4})_(\d+)(?:_turma_(\d+))?$", t)
            if not m:
                continue
            novas.append({"id": t, "periodo": f"{m[1]}_{m[2]}", "numero": int(m[3]) if m[3] else None})
        gravar("cdados_turmas", novas, "id")
        turmas_banco.update(t["id"] for t in novas)
        if novas:
            print(f"[IMPORTAR] Turmas criadas: {', '.join(t['id'] for t in novas)}")

    # --- 1. Cronograma ---------------------------------------------------------------------
    if "Cronograma_DB" in wb.sheetnames and "--cronograma" not in sys.argv:
        print("[IMPORTAR] Cronograma_DB ignorada (o cronograma é editado no portal; use --cronograma para forçar).")
    elif "Cronograma_DB" in wb.sheetnames:
        eventos, vistos, ignorados = [], set(), 0
        for cod, origem, disc, tipo, ini, fim, obs in wb["Cronograma_DB"].iter_rows(
            min_row=2, max_col=7, values_only=True
        ):
            cod, origem, tipo = texto(cod), texto(origem), texto(tipo)
            ini, fim = como_data(ini), como_data(fim)
            if not origem or not tipo or not ini or not fim or not TURMA_RE.match(origem):
                continue
            if cod and cod not in disciplinas_banco:
                ignorados += 1
                continue
            chave = (origem, cod, tipo, ini, fim)
            if chave in vistos:
                continue
            vistos.add(chave)
            eventos.append({
                "turma_id": origem, "disciplina_codigo": cod,
                "titulo": None if cod else texto(disc), "tipo": tipo,
                "data_inicio": ini.isoformat(), "data_fim": fim.isoformat(), "observacao": texto(obs),
            })
        garantir_turmas({e["turma_id"] for e in eventos})
        if not SIMULAR:
            for t in sorted({e["turma_id"] for e in eventos}):
                client.table("cdados_cronograma_eventos").delete().eq("turma_id", t).execute()
        gravar("cdados_cronograma_eventos", eventos)
        print(f"[IMPORTAR] Cronograma: {len(eventos)} eventos ({ignorados} ignorados: disciplina fora do cadastro).")

    # --- 2. Nomes (Moodle -> acadêmico) e inscrições por turma ----------------------------------
    inscricoes: dict[tuple[str, str], str | None] = {}  # (aluno_id, turma_id) -> situação
    nome_moodle_aba = next((s for s in wb.sheetnames if s.startswith("Nota_DB_Moodle")), None)
    if nome_moodle_aba:
        pares: dict[tuple[str, str], str] = {}   # (chave moodle, chave acadêmica) -> nome moodle
        canonico: dict[str, str] = {}            # chave acadêmica -> nome acadêmico
        turma_de: set[tuple[str, str]] = set()   # (chave acadêmica, turma)
        for r in wb[nome_moodle_aba].iter_rows(min_row=3, max_col=17, values_only=True):
            nm, na, turma = texto(r[2]), texto(r[14]), texto(r[15])
            if not nm or not na:
                continue
            kn, ka = nome_chave(nm), nome_chave(na)
            if ka in SEM_NOME_NO_SIORG:  # "NAO ENCONTRADO" etc.: o acadêmico não achou esta pessoa
                continue
            canonico.setdefault(ka, na)
            if kn != ka:
                pares.setdefault((kn, ka), nm)
            if turma and TURMA_RE.match(turma):
                turma_de.add((ka, turma))

        novos = [
            {"nome": canonico[k], "nome_chave": k}
            for k in sorted(canonico) if k not in por_chave
        ]
        if novos:
            gravar("cdados_alunos", novos, "nome_chave")
            if not SIMULAR:
                alunos = paginar(client, "cdados_alunos", "id,nome,nome_chave,email,whatsapp,cidade,uf,formacao,tipo")
                por_chave = {a["nome_chave"]: a for a in alunos}
        print(f"[IMPORTAR] Alunos novos (nomes do acadêmico ainda sem cadastro): {len(novos)}")

        novos_alias = []
        for (kn, ka), nm in pares.items():
            a = por_chave.get(ka)
            if a and kn not in por_chave:
                novos_alias.append({"alias_chave": kn, "alias": nm, "aluno_id": a["id"]})
        gravar("cdados_aluno_alias", novos_alias, "alias_chave")
        aliases.update({x["alias_chave"]: x["aluno_id"] for x in novos_alias})
        print(f"[IMPORTAR] Apelidos de nome (Moodle -> acadêmico): {len(novos_alias)}")

        garantir_turmas({t for _, t in turma_de})
        for ka, turma in turma_de:
            a = por_chave.get(ka)
            if a:
                inscricoes.setdefault((a["id"], turma), None)

    # --- 3. Lista da turma e situação (Notas_Turma_*, Matricular v2.0) ------------------------------
    desistentes: set[str] = set()
    aba_turma = next((s for s in wb.sheetnames if s.startswith("Notas_Turma")), None)
    if aba_turma:
        ws = wb[aba_turma]
        turma = texto(ws["B5"].value)
        if turma and TURMA_RE.match(turma):
            garantir_turmas({turma})
            # A lista da turma é a fonte da verdade: quem ainda não tem cadastro (ex.: desistentes
            # que nunca apareceram no acadêmico) é cadastrado com o nome da planilha.
            faltam = {}
            for r in range(11, ws.max_row + 1):
                nome = texto(ws.cell(r, 3).value)
                if nome and not achar(nome):
                    faltam[nome_chave(nome)] = re.sub(r"\s+", " ", nome).strip()
            if faltam and not SIMULAR:
                gravar("cdados_alunos", [{"nome": n, "nome_chave": k} for k, n in faltam.items()], "nome_chave")
                alunos = paginar(client, "cdados_alunos", "id,nome,nome_chave,email,whatsapp,cidade,uf,formacao,tipo")
                por_chave = {a["nome_chave"]: a for a in alunos}
            if faltam:
                print(f"[IMPORTAR] {aba_turma}: {len(faltam)} alunos cadastrados a partir da lista da turma.")
            sem_cadastro = []
            for r in range(11, ws.max_row + 1):
                nome = texto(ws.cell(r, 3).value)
                if not nome:
                    continue
                a = achar(nome)
                if not a:
                    sem_cadastro.append(nome)
                    continue
                inscricoes.setdefault((a["id"], turma), None)
                if re.search(r"desistente", ws.cell(r, 9).value or "", re.I):
                    desistentes.add(a["id"])
            if sem_cadastro:
                print(f"[IMPORTAR] {aba_turma}: {len(sem_cadastro)} nomes sem cadastro (ex.: {sem_cadastro[:5]})")
            for (aid, t) in list(inscricoes):
                if t == turma and aid in desistentes:
                    inscricoes[(aid, t)] = "Desistente"

    tipos: dict[str, str] = {}
    if "Matricular v2.0" in wb.sheetnames:
        ws = wb["Matricular v2.0"]
        for r in range(8, ws.max_row + 1):
            a = achar(texto(ws.cell(r, 1).value))
            if not a:
                continue
            tipos[a["id"]] = "Servidor" if (texto(ws.cell(r, 3).value) or "").lower() == "servidor" else "Comum"

    linhas_insc = [
        {"aluno_id": aid, "turma_id": t, "situacao": s} for (aid, t), s in inscricoes.items()
    ]
    # Não rebaixa uma situação já preenchida no banco (ex.: ajustada à mão) para vazio.
    existentes = {
        (i["aluno_id"], i["turma_id"]): i["situacao"]
        for i in paginar(client, "cdados_inscricoes", "aluno_id,turma_id,situacao")
    }
    for l in linhas_insc:
        l["situacao"] = l["situacao"] or existentes.get((l["aluno_id"], l["turma_id"]))
    gravar("cdados_inscricoes", linhas_insc, "aluno_id,turma_id")
    print(f"[IMPORTAR] Inscrições aluno x turma: {len(linhas_insc)} ({sum(1 for l in linhas_insc if l['situacao'] == 'Desistente')} desistentes)")

    # --- 4. Dados cadastrais ---------------------------------------------------------------------
    cadastro: dict[str, dict] = defaultdict(dict)
    for aid, tp in tipos.items():
        cadastro[aid]["tipo"] = tp
    nao_achados = []
    if "Disiplinas_Pagamentos" in wb.sheetnames:
        ws = wb["Disiplinas_Pagamentos"]
        for r in range(6, ws.max_row + 1):
            nome = texto(ws.cell(r, 3).value)
            if not nome:
                continue
            a = achar(nome)
            if not a:
                nao_achados.append(nome)
                continue
            estado = texto(ws.cell(r, 5).value)
            dados = {
                "cidade": texto(ws.cell(r, 4).value),
                "uf": UF.get(sem_acento(estado).lower()) if estado else None,
                "formacao": texto(ws.cell(r, 6).value),
                "whatsapp": whatsapp(ws.cell(r, 9).value) or whatsapp(ws.cell(r, 10).value),
                "email": (texto(ws.cell(r, 11).value) or "").lower() or None,
            }
            cadastro[a["id"]].update({k: v for k, v in dados.items() if v and not a.get(k)})
    if nao_achados:
        print(f"[IMPORTAR] Pagamentos: {len(nao_achados)} nomes sem cadastro (ex.: {nao_achados[:5]})")

    atualizados = 0
    for aid, campos in cadastro.items():
        a = next(x for x in por_chave.values() if x["id"] == aid)
        mudar = {k: v for k, v in campos.items() if k == "tipo" and a.get("tipo") != v or (k != "tipo" and not a.get(k))}
        if mudar and not SIMULAR:
            client.table("cdados_alunos").update(mudar).eq("id", aid).execute()
        atualizados += bool(mudar)
    print(f"[IMPORTAR] Cadastros de alunos atualizados: {atualizados}")
    print("[IMPORTAR] Concluído." if not SIMULAR else "[IMPORTAR] Simulação concluída.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
