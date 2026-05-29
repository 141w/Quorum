# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec for Quorum — single-exe multi-agent platform."""

import os

block_cipher = None

# Paths
SPEC_DIR = os.path.dirname(os.path.abspath(SPEC))
PROJECT_ROOT = os.path.dirname(SPEC_DIR)
FRONTEND_DIST = os.path.join(PROJECT_ROOT, "frontend", "dist")

a = Analysis(
    [os.path.join(SPEC_DIR, "quorum_packaged.py")],
    pathex=[SPEC_DIR],
    binaries=[],
    datas=[
        # 前端静态文件打包到 static/ 目录
        (FRONTEND_DIST, "static"),
        # 后端源码（main.py, api/, agents/, core/, graph/, services/ 等）
        (os.path.join(SPEC_DIR, "main.py"), "."),
        (os.path.join(SPEC_DIR, "api"), "api"),
        (os.path.join(SPEC_DIR, "agents"), "agents"),
        (os.path.join(SPEC_DIR, "core"), "core"),
        (os.path.join(SPEC_DIR, "graph"), "graph"),
        (os.path.join(SPEC_DIR, "services"), "services"),
        (os.path.join(SPEC_DIR, "models"), "models"),
        (os.path.join(SPEC_DIR, "schemas"), "schemas"),
        (os.path.join(SPEC_DIR, "tools"), "tools"),
        (os.path.join(SPEC_DIR, "cli"), "cli"),
        (os.path.join(SPEC_DIR, "data"), "data"),
    ],
    hiddenimports=[
        # FastAPI / Uvicorn
        "uvicorn",
        "uvicorn.logging",
        "uvicorn.loops",
        "uvicorn.loops.auto",
        "uvicorn.protocols",
        "uvicorn.protocols.http",
        "uvicorn.protocols.http.auto",
        "uvicorn.protocols.websockets",
        "uvicorn.protocols.websockets.auto",
        "uvicorn.lifespan",
        "uvicorn.lifespan.on",
        # SQLModel / SQLAlchemy
        "sqlmodel",
        "sqlalchemy",
        "sqlalchemy.dialects.sqlite",
        "sqlalchemy.orm",
        "sqlalchemy.sql",
        # Pydantic
        "pydantic",
        "pydantic_settings",
        "pydantic.deprecated",
        # LangChain
        "langchain_core",
        "langchain_openai",
        # LangGraph
        "langgraph",
        "langgraph.graph",
        "langgraph.graph.state",
        "langgraph.constants",
        "langgraph.types",
        "langgraph.pregel",
        # CrewAI
        "crewai",
        "crewai.agents",
        "crewai.agents.agent_builder",
        "crewai.tools",
        "crewai.tools.base_tool",
        "crewai.utilities",
        "crewai.process",
        "crewai.memory",
        "crewai.tasks",
        "crewai.crew",
        # LiteLLM
        "litellm",
        "litellm.utils",
        # ChromaDB
        "chromadb",
        # Typer / Rich
        "typer",
        "rich",
        "rich.console",
        "rich.text",
        "rich.panel",
        "rich.table",
        "rich.markdown",
        "rich.syntax",
        "rich.tree",
        "textual",
        # HTTP
        "httpx",
        "httpx._transports",
        "httpx._transports.default",
        "websockets",
        # Agent Runtime (pi-style)
        "core.agent_runtime",
        "core.tools",
        "core.tools.read",
        "core.tools.write",
        "core.tools.edit",
        "core.tools.bash",
        "core.tools.grep",
        "core.tools.find",
        "core.tools.ls",
        "core.session_store",
        "core.compaction",
        "core.skills",
        "core.extensions",
        # Other
        "dotenv",
        "json5",
    ],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        "tkinter",
        "matplotlib",
        "PIL",
        "scipy",
        "numpy.testing",
        "pytest",
        "IPython",
        "jupyter",
    ],
    win_no_prefer_redirects=False,
    win_private_assemblies=False,
    cipher=block_cipher,
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.zipfiles,
    a.datas,
    [],
    name="quorum",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=None,
)
