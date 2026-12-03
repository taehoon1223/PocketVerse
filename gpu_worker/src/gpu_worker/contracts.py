import json
from datetime import UTC, datetime
from functools import cache
from pathlib import Path

from jsonschema import Draft202012Validator


@cache
def validator(filename: str, definition: str | None = None) -> Draft202012Validator:
    here = Path(__file__).resolve()
    bundled = here.with_name(filename)
    source = bundled if bundled.is_file() else here.parents[3] / "shared" / "schemas" / filename
    schema = json.loads(source.read_text(encoding="utf-8"))
    if definition:
        schema["$ref"] = f"#/$defs/{definition}"
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema, format_checker=Draft202012Validator.FORMAT_CHECKER)


def timestamp() -> str:
    return datetime.now(UTC).isoformat()
