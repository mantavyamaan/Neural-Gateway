"""
Local, zero-cost checks on a model's answer.

Models usually wrap code and JSON in Markdown fences and add a sentence or two
around them, so the checks look at the code or JSON inside the answer and not at
the answer as a whole.
"""

import ast
import doctest
import json
import re
from typing import Any, List, Optional, Tuple

_FENCE = re.compile(r"```[ \t]*([\w+#.-]*)[^\n]*\n(.*?)```", re.DOTALL)
_PYTHON = {"python", "py", "python3"}
_CODE_LINE = re.compile(r"^\s*(def |class |import |from \w+ import |for .+:|while .+:|if .+:|return\b|print\()", re.MULTILINE)


def fenced_blocks(response: str) -> List[Tuple[str, str]]:
    """Every ``` block as (language, content). The language is "" when none is given."""
    return [(lang.lower(), body) for lang, body in _FENCE.findall(response)]


def _is_python(code: str) -> bool:
    if re.search(r"^\s*>>> ", code, re.MULTILINE):
        try:  # an interactive session: check the typed lines, not the printed results
            code = "".join(e.source for e in doctest.DocTestParser().get_examples(code))
        except ValueError:
            return False
    try:
        ast.parse(code)
        return True
    except (SyntaxError, ValueError):
        return False


class ExecutionVerifier:
    """Checks that Python code in an answer can be parsed. The code is never run."""

    def check(self, response: str) -> Optional[bool]:
        """True or False for Python code; None if there is no Python code to check."""
        if not response or not response.strip():
            return False
        blocks = fenced_blocks(response)
        tagged = [body for lang, body in blocks if lang in _PYTHON]
        if tagged:
            return all(_is_python(body) for body in tagged)
        untagged = [body for lang, body in blocks if not lang]
        if untagged:
            # Without a label it may be a shell command or another language.
            looks_like_python = [body for body in untagged if _CODE_LINE.search(body)]
            return all(_is_python(body) for body in looks_like_python) if looks_like_python else None
        if blocks:
            return None  # only other languages
        if _is_python(response):
            return True
        return False if _CODE_LINE.search(response) and "```" not in response and _mostly_code(response) else None

    def verify(self, response: str) -> bool:
        return self.check(response) is not False


def _mostly_code(text: str) -> bool:
    lines = [line for line in text.splitlines() if line.strip()]
    code = [line for line in lines if _CODE_LINE.match(line) or line.startswith((" ", "\t")) or re.match(r"[\w.\[\]]+\s*=", line)]
    return len(code) * 2 > len(lines)


class SchemaVerifier:
    """Checks that an answer is, or contains, a JSON object or list."""

    def parse(self, response: str) -> Any:
        """The JSON in the answer. Raises ValueError if there is none."""
        candidates = [response] + [body for lang, body in fenced_blocks(response) if lang in ("", "json")]
        for text in candidates:
            try:
                value = json.loads(text)
            except ValueError:
                continue
            if isinstance(value, (dict, list)):
                return value
        raise ValueError("no JSON object or list in the answer")

    def verify(self, response: str, required_keys: Optional[list] = None) -> bool:
        if not response or not response.strip():
            return False
        try:
            parsed = self.parse(response)
        except ValueError:
            return False
        if required_keys:
            return isinstance(parsed, dict) and all(k in parsed for k in required_keys)
        return True


def local_check(strategy: Optional[str], response: str) -> bool:
    """Whether a cheap model's answer is good enough to keep, for each cascade strategy."""
    if not response or not response.strip():
        return False
    if strategy == "ast_execution":
        return ExecutionVerifier().verify(response)
    if strategy == "json_schema":
        return SchemaVerifier().verify(response)
    return True
