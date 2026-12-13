"""
Robô local do Portal CDADOS.

A web não consegue rodar o Playwright nem guardar as senhas do Moodle/SIORG, então a coleta roda
aqui, no computador que tem as credenciais. A web cria um pedido em cdados_jobs; este programa:

  1. pega o pedido mais antigo com status 'pendente' (uma coleta por vez);
  2. roda os robôs que já existiam (Moodle e SIORG), repassando progresso e logs para o banco;
  3. grava o resultado nas tabelas cdados_* (ingestao.py);
  4. envia ao Google Sheets quando pedido (a planilha de controle continua recebendo os dados);
  5. fecha o pedido como 'concluido', 'erro' ou 'cancelado' (a web pode cancelar a qualquer momento).

Uso:  python worker.py        (deixe a janela aberta enquanto quiser coletar pela web)
Requer SUPABASE_SERVICE_ROLE_KEY, MOODLE_* e SIORG_* no .env.
"""

import contextlib
import csv
import hashlib
import io
import json
import os
import platform
import queue
import re
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))

import config  # noqa: E402  (carrega o .env para os.environ)
import ingestao  # noqa: E402
from cdados_comum import TURMA_RE, em_blocos, email_chave, nome_chave, nome_para_busca, paginar  # noqa: E402
from supabase_sync import get_supabase_client  # noqa: E402

SCRIPTS_MOODLE = {
    "completo": BASE / "Moodle" / "playwright_robo_moodle_mesclado.py",
    "notas": BASE / "Moodle" / "playwright_robo_moodle_notas.py",
    "participantes": BASE / "Moodle" / "playwright_robo_moodle_participantes.py",
}
SCRIPT_ACADEMICO = BASE / "Acadêmico" / "playwright_robo_academico_notas.py"
SCRIPT_SIMULADO = BASE / "robo_simulado.py"
PASTA_ACADEMICO_CSV = BASE / "Acadêmico" / "CSVs"
PASTA_MOODLE_CSV = BASE / "Moodle" / "CSVs"
ARQUIVO_ESTADO_ACADEMICO = BASE / "Acadêmico" / "state_academico.json"

# CSVs que a web pode escolher para enviar ao Sheets: aba -> (pasta, padrão do nome)
CSVS_SHEETS = {
    "moodle": (PASTA_MOODLE_CSV, "notas_extraidas_*.csv"),
    "participantes": (PASTA_MOODLE_CSV, "participantes_extraidos_*.csv"),
    "academico": (PASTA_ACADEMICO_CSV, "Extracao_Geral_SIORG_*.csv"),
}
ABAS_SHEETS = {
    "moodle": config.SHEET_NAME_MOODLE,
    "participantes": config.SHEET_NAME_PARTICIPANTES,
    "academico": config.SHEET_NAME_ACADEMICO,
}

INTERVALO_FILA = 3          # s entre consultas à fila
INTERVALO_BATIMENTO = 10    # s entre sinais de vida
INTERVALO_CANCELAMENTO = 3  # s entre checagens de cancelamento
INTERVALO_PROGRESSO = 1.5   # s mínimo entre atualizações de progresso
ESPERA_RESPOSTA = 1800      # s que o robô espera uma resposta da web (ex.: retomar?)
LIMITE_TEXTO = 500
LIMITE_FILTRO = 8000        # filtros de cursos/alunos podem ter várias linhas

RE_BARRA = re.compile(r"^(.*?)\s*\[.*?\]\s+(\d+)%")
RE_CSVS_MOODLE = re.compile(r"CSVs_GERADOS:\s*(.+?)\s+-e-\s+(.+)$")
RE_CSV_UNICO = re.compile(r"CSV_GERADO:\s*(.+)$")
RE_CSV_ACADEMICO = re.compile(r"Planilha salva em:\s*(.+)$")
RE_PROCESSANDO = re.compile(r"Processando:\s*(.+)")
RE_EXTRAINDO = re.compile(r"Extraindo(?: Participantes)?:\s*(.+?)\s*\(ID:")


class Cancelado(Exception):
    pass


def agora() -> str:
    return datetime.now(timezone.utc).isoformat()


def aviso(msg: str) -> None:
    print(f"[{datetime.now():%H:%M:%S}] {msg}", flush=True)


def texto_param(params: dict, chave: str, padrao: str = "", limite: int = LIMITE_TEXTO) -> str:
    valor = str(params.get(chave) or padrao)
    valor = re.sub(r"[\x00-\x1f\x7f]", " ", valor).strip()
    if len(valor) > limite:
        raise ValueError(f"O campo '{chave}' passa de {limite} caracteres.")
    return valor


def lista_param(params: dict, chave: str, maximo: int = 2000) -> list[str]:
    valor = params.get(chave) or []
    if not isinstance(valor, list):
        raise ValueError(f"'{chave}' deve ser uma lista.")
    itens = [re.sub(r"[\x00-\x1f;]", " ", str(v)).strip() for v in valor]
    itens = [i for i in itens if i]
    if len(itens) > maximo:
        raise ValueError(f"'{chave}' tem itens demais (máximo {maximo}).")
    return itens


def credenciais_ok(servico: str) -> bool:
    """Evita que o robô fique parado em input() pedindo usuário/senha."""
    prefixo = servico.upper()
    if os.getenv(f"{prefixo}_USUARIO") and os.getenv(f"{prefixo}_SENHA"):
        return True
    try:
        cfg = json.loads((BASE / "credenciais.json").read_text(encoding="utf-8")).get(servico.lower(), {})
        return bool(str(cfg.get("usuario", "")).strip() and str(cfg.get("senha", "")).strip())
    except (OSError, ValueError):
        return False


def nivel_da_linha(linha: str, em_traceback: bool = False) -> str:
    """Mesmas cores do log da central antiga: erro, falha, ok, aviso, info."""
    if em_traceback or "[ERRO]" in linha or "ERROR" in linha.upper() or "❌" in linha:
        return "erro"
    if "⛔" in linha:
        return "falha"
    if "[OK]" in linha or "✅" in linha:
        return "ok"
    if "[AVISO]" in linha or "⚠️" in linha:
        return "aviso"
    return "info"


class SaidaParaLog(io.TextIOBase):
    """Recebe o que um módulo imprime (print) e transforma em linhas do log."""

    def __init__(self, execucao: "Execucao"):
        self.execucao = execucao
        self.resto = ""

    def write(self, texto: str) -> int:
        self.resto += texto
        while "\n" in self.resto:
            linha, self.resto = self.resto.split("\n", 1)
            if linha.strip():
                self.execucao.log(linha.strip(), nivel_da_linha(linha))
        return len(texto)

    def flush(self) -> None:
        pass


def listar_arquivos() -> dict:
    """Nomes dos CSVs recentes de cada tipo, para a web escolher o que enviar ao Sheets."""
    saida = {}
    for aba, (pasta, padrao) in CSVS_SHEETS.items():
        arquivos = sorted(pasta.glob(padrao), key=lambda p: p.stat().st_mtime, reverse=True)[:30] if pasta.exists() else []
        saida[aba] = [f"{pasta.name}/{a.name}" for a in arquivos]
    return saida


class Execucao:
    """Uma coleta em andamento: logs, progresso, cancelamento e as etapas."""

    def __init__(self, client, job: dict):
        self.client = client
        self.job = job
        self.id = job["id"]
        self.params = job.get("params") or {}
        self.simular = bool(self.params.get("simular"))
        self.modo = "1" if self.params.get("modo") == "visivel" else "2"
        self.resultado: dict = {}
        self.progresso = 0.0
        self.buffer: list[dict] = []
        self.ultimo_flush = time.time()
        self.ultimo_progresso = 0.0
        self.ultima_checagem = time.time()
        self.em_traceback = False
        self.contexto = ""

    # ---- banco ---------------------------------------------------------------------------
    def log(self, mensagem: str, nivel: str = "info") -> None:
        self.buffer.append(
            {"job_id": self.id, "nivel": nivel, "mensagem": mensagem[:2000], "contexto": self.contexto or None}
        )
        print(f"   [{nivel}] {mensagem}", flush=True)
        if len(self.buffer) >= 25 or time.time() - self.ultimo_flush > 1:
            self.flush()

    def flush(self) -> None:
        if self.buffer:
            try:
                self.client.table("cdados_job_logs").insert(self.buffer).execute()
            except Exception as e:  # nunca derruba a coleta por falha de log
                aviso(f"Falha ao gravar logs: {e}")
            self.buffer = []
        self.ultimo_flush = time.time()

    def atualizar(self, progresso: float | None = None, etapa: str | None = None, forcar: bool = False) -> None:
        if progresso is not None:
            self.progresso = max(self.progresso, min(1.0, progresso))
        if etapa is not None:
            self.resultado["etapa"] = etapa
        if not forcar and time.time() - self.ultimo_progresso < INTERVALO_PROGRESSO:
            return
        self.ultimo_progresso = time.time()
        try:
            self.client.table("cdados_jobs").update(
                {"progresso": round(self.progresso, 4), "resultado": self.resultado}
            ).eq("id", self.id).execute()
        except Exception as e:
            aviso(f"Falha ao atualizar progresso: {e}")

    def situacao(self) -> dict:
        try:
            r = self.client.table("cdados_jobs").select("status,params").eq("id", self.id).execute().data
            return r[0] if r else {}
        except Exception:
            return {}

    def cancelado(self) -> bool:
        return self.situacao().get("status") == "cancelado"

    def parar_se_pedido(self, momento: str) -> None:
        """Entre etapas: se a web pediu para interromper, para aqui (sem cortar uma gravação no meio)."""
        if self.cancelado():
            self.log(f"Interrupção pedida pela web: parando {momento}.", "aviso")
            raise Cancelado()

    # ---- processos -------------------------------------------------------------------------------
    def rodar_script(self, script: Path, args: list[str], ini: float, fim: float, rotulo: str) -> tuple[int, dict]:
        """Roda um robô e repassa a saída. Devolve (código de saída, informações lidas das linhas)."""
        if not script.exists():
            raise FileNotFoundError(f"Script não encontrado: {script}")
        env = os.environ.copy()
        env.update({"PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1", "CDADOS_WORKER": "1"})
        self.contexto = ""
        self.log(f"▶ Iniciando: {rotulo}", "info")
        proc = subprocess.Popen(
            [sys.executable, "-u", str(script), *args],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
            text=True, encoding="utf-8", errors="replace", env=env, cwd=str(BASE),
        )
        fila: queue.Queue = queue.Queue()

        def ler() -> None:
            for linha in proc.stdout:  # type: ignore[union-attr]
                fila.put(linha)
            fila.put(None)

        threading.Thread(target=ler, daemon=True).start()
        achados: dict = {}

        while True:
            try:
                linha = fila.get(timeout=1)
            except queue.Empty:
                linha = ""
            if linha is None:
                break
            if linha:
                self.tratar_linha(linha.rstrip(), ini, fim, achados)
            if time.time() - self.ultima_checagem >= INTERVALO_CANCELAMENTO:
                self.ultima_checagem = time.time()
                if self.cancelado():
                    self.matar(proc)
                    raise Cancelado()
            self.atualizar()
        proc.wait()
        self.contexto = ""
        return proc.returncode, achados

    def tratar_linha(self, linha: str, ini: float, fim: float, achados: dict) -> None:
        barra = RE_BARRA.match(linha)
        if barra:  # "Curso 3/12 [███---] 25%": vira progresso, não vai para o log
            etapa = re.sub(r"^[^\wÀ-ÿ]+", "", barra.group(1)).strip()
            self.atualizar(ini + (fim - ini) * int(barra.group(2)) / 100, etapa or None)
            if "Aluno" in barra.group(1) or "Curso" in barra.group(1):
                self.contexto = ""  # novo item: o nome vem na linha "Processando:"/"Extraindo:"
            return
        if not linha.strip() or set(linha.strip()) <= {"=", "-"}:
            return
        for padrao, chave in ((RE_CSVS_MOODLE, "moodle"), (RE_CSV_UNICO, "csv"), (RE_CSV_ACADEMICO, "academico")):
            m = padrao.search(linha)
            if m:
                achados[chave] = [g.strip() for g in m.groups()]
        # Contexto do bloco (aluno ou curso) para os filtros do log
        m = RE_PROCESSANDO.search(linha) or RE_EXTRAINDO.search(linha)
        if m:
            self.contexto = m.group(1).strip().lower()
        elif any(t in linha for t in ("AUTOMACAO FINALIZADA", "FINALIZADA COM SUCESSO", "Iniciando instancia")):
            self.contexto = ""
        if "Traceback" in linha:
            self.em_traceback = True
        self.log(linha, nivel_da_linha(linha, self.em_traceback))

    @staticmethod
    def matar(proc: subprocess.Popen) -> None:
        """Encerra o robô e o navegador que ele abriu."""
        if platform.system() == "Windows":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], capture_output=True)
        else:
            proc.kill()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            pass

    # ---- Moodle ---------------------------------------------------------------------------------
    def args_simulado(self, tipo: str) -> list[str]:
        try:
            atraso = min(5.0, max(0.1, float(self.params.get("atraso_simulado", 0.6))))
        except (TypeError, ValueError):
            atraso = 0.6
        return ["--tipo", tipo, "--atraso", str(atraso)]

    def extrair_moodle(self) -> str:
        extrair = texto_param(self.params, "extrair", "completo")
        if extrair not in SCRIPTS_MOODLE:
            raise ValueError("extrair deve ser completo, notas ou participantes.")
        return extrair

    def etapa_moodle(self, ini: float, fim: float) -> list[str]:
        """Coleta o Moodle e grava no banco. Devolve [csv de notas] (vazio se não houver)."""
        extrair = self.extrair_moodle()
        if self.simular:
            self.rodar_script(SCRIPT_SIMULADO, self.args_simulado("moodle"), ini, fim, f"Moodle {extrair} (simulado)")
            self.log("Modo de teste: nada foi gravado no banco.")
            return []
        if not credenciais_ok("moodle"):
            raise RuntimeError("Credenciais do Moodle ausentes: preencha MOODLE_USUARIO e MOODLE_SENHA no .env.")
        filtro_modo = texto_param(self.params, "filtro_modo", "1")
        if filtro_modo not in {"1", "2", "3"}:
            raise ValueError("filtro_modo inválido (use 1, 2 ou 3).")
        filtro = texto_param(self.params, "filtro", limite=LIMITE_FILTRO)
        args = ["--modo", self.modo, f"--filtro-modo={filtro_modo}", f"--filtro={filtro}"]
        rotulo = f"Moodle {extrair} (filtro: {filtro[:80] or 'todos os cursos'})"
        try:
            _, achados = self.rodar_script(SCRIPTS_MOODLE[extrair], args, ini, fim, rotulo)
        except Cancelado:
            self.log("Coleta do Moodle cancelada. Os arquivos parciais não são gravados no banco.", "aviso")
            raise
        self.parar_se_pedido("antes de gravar o Moodle no banco")

        if extrair == "completo":
            csvs = achados.get("moodle")
            if not csvs:
                raise RuntimeError("O robô do Moodle terminou sem gerar os CSVs. Veja o log acima.")
            notas, part = ingestao.ler_csv(csvs[0]), ingestao.ler_csv(csvs[1])
            arquivos = [csvs[0], csvs[1]]
        else:
            csv_unico = (achados.get("csv") or [None])[0]
            if not csv_unico:
                raise RuntimeError("O robô do Moodle terminou sem gerar o CSV. Veja o log acima.")
            dados = ingestao.ler_csv(csv_unico)
            notas, part = (dados, []) if extrair == "notas" else ([], dados)
            arquivos = [csv_unico]
        self.resultado["moodle"] = ingestao.ingerir_moodle(
            self.client, notas, part, self.log, com_notas=extrair != "participantes",
            com_participantes=extrair != "notas",
        )
        self.resultado["arquivos_moodle"] = arquivos
        return arquivos if extrair != "participantes" else []

    # ---- Acadêmico ------------------------------------------------------------------------------
    def alunos_da_origem(self) -> list[tuple[str, str]]:
        origem = texto_param(self.params, "origem", "turma")
        c = self.client
        if origem == "turma":
            turma = texto_param(self.params, "turma")
            if not TURMA_RE.match(turma):
                raise ValueError("Informe uma turma válida (ex.: 2025_2).")
            ids = [i["aluno_id"] for i in paginar(c, "cdados_inscricoes", "aluno_id", lambda q: q.eq("turma_id", turma), "aluno_id")]
            alunos = []
            for bloco in em_blocos(ids, 100):
                alunos += [(a["nome"], a.get("email") or "") for a in paginar(c, "cdados_alunos", "nome,email", lambda q: q.in_("id", bloco), "id")]
            return alunos
        if origem == "pendentes":
            return [(p["nome"], p.get("email") or "") for p in paginar(c, "cdados_v_pendentes_academico", "nome,email", None, "nome")]
        if origem == "todos":
            return [(n["nome_moodle"], n["email"]) for n in paginar(c, "cdados_moodle_notas", "nome_moodle,email", None, ["id_curso", "email"])]
        if origem == "cursos":
            nomes_cursos = lista_param(self.params, "cursos")
            if not nomes_cursos:
                raise ValueError("Escolha ao menos um curso.")
            ids = []
            for bloco in em_blocos(nomes_cursos, 50):
                ids += [x["id_curso"] for x in paginar(c, "cdados_moodle_cursos", "id_curso", lambda q: q.in_("nome", bloco), "id_curso")]
            alunos = []
            for bloco in em_blocos(ids, 50):
                alunos += [(n["nome_moodle"], n["email"]) for n in paginar(c, "cdados_moodle_notas", "nome_moodle,email", lambda q: q.in_("id_curso", bloco), ["id_curso", "email"])]
            return alunos
        if origem in ("nomes", "alunos"):
            return [(n, "") for n in lista_param(self.params, "nomes" if origem == "nomes" else "alunos")]
        raise ValueError("origem inválida (use turma, pendentes, todos, cursos, alunos ou nomes).")

    def entrada_academico(self, csv_moodle: str | None) -> Path:
        """CSV de alunos no formato que o robô do SIORG lê (2 linhas de cabeçalho, nome na 3ª coluna)."""
        if csv_moodle:
            return Path(csv_moodle)
        # Busca pelo nome do SIORG quando o nome do Moodle já tem apelido cadastrado ("Sandro A."),
        # sem o prefixo "(Desistente)" e sem repetir o mesmo aluno com grafias diferentes.
        nomes = {a["id"]: a["nome"] for a in paginar(self.client, "cdados_alunos", "id,nome", None, "id")}
        apelidos = {
            a["alias_chave"]: nomes.get(a["aluno_id"])
            for a in paginar(self.client, "cdados_aluno_alias", "alias_chave,aluno_id", None, "alias_chave")
        }
        vistos: dict[str, tuple[str, str]] = {}
        for nome, email in self.alunos_da_origem():
            nome = nome_para_busca(nome or "")
            if not nome:
                continue
            nome = apelidos.get(nome_chave(nome)) or nome
            vistos.setdefault(nome_chave(nome), (nome, email_chave(email) or ""))
        alunos = sorted(vistos.values())
        if not alunos:
            raise RuntimeError("Nenhum aluno encontrado para buscar no acadêmico.")
        # Nome do arquivo = hash da lista: a mesma lista retoma de onde parou (estado do robô).
        selo = hashlib.sha1("|".join(n for n, _ in alunos).encode()).hexdigest()[:10]
        PASTA_ACADEMICO_CSV.mkdir(parents=True, exist_ok=True)
        caminho = PASTA_ACADEMICO_CSV / f"entrada_{selo}.csv"
        with open(caminho, "w", encoding="utf-8-sig", newline="") as f:
            f.write("Curso;ID;Nome;Email\r\n;;;\r\n")
            for i, (nome, email) in enumerate(alunos):
                f.write(f"Coleta CDADOS;;{nome};{email or f'sem-email-{i}@cdados.local'}\r\n")
        self.log(f"{len(alunos)} aluno(s) serão buscados no acadêmico.")
        return caminho

    def estado_retomada(self, entrada: Path) -> dict | None:
        """Extração incompleta anterior com esta mesma lista (arquivo de estado do robô do SIORG)."""
        if self.simular:
            if self.params.get("simular_retomada"):
                return {"processados": 40, "total": 126, "ultimo": "Aluno de Teste 40", "percentual": 31}
            return None
        try:
            estado = json.loads(ARQUIVO_ESTADO_ACADEMICO.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        if estado.get("csv_entrada") != str(entrada) or estado.get("filtro_modo") != "1" or (estado.get("termo") or ""):
            return None
        feitos = estado.get("processed_students", [])
        total = estado.get("total_students") or len(feitos) + 1
        return {
            "processados": len(feitos),
            "total": total,
            "ultimo": feitos[-1] if feitos else "Nenhum",
            "percentual": int(len(feitos) / total * 100) if total else 0,
        }

    def perguntar_retomada(self, estado: dict) -> bool:
        """Pausa a coleta e espera a web responder 'continuar de onde parou?'. True = retomar."""
        self.resultado["pergunta"] = {"tipo": "retomar", **estado}
        # Só passa a 'aguardando' se ainda estiver executando: não desfaz uma interrupção já pedida.
        mudou = (
            self.client.table("cdados_jobs").update({"status": "aguardando", "resultado": self.resultado})
            .eq("id", self.id).eq("status", "executando").execute().data
        )
        if not mudou:
            raise Cancelado()
        self.log(
            f"Há uma extração incompleta desta lista: {estado['processados']} de {estado['total']} "
            f"({estado['percentual']}%), último: {estado['ultimo']}. Aguardando sua resposta na web…", "aviso",
        )
        self.flush()
        limite = time.time() + ESPERA_RESPOSTA
        while True:
            time.sleep(2)
            atual = self.situacao()
            if atual.get("status") == "cancelado":
                raise Cancelado()
            if atual.get("status") == "executando":
                self.params = atual.get("params") or self.params
                break
            if time.time() > limite:
                raise RuntimeError("Ninguém respondeu se a extração deveria continuar; coleta encerrada.")
        self.resultado.pop("pergunta", None)
        self.atualizar(forcar=True)
        retomar = self.params.get("retomar") == "sim"
        self.log("Continuando de onde parou." if retomar else "Recomeçando do zero (progresso anterior descartado).")
        return retomar

    def etapa_academico(self, ini: float, fim: float, csv_moodle: str | None = None) -> None:
        if self.simular:
            if self.params.get("simular_retomada"):
                self.perguntar_retomada(self.estado_retomada(Path("simulado")) or {})
            self.rodar_script(SCRIPT_SIMULADO, self.args_simulado("academico"), ini, fim, "Acadêmico (simulado)")
            self.log("Modo de teste: nada foi gravado no banco.")
            return
        if not credenciais_ok("siorg"):
            raise RuntimeError("Credenciais do SIORG ausentes: preencha SIORG_USUARIO e SIORG_SENHA no .env.")
        entrada = self.entrada_academico(csv_moodle)
        escolha = texto_param(self.params, "retomar", "perguntar")
        if self.params.get("ignorar_estado"):
            escolha = "nao"
        retomar = escolha == "sim"
        estado = None if csv_moodle else self.estado_retomada(entrada)
        if estado and escolha == "perguntar":
            retomar = self.perguntar_retomada(estado)
        elif estado:
            self.log(f"Extração incompleta encontrada ({estado['processados']}/{estado['total']}): "
                     f"{'continuando' if retomar else 'recomeçando do zero'}.")

        self.parar_se_pedido("antes de abrir o acadêmico")
        args = ["--modo", self.modo, f"--csv-entrada={entrada}", "--filtro-modo=1"]
        if not retomar:
            args.append("--ignorar-estado")
        inicio = time.time()
        cancelou = False
        try:
            _, achados = self.rodar_script(SCRIPT_ACADEMICO, args, ini, fim, "Acadêmico (SIORG)")
        except Cancelado:
            cancelou, achados = True, {}
            self.log("Coleta do acadêmico cancelada. O que já foi coletado será gravado.", "aviso")
        # Mesmo cancelada ou com erro, grava o que o robô já escreveu no CSV.
        csv_saida = (achados.get("academico") or [None])[0]
        if not csv_saida:
            recentes = [p for p in PASTA_ACADEMICO_CSV.glob("Extracao_Geral_SIORG_*.csv") if p.stat().st_mtime >= inicio - 5]
            csv_saida = str(max(recentes, key=lambda p: p.stat().st_mtime)) if recentes else None
        if csv_saida and Path(csv_saida).exists():
            self.resultado["academico"] = ingestao.ingerir_academico(self.client, ingestao.ler_csv(csv_saida), self.id, self.log)
            self.resultado["arquivo_academico"] = csv_saida
        else:
            self.log("O robô do acadêmico não gerou CSV; nada a gravar.", "aviso")
        if cancelou:
            raise Cancelado()

    # ---- Google Sheets --------------------------------------------------------------------------
    def csv_do_banco(self, tabela: str) -> tuple[Path, int]:
        """Gera, a partir do banco, o CSV no formato que o Apps Script (e o robô antigo) usam."""
        c = self.client
        if tabela == "moodle":
            cursos = {x["id_curso"]: x["nome"] for x in paginar(c, "cdados_moodle_cursos", "id_curso,nome", None, "id_curso")}
            cab = ["Disciplina", "ID_Curso", "Nome_Aluno", "Email", "Nota_Final"]
            linhas = [
                [cursos.get(n["id_curso"], ""), n["id_curso"], n["nome_moodle"], n["email"], n["nota_raw"] or ""]
                for n in paginar(c, "cdados_moodle_notas", "id_curso,email,nome_moodle,nota_raw", None, ["id_curso", "email"])
            ]
        elif tabela == "participantes":
            cursos = {x["id_curso"]: x["nome"] for x in paginar(c, "cdados_moodle_cursos", "id_curso,nome", None, "id_curso")}
            cab = ["Disciplina", "ID_Curso", "Nome_Aluno", "Email", "Papel", "Grupos", "Ultimo_Acesso", "Situacao"]
            linhas = [
                [cursos.get(p["id_curso"], ""), p["id_curso"], p["nome_moodle"], p["email"], p["papel"] or "",
                 p["grupos"] or "", p["ultimo_acesso_raw"] or "", p["situacao"] or ""]
                for p in paginar(c, "cdados_moodle_participantes", "id_curso,email,nome_moodle,papel,grupos,ultimo_acesso_raw,situacao", None, ["id_curso", "email"])
            ]
        elif tabela == "academico":
            cab = ["Aluno (CSV)", "Nome (Sistema)", "Codigo", "Disciplina", "Turma", "Media Final", "Situacao", "Observacoes"]

            def media(a: dict) -> str:
                if a["media_final"] is not None:
                    return str(a["media_final"]).replace(".", ",")
                return "*" if a["pendente"] else ""

            linhas = [
                [a["nome_csv"], a["nome_sistema"], a["disciplina_codigo"] or "", a["disciplina_nome"] or "",
                 a["turma_academica"] or "", media(a), a["situacao"] or "", a["observacoes"] or ""]
                for a in paginar(c, "cdados_academico_notas", "id,nome_csv,nome_sistema,disciplina_codigo,disciplina_nome,turma_academica,media_final,pendente,situacao,observacoes", None, "id")
            ]
        else:
            raise ValueError(f"tabela desconhecida: {tabela}")
        pasta = BASE / "CSVs"
        pasta.mkdir(exist_ok=True)
        caminho = pasta / f"temp_banco_{tabela}_{datetime.now():%Y%m%d_%H%M%S}.csv"
        with open(caminho, "w", encoding="utf-8-sig", newline="") as f:
            w = csv.writer(f, delimiter=";")
            w.writerow([datetime.now().strftime("%d/%m/%Y %H:%M:%S")])
            w.writerow(cab)
            w.writerows(linhas)
        return caminho, len(linhas)

    def enviar_csv_sheets(self, caminho: Path, aba: str) -> bool:
        if self.simular:
            self.log(f"Modo de teste: '{caminho.name}' → aba '{aba}' NÃO foi enviado ao Google Sheets.")
            return True
        from upload_to_sheets import upload_csv_to_sheet

        with contextlib.redirect_stdout(SaidaParaLog(self)):
            return bool(upload_csv_to_sheet(caminho, aba))

    def etapa_sheets(self, tabelas: list[str] | None = None) -> None:
        """Envia ao Google Sheets: dados do banco (moodle/participantes/academico) ou um CSV existente."""
        origem = texto_param(self.params, "origem", "banco")
        enviados, falhas = 0, 0
        self.log("☁ Enviando para o Google Sheets…" if not self.simular else "☁ Envio ao Sheets (teste, sem enviar)…")
        if origem == "csv" and tabelas is None:
            aba_chave = texto_param(self.params, "aba")
            if aba_chave not in ABAS_SHEETS:
                raise ValueError("aba inválida (moodle, participantes ou academico).")
            pasta, padrao = CSVS_SHEETS[aba_chave]
            nome = Path(texto_param(self.params, "csv")).name
            caminho = (pasta / nome).resolve()
            if caminho.parent != pasta.resolve() or not caminho.match(padrao) or not caminho.exists():
                raise ValueError("Arquivo CSV não encontrado entre os gerados pelos robôs.")
            ok = self.enviar_csv_sheets(caminho, ABAS_SHEETS[aba_chave])
            enviados, falhas = int(ok), int(not ok)
        else:
            alvo = tabelas or lista_param(self.params, "tabelas")
            if not alvo or any(t not in ABAS_SHEETS for t in alvo):
                raise ValueError("Escolha ao menos uma tabela válida (moodle, participantes, academico).")
            for i, tabela in enumerate(alvo, start=1):
                self.parar_se_pedido(f"antes de enviar '{ABAS_SHEETS[tabela]}' ao Google Sheets")
                self.atualizar(0.1 + 0.85 * (i - 1) / len(alvo), f"Sheets: {ABAS_SHEETS[tabela]}", forcar=True)
                self.log(f"Lendo '{tabela}' do banco…")
                caminho, n = self.csv_do_banco(tabela)
                self.log(f"{n} registros → aba '{ABAS_SHEETS[tabela]}'.")
                try:
                    ok = n == 0 or self.enviar_csv_sheets(caminho, ABAS_SHEETS[tabela])
                finally:
                    with contextlib.suppress(OSError):
                        caminho.unlink()
                enviados, falhas = enviados + int(ok), falhas + int(not ok)
        anterior = self.resultado.get("sheets", {"enviados": 0, "falhas": 0})
        self.resultado["sheets"] = {
            "enviados": anterior["enviados"] + enviados,
            "falhas": anterior["falhas"] + falhas,
        }
        if falhas:
            raise RuntimeError(f"{falhas} envio(s) ao Google Sheets falharam. Veja o log.")

    # ---- ciclo do pedido ----------------------------------------------------------------------
    def rodar(self) -> None:
        tipo = self.job["tipo"]
        enviar = bool(self.params.get("enviar_sheets"))
        self.log(f"Pedido {tipo}{' (modo de teste)' if self.simular else ''} iniciado.")
        if tipo == "moodle":
            self.etapa_moodle(0.0, 0.9 if enviar else 0.95)
            if enviar:
                extrair = self.extrair_moodle()
                self.etapa_sheets(["moodle", "participantes"] if extrair == "completo" else [extrair])
        elif tipo == "academico":
            self.etapa_academico(0.0, 0.9 if enviar else 0.95)
            if enviar:
                self.etapa_sheets(["academico"])
        elif tipo == "pipeline":
            if self.extrair_moodle() == "participantes":
                raise ValueError("O fluxo Moodle → Acadêmico precisa das notas (extrair: completo ou notas).")
            csvs = self.etapa_moodle(0.0, 0.45)
            if enviar:
                extrair = self.extrair_moodle()
                self.etapa_sheets(["moodle", "participantes"] if extrair == "completo" else [extrair])
            self.atualizar(0.45, "Moodle gravado; iniciando o acadêmico", forcar=True)
            self.etapa_academico(0.45, 0.9 if enviar else 0.95, csv_moodle=csvs[0] if csvs else None)
            if enviar:
                self.etapa_sheets(["academico"])
        elif tipo == "sheets":
            self.etapa_sheets()
        else:
            raise ValueError(f"Tipo de pedido desconhecido: {tipo}")


def executar(client, job: dict) -> None:
    execucao = Execucao(client, job)
    status, erro = "concluido", None
    try:
        execucao.rodar()
    except Cancelado:
        status = "cancelado"
    except Exception as e:  # noqa: BLE001
        status, erro = "erro", str(e)
        execucao.log(f"Falha: {e}", "erro")
    execucao.contexto = ""
    # A interrupção pode ter chegado durante uma etapa que não é cortada no meio (gravação/envio):
    # mantém 'cancelado' em vez de sobrescrever com 'concluido' ou 'erro'.
    if status != "cancelado" and execucao.cancelado():
        status, erro = "cancelado", None
        execucao.log("A interrupção chegou no fim de uma etapa; o que ela já tinha gravado foi mantido.", "aviso")
    if status == "concluido":
        execucao.progresso = 1.0
        execucao.log("✅ Coleta concluída.", "ok")
    elif status == "cancelado":
        execucao.log("Coleta cancelada.", "aviso")
    execucao.flush()
    for chave in ("etapa", "pergunta"):
        execucao.resultado.pop(chave, None)
    client.table("cdados_jobs").update(
        {
            "status": status,
            "erro": erro,
            "progresso": round(execucao.progresso, 4),
            "resultado": execucao.resultado,
            "finalizado_em": agora(),
        }
    ).eq("id", job["id"]).execute()
    aviso(f"Pedido {job['id'][:8]} finalizado: {status}")


def pegar_pedido(client) -> dict | None:
    fila = (
        client.table("cdados_jobs").select("*").eq("status", "pendente")
        .order("criado_em").limit(1).execute().data
    )
    if not fila:
        return None
    # Reivindica com condição: se outro processo pegou antes, a atualização não afeta linhas.
    ganho = (
        client.table("cdados_jobs").update({"status": "executando", "iniciado_em": agora()})
        .eq("id", fila[0]["id"]).eq("status", "pendente").execute().data
    )
    return ganho[0] if ganho else None


def batimento(estado: dict, parar: threading.Event) -> None:
    client = get_supabase_client()  # cliente próprio: esta thread não divide conexão com a coleta
    if client is None:
        return
    while not parar.is_set():
        try:
            client.table("cdados_robo_status").upsert(
                {"id": "principal", "visto_em": agora(),
                 "info": {"maquina": platform.node(), "ocupado": estado["job"] is not None,
                          "job": estado["job"], "arquivos": listar_arquivos()}}
            ).execute()
        except Exception as e:
            aviso(f"Falha no sinal de vida: {e}")
        parar.wait(INTERVALO_BATIMENTO)


def main() -> int:
    client = get_supabase_client()
    if client is None:
        aviso("Sem conexão com o Supabase. Confira SUPABASE_SERVICE_ROLE_KEY no .env.")
        return 1
    print("=" * 60)
    print("  ROBÔ LOCAL DO PORTAL CDADOS  -  deixe esta janela aberta")
    print("  As coletas pedidas pela web serão executadas aqui.")
    print("=" * 60, flush=True)

    # Pedidos que ficaram 'executando'/'aguardando' de uma execução anterior que caiu não terminam sozinhos.
    parados = client.table("cdados_jobs").update(
        {"status": "erro", "erro": "O robô foi reiniciado durante a execução.", "finalizado_em": agora()}
    ).in_("status", ["executando", "aguardando"]).execute().data
    if parados:
        aviso(f"{len(parados)} pedido(s) interrompido(s) por reinício foram marcados como erro.")

    estado = {"job": None}
    parar = threading.Event()
    threading.Thread(target=batimento, args=(estado, parar), daemon=True).start()
    aviso("Aguardando pedidos da web...")
    try:
        while True:
            try:
                job = pegar_pedido(client)
            except Exception as e:
                aviso(f"Erro ao consultar a fila: {e}")
                job = None
            if job:
                estado["job"] = job["id"]
                aviso(f"Pedido {job['id'][:8]} ({job['tipo']}) iniciado.")
                try:
                    executar(client, job)
                except Exception as e:  # noqa: BLE001
                    aviso(f"Erro inesperado: {e}")
                    client.table("cdados_jobs").update(
                        {"status": "erro", "erro": str(e), "finalizado_em": agora()}
                    ).eq("id", job["id"]).execute()
                estado["job"] = None
                continue
            time.sleep(INTERVALO_FILA)
    except KeyboardInterrupt:
        aviso("Encerrado pelo usuário.")
    finally:
        parar.set()
    return 0


if __name__ == "__main__":
    sys.exit(main())
