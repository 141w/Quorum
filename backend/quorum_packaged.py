"""PyInstaller 打包后的入口。启动后端 + 等待就绪 + 打开浏览器。"""

import os
import sys
import threading
import time
import webbrowser
import urllib.request


def get_static_dir() -> str:
    """获取前端静态文件目录。打包后在 _MEIPASS/static/，开发时在 ../frontend/dist/。"""
    if hasattr(sys, "_MEIPASS"):
        return os.path.join(sys._MEIPASS, "static")
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "frontend", "dist")


def wait_and_open_browser(host: str, port: int, timeout: int = 30):
    """等待后端就绪后打开浏览器。"""
    url = f"http://{host}:{port}"
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            urllib.request.urlopen(f"{url}/health", timeout=2)
            webbrowser.open(url)
            return
        except Exception:
            time.sleep(0.5)
    print(f"[WARN] Backend did not become ready within {timeout}s, opening browser anyway.")
    webbrowser.open(url)


def main():
    static_dir = get_static_dir()
    if not os.path.isdir(static_dir):
        print(f"[WARN] Frontend static dir not found: {static_dir}")

    os.environ["SERVE_STATIC"] = "1"
    os.environ["STATIC_DIR"] = static_dir

    # 设置 PYTHONPATH 确保后端模块可导入
    if hasattr(sys, "_MEIPASS"):
        sys.path.insert(0, sys._MEIPASS)
    else:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

    host = os.environ.get("BACKEND_HOST", "127.0.0.1")
    port = int(os.environ.get("BACKEND_PORT", "8000"))

    # Electron 环境下不自动打开浏览器（Electron 自己创建窗口）
    open_browser = os.environ.get("QUORUM_NO_BROWSER", "") != "1"

    print(f"Quorum starting on http://{host}:{port}")
    print("Press Ctrl+C to stop.")

    if open_browser:
        threading.Thread(target=wait_and_open_browser, args=(host, port), daemon=True).start()

    try:
        import uvicorn
        uvicorn.run("main:app", host=host, port=port, log_level="info")
    except Exception as e:
        print(f"\n[ERROR] Failed to start: {e}")
        input("Press Enter to exit...")
        sys.exit(1)


if __name__ == "__main__":
    main()
