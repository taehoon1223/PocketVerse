from uuid import UUID

from fastapi.responses import JSONResponse


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, details: dict | None = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.details = details or {}

    def response(self, headers: dict[str, str] | None = None) -> JSONResponse:
        return JSONResponse(
            {"error": {"code": self.code, "message": str(self), "details": self.details}},
            status_code=self.status,
            headers=headers,
        )


def not_found() -> ApiError:
    return ApiError(404, "NOT_FOUND", "Resource not found.")


def validation_error(errors: list[dict]) -> ApiError:
    fields = [{"location": item["loc"], "message": item["msg"], "type": item["type"]} for item in errors]
    return ApiError(422, "VALIDATION_ERROR", "Invalid request fields.", {"fields": fields})


def uuid_id(value: str) -> str:
    try:
        canonical = str(UUID(value))
    except ValueError:
        raise not_found() from None
    if value.lower() != canonical:
        raise not_found()
    return canonical
