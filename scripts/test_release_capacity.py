"""Measure the free-tier image against an isolated rehearsal stack."""

import asyncio
import collections
import json
import os
import statistics
import subprocess
import threading
import time
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
from dotenv import dotenv_values

from scripts.test_local_assignments import local_configuration, sql


def docker(*args, **kwargs):
    return subprocess.run(["docker", *args], capture_output=True, text=True, check=True, **kwargs).stdout


async def seed(base, publishable, service):
    admin = {"apikey": service, "Authorization": f"Bearer {service}"}
    password = uuid4().hex
    run = uuid4().hex[:10]
    semaphore = asyncio.Semaphore(8)
    async with httpx.AsyncClient(base_url=base, timeout=25) as session:
        async def enroll(index):
            email = f"capacity-{run}-{index}@example.test"
            async with semaphore:
                result = await session.post("/auth/v1/admin/users", headers=admin, json={
                    "email": email, "password": password, "email_confirm": True,
                })
                result.raise_for_status()
                user_id = result.json()["id"]
                result = await session.patch("/rest/v1/profiles", params={"id": f"eq.{user_id}"},
                                             headers=admin, json={"is_approved": True, "is_active": True})
                result.raise_for_status()
                result = await session.post("/auth/v1/token?grant_type=password", headers={"apikey": publishable},
                                            json={"email": email, "password": password})
                result.raise_for_status()
                token = result.json()["access_token"]
                conversation_id = str(uuid4())
                result = await session.post("/rest/v1/conversations", headers=admin, json={
                    "id": conversation_id, "owner_id": user_id, "title": "Synthetic capacity test",
                })
                result.raise_for_status()
                return token, conversation_id
        return await asyncio.gather(*(enroll(i) for i in range(64)))


def monitor(container, stop, samples):
    while not stop.is_set():
        try:
            metrics = json.loads(docker("stats", "--no-stream", "--format", "{{json .}}", container, timeout=15))
            connections = int(sql(
                "select count(*) from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid();"
            ))
            samples.append({"memory": metrics["MemUsage"].split("/")[0].strip(),
                            "cpu_percent": float(metrics["CPUPerc"].rstrip("%")), "db_connections": connections})
        except (KeyError, ValueError, RuntimeError, subprocess.SubprocessError):
            break


async def load(port, tokens, kind, size, cooldown):
    async with httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}", timeout=45,
                                 limits=httpx.Limits(max_connections=80)) as client:
        async def request(request_kind, identity):
            token, conversation_id = identity
            headers = {"Authorization": f"Bearer {token}"}
            start = time.monotonic()
            try:
                if request_kind == "dashboard":
                    response = await client.get("/api/v1/me/announcements", headers=headers)
                else:
                    response = await client.post("/api/v1/agents/tutor", headers=headers, json={
                        "message": "Explain why a network needs addressing in two sentences.",
                        "session_id": conversation_id,
                    })
                return str(response.status_code), (time.monotonic() - start) * 1000, bool(response.headers.get("retry-after"))
            except httpx.HTTPError:
                return "connection_error", (time.monotonic() - start) * 1000, False

        for _ in range(45):
            try:
                status = await client.get("/api/v1/health")
                if status.json().get("supabase_connected"):
                    break
            except (httpx.HTTPError, ValueError):
                pass
            await asyncio.sleep(1)
        else:
            raise RuntimeError("The local capacity image did not reach Supabase.")

        batch = []
        for _ in range(4 if kind == "dashboard" else 1):
            batch.extend(await asyncio.gather(*(request(kind, token) for token in tokens[:size])))
        timings = sorted(row[1] for row in batch)
        result = {"kind": kind, "users": size, "status": collections.Counter(row[0] for row in batch),
                  "median_ms": round(statistics.median(timings), 1),
                  "p95_ms": round(timings[int((len(timings) - 1) * .95)], 1),
                  "retry_after_responses": sum(row[2] for row in batch)}
        if cooldown:
            result["post_burst_dashboard"] = (await request("dashboard", tokens[-1]))[0]
            await asyncio.sleep(65)
            result["post_cooldown_ai"] = (await request("ai", tokens[-1]))[0]
        return result


def main():
    if not os.environ.get("PILOT_TEST_SUPABASE_WORKDIR") or not os.environ.get(
        "PILOT_TEST_DB_CONTAINER", ""
    ).startswith("supabase_db_pilot-reconcile-"):
        raise RuntimeError("Run against a disposable migration rehearsal only.")
    base, publishable, service = local_configuration()
    tokens = asyncio.run(seed(base, publishable, service))
    link = urlsplit(base)
    env = dict(os.environ, SUPABASE_URL=f"http://host.docker.internal:{link.port}",
               SUPABASE_PUBLISHABLE_KEY=publishable, SUPABASE_SECRET_KEY=service)
    if not env.get("GROQ_API_KEY"):
        env["GROQ_API_KEY"] = dotenv_values(".env").get("GROQ_API_KEY") or ""
    keys = ("SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY", "GROQ_API_KEY")
    workload = os.environ.get("PILOT_TEST_CAPACITY_WORKLOAD")
    if workload and workload not in {"dashboard", "ai"}:
        raise ValueError("Select dashboard or ai for a single-workload run.")
    for kind in (workload,) if workload else ("dashboard", "ai"):
        for size in (1, 5, 10, 20, 64):
            name = "learnplus-capacity-" + uuid4().hex[:10]
            docker("run", "--pull", "never", "--rm", "-d", "--name", name, "--memory", "512m",
                   "-p", "127.0.0.1::8000", *(argument for key in keys for argument in ("-e", key)),
                   "learnplus-sprint:local", env=env, timeout=30)
            stop = threading.Event()
            samples = []
            sampler = threading.Thread(target=monitor, args=(name, stop, samples), daemon=True)
            sampler.start()
            try:
                port = int(docker("port", name, "8000/tcp", timeout=10).strip().rsplit(":", 1)[1])
                result = asyncio.run(load(port, tokens, kind, size, kind == "ai" and size == 64))
                peak = docker("exec", name, "cat", "/sys/fs/cgroup/memory.peak", timeout=10).strip()
                result["peak_memory_mib"] = round(int(peak) / 1048576, 1)
            finally:
                stop.set()
                sampler.join(18)
                docker("stop", name, timeout=20)
            if samples:
                result["sampled_peak_cpu_percent"] = max(s["cpu_percent"] for s in samples)
                result["sampled_peak_database_connections"] = max(s["db_connections"] for s in samples)
            print(json.dumps(result), flush=True)


if __name__ == "__main__":
    main()
