"""
Navegação dos robôs do Moodle que aguenta a lentidão do servidor.

Antes, qualquer página que demorasse mais de 10 s derrubava a coleta inteira (inclusive o que já
tinha sido lido). Agora:
  - a página tem até 60 s para abrir e é tentada de novo (3 vezes no total);
  - um curso que mesmo assim não abre fica de fora e a coleta continua com os outros;
  - se vários cursos seguidos não abrem, o Moodle provavelmente caiu: a coleta para e grava o que já leu.

Um curso que fica de fora não vai para o CSV, então os dados antigos dele no banco continuam como estavam.
"""

import time

from playwright.sync_api import TimeoutError as PlaywrightTimeoutError

TEMPO_PAGINA = 60_000          # ms para uma página do Moodle abrir
TEMPO_ELEMENTO = 10_000        # ms padrão para achar um elemento na página
TENTATIVAS = 3                 # vezes que cada página é tentada
PAUSA_ENTRE_TENTATIVAS = 5     # s
FALHAS_SEGUIDAS_MAX = 3        # cursos seguidos sem abrir => Moodle fora do ar


def preparar(pagina) -> None:
    pagina.set_default_timeout(TEMPO_ELEMENTO)
    pagina.set_default_navigation_timeout(TEMPO_PAGINA)


def abrir(pagina, url: str, descricao: str) -> None:
    """Abre a página tentando de novo se o Moodle demorar. Se todas falharem, repassa o erro."""
    for tentativa in range(1, TENTATIVAS + 1):
        try:
            pagina.goto(url, wait_until="domcontentloaded")
            return
        except PlaywrightTimeoutError:
            if tentativa == TENTATIVAS:
                raise
            print(
                f"⚠️ O Moodle demorou para abrir {descricao} (tentativa {tentativa} de {TENTATIVAS}). "
                f"Tentando de novo em {PAUSA_ENTRE_TENTATIVAS} s...",
                flush=True,
            )
            time.sleep(PAUSA_ENTRE_TENTATIVAS)


class CursosComFalha:
    """Anota os cursos que não abriram e diz quando é hora de desistir."""

    def __init__(self) -> None:
        self.cursos: list[str] = []
        self.seguidas = 0

    def ok(self) -> None:
        self.seguidas = 0

    def falhou(self, nome_curso: str) -> bool:
        """Registra a falha. Devolve True se a coleta deve parar (Moodle parece fora do ar)."""
        self.cursos.append(nome_curso)
        self.seguidas += 1
        print(
            f"⛔ {nome_curso}: o Moodle não abriu a página depois de {TENTATIVAS} tentativas. "
            "Curso pulado (os dados antigos dele no banco continuam).",
            flush=True,
        )
        if self.seguidas >= FALHAS_SEGUIDAS_MAX:
            print(
                f"❌ {self.seguidas} cursos seguidos não abriram: o Moodle parece fora do ar ou muito lento. "
                "A coleta para aqui e grava só o que já foi lido.",
                flush=True,
            )
            return True
        return False

    def resumo(self) -> None:
        if self.cursos:
            print(
                f"⚠️ {len(self.cursos)} curso(s) ficaram de fora porque o Moodle não abriu: "
                f"{'; '.join(self.cursos)}. Rode a coleta de novo só com eles mais tarde.",
                flush=True,
            )
