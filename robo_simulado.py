"""
Robô de teste: imita a saída dos robôs reais (barras de progresso, avisos, erros) sem acessar
o Moodle nem o SIORG e sem gravar nada. Serve para conferir a fila, o progresso e o cancelamento.

Uso (o worker chama quando o pedido tem "simular": true):
  robo_simulado.py --tipo moodle|academico [--itens N] [--atraso SEGUNDOS]
"""

import argparse
import sys
import time

sys.stdout.reconfigure(encoding="utf-8")


def barra(atual: int, total: int, largura: int = 24) -> str:
    pct = int(atual / total * 100) if total else 0
    cheio = int(atual / total * largura) if total else 0
    return f"[{'█' * cheio}{'-' * (largura - cheio)}] {pct}%"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tipo", choices=["moodle", "academico"], required=True)
    ap.add_argument("--itens", type=int, default=8)
    ap.add_argument("--atraso", type=float, default=0.6)
    args, _ = ap.parse_known_args()

    print("===============================================")
    print(f"  ROBÔ SIMULADO ({args.tipo})  -  nada é gravado")
    print("===============================================")
    print("ℹ️ Iniciando instancia limpa do Chromium (simulado)...")
    time.sleep(args.atraso)
    print("✅ Login realizado com sucesso! (simulado)")

    for i in range(1, args.itens + 1):
        if args.tipo == "moodle":
            print(f"\n📚 Curso {i}/{args.itens} {barra(i, args.itens)}")
            print(f"ℹ️ Extraindo: Disciplina de teste {i} (ID: {9000 + i})")
        else:
            print("\n=======================================================")
            print(f"🧑‍🎓 Aluno {i}/{args.itens} {barra(i, args.itens)}")
            print(f"ℹ️ Processando: Aluno de Teste {i}")
            print("=======================================================")
        time.sleep(args.atraso)
        if i % 4 == 0:
            print(f"⚠️ Aviso simulado no item {i}")
        if i % 7 == 0:
            print(f"⛔ Falha simulada no item {i}")
        print(f"✅ Item {i} concluído")

    print("✅ EXTRACAO SIMULADA FINALIZADA COM SUCESSO!")


if __name__ == "__main__":
    main()
