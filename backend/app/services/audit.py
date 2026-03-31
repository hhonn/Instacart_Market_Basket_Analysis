from __future__ import annotations

from typing import Any, Dict, List

from app.services.database import read_recent_audit_events, write_audit_event as write_db_audit_event


def write_audit_event(
    event_type: str,
    payload: Dict[str, Any],
    user_id: str | None = None,
    role: str | None = None,
) -> None:
    write_db_audit_event(event_type=event_type, payload=payload, user_id=user_id, role=role)


def read_recent_events(limit: int = 100) -> List[Dict[str, Any]]:
    return read_recent_audit_events(limit=limit)
