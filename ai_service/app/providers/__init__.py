def create_provider(*args, **kwargs):
    from ai_service.app.providers.factory import create_provider as factory
    return factory(*args, **kwargs)

__all__ = ["create_provider"]
