"""Guard rail: every message the API returns to a client is in English.

The interface rule for this project is that all user-facing text is English.
Backend ``detail``/``message`` strings reach the UI verbatim (the frontend API
client surfaces ``error.response.data.detail``), so a Portuguese string in a
router is a user-visible defect.
"""

from __future__ import annotations

import ast
import re
from pathlib import Path

import pytest

SRC = Path(__file__).resolve().parents[3] / "src"

#: Latin-1 supplement letters: the accents Portuguese uses and English does not.
ACCENTED = re.compile(r"[À-ÿ]")

#: Words that give away a Portuguese message even without accents.
PORTUGUESE_WORDS = re.compile(
    r"\b(nao|erro|falha|simulacao|indisponivel|nenhum|aguarde|informe|malha|"
    r"usuario|invalido|parametro|arquivo|verifique|tente|otimizacao)\b",
    re.IGNORECASE,
)

MESSAGE_KEYWORDS = {"detail", "message", "error", "reason"}


def _python_files() -> list[Path]:
    return sorted(SRC.rglob("*.py"))


def _string_constants(node: ast.AST):
    """Yield every string literal inside ``node`` (including f-string parts)."""
    for child in ast.walk(node):
        if isinstance(child, ast.Constant) and isinstance(child.value, str):
            yield child.value


def _client_facing_messages() -> list[tuple[str, int, str]]:
    """Collect string literals passed as detail/message/error keywords."""
    found: list[tuple[str, int, str]] = []
    for path in _python_files():
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            for keyword in node.keywords:
                if keyword.arg not in MESSAGE_KEYWORDS:
                    continue
                for text in _string_constants(keyword.value):
                    found.append((str(path), node.lineno, text))
    return found


@pytest.mark.parametrize("pattern", [ACCENTED, PORTUGUESE_WORDS], ids=["accents", "words"])
def test_client_facing_messages_are_english(pattern: re.Pattern[str]) -> None:
    offenders = [
        f"{path}:{line}: {text}"
        for path, line, text in _client_facing_messages()
        if pattern.search(text)
    ]
    assert not offenders, "Non-English API messages found:\n" + "\n".join(offenders)


def test_no_accented_characters_anywhere_in_src_strings() -> None:
    """Catch messages built outside a detail= keyword (raise ValueError(...))."""
    offenders: list[str] = []
    for path in _python_files():
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for text in _string_constants(tree):
            if ACCENTED.search(text):
                offenders.append(f"{path}: {text[:80]}")
    assert not offenders, "Accented (non-English) strings found:\n" + "\n".join(offenders)
