from fastapi import APIRouter, Depends, Query, HTTPException
from pydantic import BaseModel
from api.auth import verify_api_key
from pathlib import Path
from services import project_service

router = APIRouter(prefix="/api/project", tags=["project"], dependencies=[Depends(verify_api_key)])

_current_project: str | None = None


@router.post("/open")
def open_project(path: str = Query(...)):
    """打开一个项目目录"""
    global _current_project
    import os
    if not os.path.isdir(path):
        raise HTTPException(status_code=400, detail="Directory not found")
    root = project_service.find_project_root(path)
    _current_project = root
    ptype = project_service.detect_project_type(root)
    context = project_service.build_project_context(root)
    return {
        "root": root,
        "type": ptype,
        "has_context": bool(context),
        "context_files": [k for k in project_service.CONTEXT_FILES if (Path(root) / k).exists()],
    }


@router.get("/tree")
def get_file_tree(path: str = Query(None)):
    """获取目录文件树"""
    root = path or _current_project
    if not root:
        raise HTTPException(status_code=400, detail="No project opened. Use POST /api/project/open first.")
    return {"root": root, "tree": project_service.scan_directory(root)}


@router.get("/file")
def get_file_content(path: str = Query(...)):
    """读取项目文件内容"""
    return project_service.read_file_content(path)


@router.get("/info")
def get_project_info():
    """获取当前项目信息"""
    if not _current_project:
        raise HTTPException(status_code=400, detail="No project opened")
    ptype = project_service.detect_project_type(_current_project)
    context = project_service.build_project_context(_current_project)
    return {
        "root": _current_project,
        "type": ptype,
        "context": context,
    }


@router.get("/browse")
def browse_directories(path: str = Query("")):
    """浏览目录（仅返回子目录列表，用于目录选择器）。传空字符串时返回盘符列表。"""
    import os
    import string

    # No path ? show all drives on Windows, or / on Unix
    if not path:
        if os.name == 'nt':
            drives = []
            for letter in string.ascii_uppercase:
                d = letter + ":\\"
                if os.path.exists(d):
                    drives.append({"name": d, "path": d})
            return {"path": "Drives", "parent": None, "directories": drives}
        else:
            path = "/"

    p = Path(path)
    if not p.exists():
        return {"path": path, "error": f"Not found: {path}", "directories": []}
    if not p.is_dir():
        p = p.parent

    parent = str(p.parent) if p.parent != p else None
    # At drive root (e.g. C:\), parent should go back to drive list
    if os.name == 'nt' and parent and len(parent) == 2 and parent[1] == ':':
        parent = None  # going "up" from drive root ? back to drive list

    dirs = []
    try:
        for entry in sorted(p.iterdir(), key=lambda x: x.name.lower()):
            if entry.is_dir() and not entry.name.startswith("."):
                dirs.append({"name": entry.name, "path": str(entry)})
    except PermissionError:
        pass

    return {"path": str(p), "parent": parent, "directories": dirs}


@router.get("/context")
def get_project_context():
    """获取项目上下文（用于注入 Agent prompt）"""
    if not _current_project:
        return {"context": ""}
    return {"context": project_service.build_project_context(_current_project)}


class RevertFileRequest(BaseModel):
    old_content: str


@router.post("/revert-file")
def revert_file(path: str = Query(...), body: RevertFileRequest | None = None):
    """将文件回滚到 old_content。前端从 file.changed 事件中获取旧内容传回。"""
    root = _current_project
    if not root:
        raise HTTPException(status_code=400, detail="No project opened")

    file_path = Path(path)
    if file_path.is_absolute():
        if not str(file_path).startswith(root):
            raise HTTPException(status_code=403, detail="Path outside project root")
    else:
        file_path = Path(root) / file_path

    if not body or body.old_content is None:
        raise HTTPException(status_code=400, detail="old_content is required")

    try:
        file_path.parent.mkdir(parents=True, exist_ok=True)
        file_path.write_text(body.old_content, encoding="utf-8")
        return {"ok": True, "path": str(file_path)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Revert failed: {str(e)}")
