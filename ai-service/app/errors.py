class ApiError(Exception):
    """可预期业务错误，由 FastAPI 异常处理器转为统一 JSON 结构。"""

    def __init__(self, message: str, status_code: int = 400, code: str = "api_error"):
        self.message = message
        self.status_code = status_code
        self.code = code
        super().__init__(message)


class DbUnavailableError(ApiError):
    def __init__(self, message: str):
        super().__init__(message, status_code=503, code="database_unavailable")


class ModelNotFoundError(ApiError):
    def __init__(self, message: str):
        super().__init__(message, status_code=404, code="model_not_found")


class ModelUnavailableError(ApiError):
    def __init__(self, message: str):
        super().__init__(message, status_code=503, code="model_unavailable")