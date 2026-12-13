"""
Importa para o Supabase os cadastros da planilha DADOS.xlsx.

Abas lidas:
  DocentesTutores              -> cdados_docentes (papel 'docente' ou 'tutor')
  Disciplinas                  -> cdados_ofertas (link do Moodle, nome abreviado, grupo do WhatsApp),
                                  cdados_oferta_docentes (docentes 1-3 e tutores 1-2) e, nas linhas
                                  "GERAL", o link do curso de recuperação FINAL (cdados_disciplinas)
  Cronograma turma <id>        -> cdados_turmas (início, nº de semanas, nome),
                                  cdados_cronograma_linhas (linhas da grade, na ordem da planilha) e
                                  cdados_cronograma_eventos (uma linha por célula preenchida)
  Lista_Eventos_DB             -> não é lida: no portal ela é a view cdados_v_lista_eventos,
                                  calculada a partir do cronograma.

Turmas que começaram juntas compartilham o cronograma (TURMAS_ESPELHO): a grade é lida só da
turma "dona" e gravada igual nas duas.

Uso:  python importar_dados.py [DADOS.xlsx] [--simular]
Requer SUPABASE_SERVICE_ROLE_KEY no .env. Pode rodar várias vezes: substitui o cronograma das
turmas lidas e a equipe das ofertas lidas.
"""

import re
import sys
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path

import openpyxl

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cdados_comum import nome_chave, texto_normalizado  # noqa: E402
from supabase_sync import get_supabase_client  # noqa: E402

SIMULAR = "--simular" in sys.argv
ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
ARQUIVO = ARGS[0] if ARGS else "DADOS.xlsx"

TIPOS = {"AS", "AA", "AV", "REC", "NP", "NF", "RC", "FE"}
# turma que espelha -> turma dona do cronograma
TURMAS_ESPELHO = {"2026_1_turma_8": "2026_1_turma_7"}
ABA_CRONOGRAMA = re.compile(r"^Cronograma turma (\d{4})_(\d)_turma(\d+)$")
DATA_RE = re.compile(r"(\d{2}/\d{2}/\d{4})")


def texto(v) -> str | None:
    if v is None:
        return None
    s = re.sub(r"\s+", " ", str(v)).strip()
    return s or None


def data_br(s: str) -> date:
    return datetime.strptime(s, "%d/%m/%Y").date()


def id_turma(periodo: str, numero: int) -> str:
    # 2025_1 e 2025_2 são as turmas 5 e 6, que no Moodle não levam o número.
    return periodo if numero <= 6 else f"{periodo}_turma_{numero}"


def moodle_id(url: str | None) -> int | None:
    m = re.search(r"course/view\.php\?id=(\d+)", url or "")
    return int(m[1]) if m else None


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


def ler_cronograma(ws) -> dict:
    """Lê a grade: cabeçalho de semanas na linha 4 (a partir de D), linhas de disciplina a partir da 6."""
    semanas: list[tuple[date, date]] = []
    for col in range(4, ws.max_column + 1):
        datas = DATA_RE.findall(str(ws.cell(4, col).value or ""))
        if len(datas) != 2:
            break
        semanas.append((data_br(datas[0]), data_br(datas[1])))
    for i, (ini, fim) in enumerate(semanas):
        if fim != ini + timedelta(days=6) or (i and ini != semanas[i - 1][1] + timedelta(days=1)):
            raise ValueError(f"{ws.title}: semana {i + 1} fora do padrão ({ini} a {fim})")

    linhas = []
    for r in range(6, ws.max_row + 1):
        nome = texto(ws.cell(r, 1).value)
        if not nome:
            break  # a legenda vem depois de uma linha em branco
        celulas = {}
        for i in range(len(semanas)):
            v = texto(ws.cell(r, 4 + i).value)
            if v:
                celulas[i] = v.upper()
        ch = texto(ws.cell(r, 3).value)
        linhas.append({"nome": nome, "ch": ch, "celulas": celulas})
    return {"nome": texto(ws["A4"].value), "semanas": semanas, "linhas": linhas}


def main() -> int:
    client = get_supabase_client()
    if client is None:
        print("[DADOS] Sem conexão. Confira SUPABASE_SERVICE_ROLE_KEY no .env.")
        return 1
    wb = openpyxl.load_workbook(ARQUIVO, data_only=True)
    print(f"[DADOS] Planilha: {ARQUIVO}{'  (SIMULAÇÃO: nada será gravado)' if SIMULAR else ''}")
    avisos: list[str] = []

    def gravar(tabela, linhas, conflito=None):
        if SIMULAR or not linhas:
            return
        for bloco in em_blocos(linhas):
            q = client.table(tabela)
            (q.upsert(bloco, on_conflict=conflito) if conflito else q.insert(bloco)).execute()

    # --- estado atual do banco --------------------------------------------------------------
    disciplinas = {d["codigo"]: d for d in paginar(client, "cdados_disciplinas", "codigo,nome,carga_horaria")}
    nome_para_codigo = {texto_normalizado(n["nome"]): n["codigo"] for n in paginar(client, "cdados_disciplina_nomes", "nome,codigo")}
    for d in disciplinas.values():
        nome_para_codigo.setdefault(texto_normalizado(d["nome"]), d["codigo"])
    turmas_banco = {t["id"] for t in paginar(client, "cdados_turmas", "id")}

    # --- 1. Docentes e tutores ----------------------------------------------------------------
    # chave: nome sem acento e sem caixa (a aba Disciplinas às vezes grafa o nome diferente)
    pessoas: dict[tuple[str, str], dict] = {}
    for nd, ed, nt, et in wb["DocentesTutores"].iter_rows(min_row=3, max_col=4, values_only=True):
        for nome, email, papel in ((nd, ed, "docente"), (nt, et, "tutor")):
            if texto(nome):
                pessoas[(nome_chave(texto(nome)), papel)] = {"nome": texto(nome), "email": texto(email), "papel": papel, "ativo": True}
    banco_pessoas = {(nome_chave(p["nome"]), p["papel"]): p for p in paginar(client, "cdados_docentes", "id,nome,papel")}
    for k, p in pessoas.items():
        if k in banco_pessoas:
            p["nome"] = banco_pessoas[k]["nome"]  # mantém a grafia já cadastrada (unique nome+papel)

    # --- 2. Disciplinas por turma (equipe e links) --------------------------------------------
    linhas_disc = [r for r in wb["Disciplinas"].iter_rows(min_row=3, max_col=24, values_only=True) if texto(r[7])]
    for r in linhas_disc:
        for i, papel in ((12, "docente"), (14, "docente"), (16, "docente"), (18, "tutor"), (20, "tutor")):
            nome = texto(r[i])
            if nome and (nome_chave(nome), papel) not in pessoas:
                pessoas[(nome_chave(nome), papel)] = {"nome": nome, "email": texto(r[i + 1]), "papel": papel, "ativo": True}
                avisos.append(f"{papel} {nome} aparece em Disciplinas mas não em DocentesTutores (cadastrado mesmo assim)")
    gravar("cdados_docentes", list(pessoas.values()), "nome,papel")
    print(f"[DADOS] Docentes: {sum(p['papel'] == 'docente' for p in pessoas.values())} · tutores: {sum(p['papel'] == 'tutor' for p in pessoas.values())}")
    ids_pessoa = {} if SIMULAR else {(nome_chave(p["nome"]), p["papel"]): p["id"] for p in paginar(client, "cdados_docentes", "id,nome,papel")}

    # --- 3. Cronogramas ------------------------------------------------------------------------
    cronogramas: dict[str, dict] = {}
    for aba in wb.sheetnames:
        m = ABA_CRONOGRAMA.match(aba)
        if m:
            cronogramas[id_turma(f"{m[1]}_{m[2]}", int(m[3]))] = ler_cronograma(wb[aba]) | {"numero": int(m[3]), "periodo": f"{m[1]}_{m[2]}"}
    numero_para_turma = {c["numero"]: t for t, c in cronogramas.items()}

    for espelho, dona in TURMAS_ESPELHO.items():
        a, b = cronogramas.get(dona), cronogramas.get(espelho)
        if a and b and ([(l["nome"], l["celulas"]) for l in a["linhas"]] != [(l["nome"], l["celulas"]) for l in b["linhas"]] or a["semanas"] != b["semanas"]):
            avisos.append(f"Cronograma de {espelho} difere do de {dona}: vale o de {dona}")

    turmas_upd, linhas_grade, eventos, ordem_oferta = [], [], [], {}
    for turma, c in cronogramas.items():
        dona = TURMAS_ESPELHO.get(turma, turma)
        base = cronogramas[dona]
        turmas_upd.append({
            "id": turma, "periodo": c["periodo"], "numero": c["numero"], "nome": c["nome"],
            "cronograma_inicio": base["semanas"][0][0].isoformat(),
            "cronograma_semanas": len(base["semanas"]),
            "cronograma_de": dona if dona != turma else None,
        })
        for pos, linha in enumerate(base["linhas"], start=1):
            codigo = nome_para_codigo.get(texto_normalizado(linha["nome"]))
            # linha sem disciplina (Aula inaugural, Fala com a Coordenação...) fica com o título
            linhas_grade.append({"turma_id": turma, "posicao": pos, "disciplina_codigo": codigo, "titulo": linha["nome"]})
            if codigo:
                ordem_oferta[(turma, codigo)] = pos
                if linha["ch"] and not disciplinas[codigo]["carga_horaria"]:
                    horas = int(re.sub(r"\D", "", linha["ch"]) or 0) or None
                    if horas:
                        disciplinas[codigo]["carga_horaria"] = horas
                        if not SIMULAR:
                            client.table("cdados_disciplinas").update({"carga_horaria": horas}).eq("codigo", codigo).execute()
            elif texto_normalizado(linha["nome"]) != "aula inaugural":
                avisos.append(f"{turma}: linha '{linha['nome'][:40]}' não é disciplina cadastrada (mantida como linha de evento)")
            for i, tipo in sorted(linha["celulas"].items()):
                if tipo not in TIPOS:
                    avisos.append(f"{turma}: '{tipo}' em '{linha['nome']}' (semana {i + 1}) não é um código conhecido (ignorado)")
                    continue
                ini, fim = base["semanas"][i]
                eventos.append({
                    "turma_id": turma, "disciplina_codigo": codigo, "titulo": None if codigo else linha["nome"],
                    "tipo": tipo, "data_inicio": ini.isoformat(), "data_fim": fim.isoformat(), "observacao": None,
                })

    # turmas espelho gravadas depois da dona (cronograma_de aponta para ela)
    turmas_upd.sort(key=lambda t: t["cronograma_de"] is not None)
    gravar("cdados_turmas", turmas_upd, "id")
    resumo = ", ".join(f"{t['id']} ({t['cronograma_semanas']} semanas)" for t in turmas_upd)
    print(f"[DADOS] Turmas com cronograma: {resumo}")

    # --- 4. Ofertas (uma por disciplina e turma) -----------------------------------------------
    ofertas: dict[tuple[str, str], dict] = {}
    equipes: dict[tuple[str, str], list[tuple[str, str, int]]] = {}
    rec_final: dict[str, str] = {}
    for r in linhas_disc:
        rotulo, codigo = texto(r[7]), texto(r[9])
        if not codigo:
            continue
        if codigo not in disciplinas:
            avisos.append(f"Disciplinas: código {codigo} ({texto(r[10])}) não está cadastrado (ignorado)")
            continue
        if rotulo == "GERAL":
            if texto(r[6]) and texto(r[6]) != "-":
                rec_final[codigo] = texto(r[6])
            continue
        m = re.match(r"^(\d{4})_(?:\d_)?turma_(\d+)$", rotulo)
        turma = numero_para_turma.get(int(m[2])) if m else (rotulo if rotulo in cronogramas else None)
        if not turma:
            avisos.append(f"Disciplinas: turma '{rotulo}' sem cronograma correspondente (linha de {codigo} ignorada)")
            continue
        url = texto(r[6]) if texto(r[6]) not in (None, "-") else None
        ofertas[(turma, codigo)] = {
            "turma_id": turma, "disciplina_codigo": codigo,
            "nome_moodle": texto(r[4]) if texto(r[4]) != "-" else None,
            "nome_abreviado": texto(r[5]) if texto(r[5]) != "-" else None,
            "moodle_url": url, "moodle_id_curso": moodle_id(url),
            "grupo_whatsapp": texto(r[23]),
        }
        equipes[(turma, codigo)] = [
            (texto(r[i]), papel, n)
            for i, papel, n in ((12, "docente", 1), (14, "docente", 2), (16, "docente", 3), (18, "tutor", 1), (20, "tutor", 2))
            if texto(r[i])
        ]
    # disciplinas que estão no cronograma mas não na aba Disciplinas
    for turma, codigo in ordem_oferta:
        if (turma, codigo) not in ofertas:
            ofertas[(turma, codigo)] = {"turma_id": turma, "disciplina_codigo": codigo}
            avisos.append(f"{turma}: {codigo} está no cronograma mas não na aba Disciplinas (sem link e sem equipe)")

    # cada lote do upsert precisa das mesmas colunas
    colunas = ["turma_id", "disciplina_codigo", "nome_moodle", "nome_abreviado", "moodle_url", "moodle_id_curso", "grupo_whatsapp"]
    gravar("cdados_ofertas", [{k: o.get(k) for k in colunas} for o in ofertas.values()], "turma_id,disciplina_codigo")
    print(f"[DADOS] Ofertas: {len(ofertas)} · links de recuperação FINAL: {len(rec_final)}")
    for codigo, url in rec_final.items():
        if not SIMULAR:
            client.table("cdados_disciplinas").update({"rec_final_url": url}).eq("codigo", codigo).execute()

    vinculos = []
    for (turma, codigo), membros in equipes.items():
        for nome, papel, n in membros:
            pid = ids_pessoa.get((nome_chave(nome), papel))
            if pid or SIMULAR:
                vinculos.append({"turma_id": turma, "disciplina_codigo": codigo, "docente_id": pid, "ordem": n})
    if not SIMULAR:
        for turma in {t for t, _ in equipes}:
            client.table("cdados_oferta_docentes").delete().eq("turma_id", turma).in_("disciplina_codigo", [c for t, c in equipes if t == turma]).execute()
    gravar("cdados_oferta_docentes", vinculos)
    print(f"[DADOS] Equipe: {len(vinculos)} vínculos docente/tutor x disciplina")

    # --- 5. Eventos do cronograma (depois das ofertas) -----------------------------------------
    if not SIMULAR:
        for t in cronogramas:
            client.table("cdados_cronograma_eventos").delete().eq("turma_id", t).execute()
            client.table("cdados_cronograma_linhas").delete().eq("turma_id", t).execute()
    gravar("cdados_cronograma_linhas", linhas_grade)
    gravar("cdados_cronograma_eventos", eventos)
    por_turma = defaultdict(int)
    for e in eventos:
        por_turma[e["turma_id"]] += 1
    print(f"[DADOS] Cronograma: {len(eventos)} células ({', '.join(f'{t}: {n}' for t, n in sorted(por_turma.items()))})")

    novas = sorted(set(cronogramas) - turmas_banco)
    if novas:
        print(f"[DADOS] Turmas novas no banco: {', '.join(novas)}")
    for a in avisos:
        print(f"[DADOS] ⚠️ {a}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
