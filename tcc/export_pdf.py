# -*- coding: utf-8 -*-
"""Exporta os dois TCCs de .docx para .pdf e confere o teto de paginas.

Ate a entrega de agosto/2026 este passo era MANUAL, e por isso nao havia
garantia de que o PDF entregue correspondia ao .docx gerado pelos scripts de
build. Este script fecha a lacuna: roda depois de build_es.py e build_ds.py,
produz os PDFs a partir dos .docx recem-gerados e FALHA se algum passar do
limite normativo.

Conversor: LibreOffice, nao Word. A escolha nao e de conveniencia. Os PDFs
entregues em 01/08/2026 tem assinatura de LibreOffice (cabecalho `%PDF-1.7`
seguido de `%äüöß`, sem objeto /Producer), e foi com essa paginacao que os
documentos couberam em 29 e 49 paginas. Word pagina de forma um pouco
diferente e pode mover uma ou duas paginas — o que, no TCC de Engenharia de
Software, significaria estourar o teto de 30. Trocar de conversor sem
reconferir o limite e um erro silencioso.

Se o LibreOffice nao estiver instalado o script diz isso e para, em vez de
cair no Word e entregar um PDF com paginacao diferente sem avisar.

Uso:
    python tcc/export_pdf.py            # converte os dois e confere
    python tcc/export_pdf.py es         # so o de Engenharia de Software
    python tcc/export_pdf.py ds         # so o de Data Science
"""
import os
import shutil
import subprocess
import sys
import tempfile

TCC = os.path.dirname(os.path.abspath(__file__))

# Teto do "Manual de Instrucoes e Normas para TCC" dos MBA USP/Esalq,
# contando apendices e anexos. O de Data Science usa o teto de 50 concedido
# aos trabalhos com implementacao de algoritmos de aprendizado de maquina.
# As apresentacoes nao tem teto normativo — o None desliga a verificacao —, mas
# ganham PDF porque num dia de defesa a maquina do projetor pode nao ter
# PowerPoint, e um PDF abre em qualquer lugar.
DOCS = {
    "es": ("TCC_Engenharia_de_Software", 30, ".docx"),
    "ds": ("TCC_Data_Science", 50, ".docx"),
    "slides-es": ("Apresentacao_TCC_Engenharia_de_Software", None, ".pptx"),
    "slides-ds": ("Apresentacao_TCC_Data_Science", None, ".pptx"),
}

# Nesta maquina o LibreOffice fica em D:, nao em C: — o Windows esta
# configurado para instalar programas no disco D. Por isso o caminho de D vem
# primeiro, e a busca no PATH fecha a lista para outras maquinas.
CANDIDATOS_SOFFICE = [
    r"D:\Program Files\LibreOffice\program\soffice.exe",
    r"C:\Program Files\LibreOffice\program\soffice.exe",
    r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
    "/usr/bin/soffice",
    "/usr/bin/libreoffice",
]


def achar_soffice():
    for c in CANDIDATOS_SOFFICE:
        if os.path.isfile(c):
            return c
    achado = shutil.which("soffice") or shutil.which("libreoffice")
    return achado


def converter(soffice, entrada, saida_dir):
    # Perfil descartavel: sem isto, a conversao falha em silencio quando ja ha
    # uma janela do LibreOffice aberta na sessao do usuario.
    with tempfile.TemporaryDirectory() as perfil:
        url_perfil = "file:///" + perfil.replace("\\", "/").lstrip("/")
        cmd = [
            soffice,
            "-env:UserInstallation=" + url_perfil,
            "--headless",
            "--norestore",
            "--convert-to",
            "pdf:writer_pdf_Export",
            "--outdir",
            saida_dir,
            entrada,
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=900)
    return proc


def paginas(pdf):
    import pypdf

    return len(pypdf.PdfReader(pdf).pages)


def main(alvos):
    soffice = achar_soffice()
    if not soffice:
        raise SystemExit(
            "LibreOffice nao encontrado. Instale-o (winget install "
            "TheDocumentFoundation.LibreOffice) e rode de novo. O script NAO "
            "usa o Word como alternativa: a paginacao mudaria sem aviso."
        )
    print("conversor: " + soffice)

    estourou = False
    for chave in alvos:
        nome, teto, ext = DOCS[chave]
        entrada = os.path.join(TCC, nome + ext)
        if not os.path.exists(entrada):
            raise SystemExit("nao encontrei " + entrada + " — rode o build antes")
        proc = converter(soffice, entrada, TCC)
        saida = os.path.join(TCC, nome + ".pdf")
        if proc.returncode != 0 or not os.path.exists(saida):
            print(proc.stdout)
            print(proc.stderr)
            raise SystemExit("conversao falhou para " + nome)
        n = paginas(saida)
        if teto is None:
            print("%-46s %2d paginas" % (nome + ".pdf", n))
            continue
        marca = "OK" if n <= teto else "ESTOUROU O TETO"
        print("%-46s %2d paginas (teto %d)  %s" % (nome + ".pdf", n, teto, marca))
        if n > teto:
            estourou = True

    if estourou:
        raise SystemExit(
            "Um dos documentos passou do teto normativo. Corrija o texto no "
            "script de build correspondente e regere antes de entregar."
        )


if __name__ == "__main__":
    pedidos = sys.argv[1:] or list(DOCS)
    desconhecidos = [p for p in pedidos if p not in DOCS]
    if desconhecidos:
        raise SystemExit("alvo desconhecido: " + ", ".join(desconhecidos))
    main(pedidos)
