from typing import Any

from openapi_spec_validator import OpenAPIV31SpecValidator


class OpenApi31Validator:
    def validate(self, contract: dict[str, Any]) -> list[str]:
        version = str(contract.get("openapi", ""))
        if not version.startswith("3.1"):
            return [f"Unsupported or missing 'openapi' version: '{version}' (3.1.x required)"]
        errors = []
        try:
            for e in OpenAPIV31SpecValidator(contract).iter_errors():
                where = "/".join(str(p) for p in e.path) or "<root>"
                errors.append(f"{where}: {e.message}")
        except Exception as e:  # noqa: BLE001  # the library can crash on broken documents
            errors.append(f"<root>: the document is not a valid OpenAPI structure ({e!r})")
        return errors
