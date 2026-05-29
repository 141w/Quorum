from fastapi import APIRouter, Depends, Query, HTTPException
from api.auth import verify_api_key
from pydantic import BaseModel
from services import command_service

router = APIRouter(prefix="/api/commands", tags=["commands"], dependencies=[Depends(verify_api_key)])


class RunRequest(BaseModel):
    cmd: str
    cwd: str | None = None
    timeout: int = 60


class WriteFileRequest(BaseModel):
    path: str
    content: str


class GitStageRequest(BaseModel):
    paths: list[str]
    cwd: str | None = None


class GitCommitRequest(BaseModel):
    message: str
    cwd: str | None = None


@router.post("/run")
def run_command(req: RunRequest):
    if not req.cmd.strip():
        raise HTTPException(400, "Empty command")
    return command_service.run_command(req.cmd, cwd=req.cwd, timeout=req.timeout)


@router.post("/write-file")
def write_file(req: WriteFileRequest):
    if not req.path.strip():
        raise HTTPException(400, "Empty path")
    try:
        from api.files import _current_project
        project_root = _current_project
    except Exception:
        project_root = None
    return command_service.write_file(req.path, req.content, project_root)


@router.get("/git/status")
def git_status(cwd: str = Query(None)):
    return command_service.git_status(cwd or ".")


@router.get("/git/diff")
def git_diff(cwd: str = Query(None), staged: bool = False):
    return command_service.git_diff(cwd or ".", staged=staged)


@router.get("/git/log")
def git_log(cwd: str = Query(None), count: int = 10):
    return command_service.git_log(cwd or ".", count=count)


@router.get("/git/branch")
def git_branch(cwd: str = Query(None)):
    return command_service.git_branch(cwd or ".")


@router.post("/git/stage")
def git_stage(req: GitStageRequest):
    if not req.paths:
        raise HTTPException(400, "No paths specified")
    return command_service.git_stage(req.paths, cwd=req.cwd or ".")


@router.post("/git/commit")
def git_commit(req: GitCommitRequest):
    if not req.message.strip():
        raise HTTPException(400, "Empty commit message")
    return command_service.git_commit(req.message, cwd=req.cwd or ".")
