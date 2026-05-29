from fastapi import APIRouter, Depends, UploadFile, File, HTTPException
from api.auth import verify_api_key
from services import knowledge_service

router = APIRouter(prefix="/api/knowledge", tags=["knowledge"], dependencies=[Depends(verify_api_key)])


@router.get("")
def list_knowledge():
    return {"documents": knowledge_service.list_documents()}


@router.post("/upload")
async def upload_document(file: UploadFile = File(...)):
    if not file.filename:
        raise HTTPException(status_code=400, detail="No filename")
    content = await file.read()
    entry = knowledge_service.add_document(file.filename, content)
    return {"status": "ok", **entry}


@router.delete("/{filename}")
def delete_document(filename: str):
    ok = knowledge_service.delete_document(filename)
    if not ok:
        raise HTTPException(status_code=404, detail="Document not found")
    return {"status": "deleted", "filename": filename}
