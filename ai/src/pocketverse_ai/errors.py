class GenerationError(RuntimeError):
    def __init__(self, code: str, message: str, *, metrics: dict | None = None):
        super().__init__(message)
        self.code = code
        self.metrics = metrics
