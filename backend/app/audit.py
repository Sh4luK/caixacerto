from .deps import Ctx
from .models import AuditLog


def audit(ctx: Ctx, action: str, entity: str, entity_id=None, **details) -> None:
    ctx.db.add(
        AuditLog(
            store_id=ctx.store_id,
            user_id=ctx.user.id,
            action=action,
            entity=entity,
            entity_id=str(entity_id) if entity_id else None,
            details={k: (str(v) if not isinstance(v, (int, float, str, bool, type(None), list, dict)) else v) for k, v in details.items()} or None,
        )
    )
