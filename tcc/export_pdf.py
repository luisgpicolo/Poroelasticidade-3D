# -*- coding: utf-8 -*-
"""Exporta os dois TCCs de .docx para .pdf usando o Microsoft Word.

Ate a entrega de agosto/2026 este passo era MANUAL (abrir no Word, "Salvar
como PDF"), e por isso nao havia garantia de que o PDF entregue correspondia
ao .docx gerado pelos scripts de build. Este script fecha essa lacuna: roda
logo depois de build_es.py e build_ds.py e produz os PDFs a partir dos .docx
recem-gerados.

Por que Word e nao uma biblioteca: os documentos usam recursos do template
oficial USP/Esalq (cabecalho, numeracao de paginas, quebras de secao,
equacoes OMML). Conversores livres desalinham a paginacao, e a paginacao
importa — o regulamento impoe teto de 30 paginas no TCC de Engenharia de
Software e 50 no de Data Science.

Uso:
    python tcc/export_pdf.py            # converte os dois
    python tcc/export_pdf.py es         # so o de Engenharia de Software
    python tcc/export_pdf.py ds         # so o de Data Science
"""
import os
import sys

# O pywin32 instalado nesta maquina nao registrou seus modulos de apoio no
# caminho padrao: 'import win32com' quebra em 'ModuleNotFoundError:
# pywintypes' porque a DLL esta em pywin32_system32/ e o modulo Python em
# win32/lib/, nenhum dos dois no sys.path. Em vez de exigir reinstalacao com
# privilegio de administrador, o script localiza as duas pastas dentro do
# proprio site-packages e as registra antes do import.
def _preparar_pywin32():
    import site

    bases = list(site.getsitepackages()) if hasattr(site, "getsitepackages") else []
    bases.append(os.path.dirname(os.path.dirname(os.__file__)))
    bases.extend(p for p in sys.path if p.endswith("site-packages"))
    for base in bases:
        dll = os.path.join(base, "pywin32_system32")
        lib = os.path.join(base, "win32", "lib")
        if os.path.isdir(dll) and os.path.isdir(lib):
            os.add_dll_directory(dll)
            sys.path.insert(0, lib)
            sys.path.insert(0, os.path.join(base, "win32"))
            return True
    return False


TCC = os.path.dirname(os.path.abspath(__file__))
DOCS = {
    "es": "TCC_Engenharia_de_Software",
    "ds": "TCC_Data_Science",
}
WD_EXPORT_PDF = 17


def exportar(nomes):
    _preparar_pywin32()
    import win32com.client

    # DispatchEx abre uma instancia NOVA e privada do Word. Dispatch comum se
    # anexaria a uma janela que o usuario ja tivesse aberta, e o Quit() no
    # final fecharia os documentos dele junto.
    word = win32com.client.DispatchEx("Word.Application")
    word.Visible = False
    word.DisplayAlerts = False
    try:
        for nome in nomes:
            entrada = os.path.join(TCC, nome + ".docx")
            saida = os.path.join(TCC, nome + ".pdf")
            if not os.path.exists(entrada):
                raise SystemExit("nao encontrei " + entrada)
            doc = word.Documents.Open(entrada, ReadOnly=True)
            try:
                # Repagina antes de exportar: campos de numero de pagina e
                # referencias cruzadas sao calculados na abertura, e exportar
                # sem isso ja produziu PDF com a contagem de paginas errada.
                doc.Repaginate()
                paginas = doc.ComputeStatistics(2)  # wdStatisticPages
                doc.ExportAsFixedFormat(saida, WD_EXPORT_PDF)
            finally:
                doc.Close(False)
            print(nome + ".pdf: " + str(paginas) + " paginas")
    finally:
        word.Quit()


if __name__ == "__main__":
    pedidos = sys.argv[1:] or list(DOCS)
    desconhecidos = [p for p in pedidos if p not in DOCS]
    if desconhecidos:
        raise SystemExit("alvo desconhecido: " + ", ".join(desconhecidos))
    exportar([DOCS[p] for p in pedidos])
