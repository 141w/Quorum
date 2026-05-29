import os
from pathlib import Path
from sqlmodel import Session, select
from models.artifact import Artifact

ARTIFACT_DIR = Path(os.environ.get("DATA_DIR", "./data")) / "artifacts"


def get_by_session(db: Session, session_uuid: str) -> list[Artifact]:
    return db.exec(
        select(Artifact).where(Artifact.session_uuid == session_uuid).order_by(Artifact.created_at)
    ).all()


def create_artifact(
    db: Session,
    session_uuid: str,
    filename: str,
    content: str | bytes,
    generated_by: str,
    file_type: str | None = None,
    task_id: str | None = None,
) -> Artifact:
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    file_path = ARTIFACT_DIR / f"{session_uuid}_{filename}"

    if isinstance(content, str):
        file_path.write_text(content, encoding="utf-8")
    else:
        file_path.write_bytes(content)

    artifact = Artifact(
        session_uuid=session_uuid,
        filename=filename,
        file_path=str(file_path),
        file_type=file_type or filename.rsplit(".", 1)[-1] if "." in filename else "txt",
        generated_by=generated_by,
        task_id=task_id,
        file_size=file_path.stat().st_size,
    )
    db.add(artifact)
    db.commit()
    db.refresh(artifact)
    return artifact
