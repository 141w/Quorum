from sqlmodel import Session, select
from models.task import AgentTask, TaskStatus
from typing import Optional


def create_tasks(db: Session, tasks: list[AgentTask]):
    for t in tasks:
        db.add(t)
    db.commit()


def get_tasks_by_session(db: Session, session_uuid: str) -> list[AgentTask]:
    return db.exec(
        select(AgentTask).where(AgentTask.session_uuid == session_uuid).order_by(AgentTask.created_at)
    ).all()


def update_task_status(db: Session, task_id: str, status: TaskStatus, output: Optional[str] = None):
    task = db.exec(select(AgentTask).where(AgentTask.task_id == task_id)).first()
    if task:
        task.status = status
        if output:
            task.actual_output = output
        if status in (TaskStatus.COMPLETED, TaskStatus.FAILED):
            from datetime import datetime
            task.completed_at = datetime.utcnow()
        db.add(task)
        db.commit()
