"""
history.py — audit trail for incidents (the `action_history` table).

Every status change goes through change_status(), so the Incident detail
drawer can show a complete, honest timeline: created -> confirmed, or
created -> expired_unverified, etc. "system" is used for automatic events
(e.g. the false-alarm countdown expiring); "operator" for a human click.
"""

from typing import List, Optional

from sqlalchemy.orm import Session

from app.db import crud
from app.db.models import ActionHistory, Incident, INCIDENT_STATUSES

# status -> the action name written to the history
_ACTION_FOR_STATUS = {
    "confirmed": "confirmed",
    "false_alarm": "marked_false_alarm",
    "unverified": "expired_unverified",
    "pending_review": "reopened",
}


def record_action(
    db: Session,
    incident_id: str,
    action: str,
    *,
    from_status: Optional[str] = None,
    to_status: Optional[str] = None,
    actor: str = "operator",
    note: Optional[str] = None,
) -> ActionHistory:
    row = ActionHistory(
        incident_id=incident_id,
        action=action,
        from_status=from_status,
        to_status=to_status,
        actor=actor,
        note=note,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def list_actions(db: Session, incident_id: str) -> List[ActionHistory]:
    return (
        db.query(ActionHistory)
        .filter(ActionHistory.incident_id == incident_id)
        .order_by(ActionHistory.created_at, ActionHistory.id)
        .all()
    )


def change_status(
    db: Session,
    incident_id: str,
    new_status: str,
    *,
    actor: str = "operator",
    note: Optional[str] = None,
) -> Optional[Incident]:
    """Update an incident's status AND log it. Returns None if not found."""
    if new_status not in INCIDENT_STATUSES:
        raise ValueError(f"Unknown status '{new_status}'. Allowed: {list(INCIDENT_STATUSES)}")
    incident = crud.get_incident(db, incident_id)
    if incident is None:
        return None
    previous = incident.status
    incident = crud.update_incident_status(db, incident_id, new_status)
    record_action(
        db, incident_id, _ACTION_FOR_STATUS[new_status],
        from_status=previous, to_status=new_status, actor=actor, note=note,
    )
    return incident
