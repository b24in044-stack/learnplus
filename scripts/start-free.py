"""Supervise both processes; stop the container if either exits."""
import os
import signal
import subprocess
import sys
import time
import socket

children = []
def stop(*_):
    for child in children:
        if child.poll() is None:
            child.terminate()
    for child in children:
        try:
            child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()
    sys.exit(1)

signal.signal(signal.SIGTERM, stop)
signal.signal(signal.SIGINT, stop)
os.environ['EMBEDDING_ENABLED'] = 'false'
# Render's public PORT belongs to Express. Keep the private listener separate.
public_port = int(os.environ.get('PORT') or '8000')
ai_port = 8101 if public_port == 8100 else 8100
os.environ['AI_SERVICE_URL'] = f'http://127.0.0.1:{ai_port}'
children.append(subprocess.Popen([sys.executable, '-m', 'uvicorn', 'ai_service.app.main:app', '--host', '127.0.0.1', '--port', str(ai_port), '--workers', '1']))
for _ in range(120):
    if children[0].poll() is not None:
        stop()
    try:
        with socket.create_connection(('127.0.0.1', ai_port), timeout=1):
            break
    except OSError:
        time.sleep(0.5)
else:
    stop()
children.append(subprocess.Popen(['node', 'server.js']))
while all(child.poll() is None for child in children):
    time.sleep(0.5)
stop()
