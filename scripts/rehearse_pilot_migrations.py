"""Replay the recorded hosted path and proposed local tail in an isolated Supabase stack."""

import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from uuid import uuid4

from dotenv import dotenv_values


HOSTED_ENTRIES = {
    "202611080001": ("repair_auth_profile_trigger", 1),
    "202611150001": ("practice_assignment_lifecycle", 9),
    "202611150002": ("attendance_workflow", 10),
    "202611150003": ("fix_project_rls_recursion", 13),
    "202611150004": ("course_storage_path_execute_grant", 1),
}


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def run(args, **extras):
    return subprocess.run(["supabase", *args], capture_output=True, text=True, **extras)


def verify_restore(project):
    if not re.fullmatch(r"pilot-reconcile-[0-9a-f]{10}", project):
        raise RuntimeError("Restore assurance requires a rehearsal-owned container.")
    container = f"supabase_db_{project}"

    def docker(args):
        return subprocess.run(["docker", "exec", container, *args], capture_output=True,
                              text=True, timeout=45, check=True).stdout

    marker = uuid4().hex
    psql = ["psql", "-XAtq", "-U", "postgres", "-v", "ON_ERROR_STOP=1"]
    docker([*psql, "-d", "postgres", "-c",
            f"create table public.release_restore_probe(value text primary key); "
            f"insert into public.release_restore_probe values ('{marker}');"])
    archive = "/tmp/learnplus-rehearsal.dump"
    docker(["pg_dump", "-U", "postgres", "-d", "postgres", "--format=custom", "--no-owner",
            "--table=public.release_restore_probe", "--file", archive])
    docker(["createdb", "-U", "postgres", "-T", "template0", "release_restore_target"])
    docker(["pg_restore", "-U", "postgres", "-d", "release_restore_target",
            "--exit-on-error", "--no-owner", archive])
    restored = docker([*psql, "-d", "release_restore_target", "-c",
                       "select value from public.release_restore_probe;"]).strip()
    if restored != marker:
        raise AssertionError("The isolated restoration did not preserve its source row.")
    print("Synthetic custom-format backup restored in a separate database, with its source row intact.", flush=True)

def main():
    host = urlsplit(dotenv_values(".env")["SUPABASE_URL"]).hostname or ""
    if not re.fullmatch(r"[a-z0-9]+\.supabase\.co", host):
        raise RuntimeError("The configured hosted project could not be identified.")
    ref = host.split(".")[0]
    keys = ",".join(f"'{key}'" for key in HOSTED_ENTRIES)
    query = f"select version,name,statements from supabase_migrations.schema_migrations where version in ({keys})"
    response = run(["db", "query", query, f"--remote={ref}", "--read-only", "-o", "json"], timeout=35)
    if response.returncode:
        raise RuntimeError("The read-only hosted ledger query failed.")
    rows = json.loads(response.stdout)
    if isinstance(rows, dict):
        rows = rows.get("rows", rows.get("data"))
    entries = {row["version"]: row for row in rows}
    actual = {key: (row["name"], len(row["statements"])) for key, row in entries.items()}
    if actual != HOSTED_ENTRIES:
        raise RuntimeError("The hosted migration metadata changed. Review it before replaying.")

    source = Path("supabase")
    project = "pilot-reconcile-" + uuid4().hex[:10]
    with TemporaryDirectory(ignore_cleanup_errors=True) as workspace:
        destination = Path(workspace) / "supabase"
        migrations = destination / "migrations"
        migrations.mkdir(parents=True)
        config = (source / "config.toml").read_text(encoding="utf-8")
        config = config.replace('project_id = "student-agent-ai-local"', f'project_id = "{project}"')
        for fixed in (54321, 54322):
            config = config.replace(f"port = {fixed}", f"port = {port()}")
        config += "\n[studio]\nenabled = false\n[local_smtp]\nenabled = false\n"
        config += "\n[analytics]\nenabled = false\n[edge_runtime]\nenabled = false\n[realtime]\nenabled = false\n"
        (destination / "config.toml").write_text(config, encoding="utf-8")
        local = sorted((source / "migrations").glob("*.sql"))
        for file in local:
            version = file.name.split("_", 1)[0]
            if version < "202611260001" and version not in entries:
                shutil.copyfile(file, migrations / file.name)
        for version, entry in entries.items():
            body = "\n".join(statement.rstrip().rstrip(";") + ";" for statement in entry["statements"])
            (migrations / f"{version}_{entry['name']}.sql").write_text(body, encoding="utf-8")
        try:
            started = run(["start", "--workdir", workspace], timeout=420)
            if started.returncode:
                print("Isolated baseline startup failed.")
                print("\n".join(started.stderr.splitlines()[-14:]))
                for line in started.stdout.splitlines():
                    if len(line) < 220 and re.search(r"error|failed|invalid|unknown|config", line, re.I):
                        print(line)
                return 1
            print("Isolated recorded hosted baseline replayed.", flush=True)
            verify_restore(project)
            tail = []
            for file in local:
                if file.name.split("_", 1)[0] >= "202611260001":
                    shutil.copyfile(file, migrations / file.name)
                    tail.append(file.name)
            dry_run = run(["db", "push", "--local", "--dry-run", "--workdir", workspace], timeout=90)
            offered = set(re.findall(r"\d{12}_[\w-]+\.sql", dry_run.stdout + dry_run.stderr))
            if dry_run.returncode or offered != set(tail):
                print("Isolated migration dry run did not match the candidate manifest.")
                print("\n".join((dry_run.stdout + dry_run.stderr).splitlines()[-16:]))
                return 1
            print(f"Isolated migration dry run matched all {len(tail)} candidate files.", flush=True)
            applied = run(["migration", "up", "--local", "--workdir", workspace], timeout=240)
            print("\n".join(applied.stdout.splitlines()[-14:]), flush=True)
            if applied.returncode:
                print("\n".join(applied.stderr.splitlines()[-20:]), flush=True)
                return 1
            shutil.copytree(source / "tests", destination / "tests")
            tests = run(["test", "db", "--local", "--workdir", workspace], timeout=180)
            print("\n".join(tests.stdout.splitlines()[-8:]), flush=True)
            if tests.returncode:
                print("\n".join(tests.stderr.splitlines()[-12:]), flush=True)
                return tests.returncode

            integration_env = dict(os.environ)
            integration_env["PILOT_TEST_SUPABASE_WORKDIR"] = str(workspace)
            integration_env["PILOT_TEST_DB_CONTAINER"] = f"supabase_db_{project}"
            prepared = Path.cwd() / "pilot-data"
            if not {"--capacity", "--onboarding-browser"}.intersection(sys.argv) and all((prepared / name).is_file() for name in (
                "prepared-iot-students.csv", "prepared-iot-faculty.csv", "onboarding-review-preview.json"
            )):
                integration_env["PILOT_PREPARED_ROSTER_DIR"] = str(prepared)
            integration = subprocess.run(
                [sys.executable, "-m", "scripts.test_pilot_onboarding",
                 *(["--browser"] if "--onboarding-browser" in sys.argv else [])],
                capture_output=True,
                text=True,
                cwd=Path.cwd(),
                env=integration_env,
                timeout=300,
            )
            if integration.stdout:
                print(integration.stdout.rstrip(), flush=True)
            if integration.returncode:
                print("\n".join(integration.stderr.splitlines()[-18:]), flush=True)
                return integration.returncode
            if "--capacity" in sys.argv:
                integration_env["SUPABASE_URL"] = "http://127.0.0.1"
                capacity = subprocess.run(
                    [sys.executable, "-m", "scripts.test_release_capacity"],
                    cwd=Path.cwd(), env=integration_env, timeout=420,
                )
                if capacity.returncode:
                    return capacity.returncode
            if "--browser" in sys.argv:
                integration_env["SUPABASE_URL"] = "http://127.0.0.1"
                learning_browser = subprocess.run(
                    [sys.executable, "-m", "scripts.test_learning_browser"],
                    cwd=Path.cwd(), env=integration_env, timeout=900,
                )
                if learning_browser.returncode:
                    return learning_browser.returncode
                academic_browser = subprocess.run(
                    [sys.executable, "-m", "scripts.test_remediation_local", "--browser"],
                    cwd=Path.cwd(), env=integration_env, timeout=900,
                )
                return academic_browser.returncode
            return 0
        finally:
            run(["stop", "--project-id", project, "--no-backup", "--workdir", workspace], timeout=120)


if __name__ == "__main__":
    raise SystemExit(main())
