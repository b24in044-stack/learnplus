"""Run the public Express and private FastAPI processes in one container."""
import json
import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request


def main():
    processes = {}
    interrupted = False

    def shutdown(*_):
        nonlocal interrupted
        interrupted = True

    def start(name, command, env):
        processes[name] = subprocess.Popen(command, env=env)
        print(f"Started {name} (pid {processes[name].pid}).", flush=True)

    signal.signal(signal.SIGTERM, shutdown)
    signal.signal(signal.SIGINT, shutdown)
    env = dict(os.environ)
    public_port = int(env.get("PORT") or "8000")
    if public_port == 8100:
        raise RuntimeError("PORT 8100 is reserved for the private FastAPI listener.")
    env["AI_SERVICE_URL"] = "http://127.0.0.1:8100"
    env["EMBEDDING_ENABLED"] = "false"
    try:
        start("FastAPI", [sys.executable, "-m", "uvicorn", "ai_service.app.main:app",
                          "--host", "127.0.0.1", "--port", "8100", "--workers", "1"], env)
        deadline = time.monotonic() + 45
        while not interrupted and time.monotonic() < deadline:
            code = processes["FastAPI"].poll()
            if code is not None:
                print(f"FastAPI exited during startup (code {code}).", file=sys.stderr, flush=True)
                return 1
            try:
                with urllib.request.urlopen(env["AI_SERVICE_URL"] + "/live", timeout=1) as response:
                    if json.load(response).get("service") == "learnplus-fastapi":
                        break
            except (OSError, ValueError):
                pass
            time.sleep(0.25)
        else:
            if not interrupted:
                print("FastAPI never became live on internal port 8100.", file=sys.stderr, flush=True)
            return 0 if interrupted else 1
        if interrupted:
            return 0

        start("Express", ["node", "server.js"], env)
        while not interrupted:
            for name, process in processes.items():
                code = process.poll()
                if code is not None:
                    print(f"{name} exited (code {code}); stopping the container.", file=sys.stderr, flush=True)
                    return 1
            time.sleep(0.25)
        return 0
    finally:
        for process in processes.values():
            if process.poll() is None:
                process.terminate()
        for process in processes.values():
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


if __name__ == "__main__":
    sys.exit(main())
