"""Exercise staged roster admission with confirmed individual links in local Supabase."""

from contextlib import ExitStack
import asyncio
import csv
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from urllib.parse import parse_qs, urlsplit, urlunsplit
from uuid import UUID, uuid4

import httpx

from scripts.test_remediation_local import free_port, stop


async def verify_admin_browser(origin, debugger, credentials, csv_file):
    import websockets
    from scripts.test_learning_browser import Browser, wait_http

    targets = wait_http(debugger + "/json/list").json()
    page = next(target for target in targets if target["type"] == "page")
    async with websockets.connect(page["webSocketDebuggerUrl"], ping_interval=None) as connection:
        browser = Browser(connection)
        await browser.command("Page.enable")
        await browser.command("DOM.enable")
        await browser.command("Page.navigate", url=origin + "/login#login/student")
        await browser.wait("document.querySelector('input[type=email]') !== null", "student sign-in form")
        assert await browser.evaluate("!document.body.innerText.includes('Create account')")
        await browser.click("Admin")
        await browser.text("Sign In to Administrator Portal")
        await browser.enter("input[type=email]", credentials[0])
        await browser.enter("input[type=password]", credentials[1])
        await browser.click("Sign In to Administrator Portal")
        await browser.click("Manage pilot class and roster")
        await browser.wait(
            'document.querySelector(\'input[aria-label="Pilot roster CSV"]\') !== null',
            "pilot roster upload input",
        )
        document = await browser.command("DOM.getDocument")
        field = await browser.command("DOM.querySelector", nodeId=document["root"]["nodeId"],
                                      selector='input[aria-label="Pilot roster CSV"]')
        await browser.command("DOM.setFileInputFiles", nodeId=field["nodeId"], files=[str(csv_file)])
        await browser.click("Preview roster")
        await browser.text("Synthetic Browser Student")
        await browser.click("Stage roster")
        await browser.text("64 roster entries staged.")
        print("Edge verified invitation-only login UI and staged 64 synthetic student CSV records.", flush=True)


def main(base, anon, secret):
    from scripts.test_local_assignments import sql

    institution, department, branch = [str(uuid4()) for _ in range(3)]
    actors = []
    credentials = {}
    service = {"apikey": secret, "Authorization": "Bearer " + secret}
    with httpx.Client(timeout=14) as client, ExitStack() as cleanup:
        def discard():
            sql(f"""
                delete from public.pilot_roster where institution_id='{institution}';
                delete from public.pilot_classes where institution_id='{institution}';
                delete from public.courses where institution_id='{institution}';
                delete from public.subjects where department_id='{department}';
                delete from public.branches where id='{branch}';
                delete from public.departments where id='{department}';
                delete from public.institutions where id='{institution}';
            """)
            for actor in actors:
                client.delete(base + "/auth/v1/admin/users/" + actor, headers=service)
        cleanup.callback(discard)

        def checked(response, status, label):
            print(label, response.status_code, flush=True)
            if response.status_code != status:
                raise AssertionError((label, response.status_code,
                                      response.json().get("detail") if "/api/v1/" in response.request.url.path else None))
            return response.json() if response.content else {}

        def signin(email, password):
            response = client.post(base + "/auth/v1/token?grant_type=password",
                                   headers={"apikey": anon}, json={"email": email, "password": password})
            return {"Authorization": "Bearer " + checked(response, 200, "Individual password login")["access_token"]}

        def account(kind):
            email, password = f"pilot-{kind}-{uuid4().hex}@example.test", uuid4().hex
            credentials[kind] = email, password
            response = client.post(base + "/auth/v1/admin/users", headers=service,
                                   json={"email": email, "password": password, "email_confirm": True})
            actor = str(UUID(checked(response, 200, "Create local fixture user")["id"]))
            actors.append(actor)
            return actor, signin(email, password)

        admin, admin_headers = account("admin")
        outsider, outsider_headers = account("outsider")
        sql(f"""
            update public.profiles set role='admin',is_approved=true where id='{admin}';
            update public.profiles set is_approved=true where id='{outsider}';
            insert into public.institutions(id,name,code,created_by)
            values ('{institution}','Synthetic invitation pilot','qa-{institution[:8]}','{admin}');
            update public.profiles set institution_id='{institution}' where id='{admin}';
            insert into public.departments(id,institution_id,code,name)
            values ('{department}','{institution}','C24','Synthetic department');
            insert into public.branches(id,department_id,code,name)
            values ('{branch}','{department}','C012','Synthetic branch');
        """)
        port, ui_port, debug_port = free_port(), free_port(), free_port()
        api = f"http://127.0.0.1:{port}/api/v1"
        env = dict(os.environ, NODE_ENV="development", APP_ENV="development", DEMO_MODE="false",
                   PORT=str(port), PILOT_INVITE_ONLY="true", PILOT_INSTITUTION_ID=institution, PILOT_ADMIN_ID=admin, SUPABASE_URL=base,
                   SUPABASE_PUBLISHABLE_KEY=anon, SUPABASE_SECRET_KEY=secret,
                   CORS_ORIGINS=f"http://127.0.0.1:{ui_port}")
        process = subprocess.Popen(["node", "server.js"], env=env,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cleanup.callback(stop, process)
        for _ in range(45):
            try:
                if client.get(api + "/health").is_success: break
            except httpx.TransportError:
                pass
            time.sleep(0.4)
        else:
            raise RuntimeError("Local pilot Express did not start.")

        def request(label, method, path, status, headers=admin_headers, **kwargs):
            return checked(client.request(method, api + path, headers=headers, **kwargs), status, label)

        admin_base = f"/admin/institutions/{institution}"
        path = admin_base + "/pilot"
        request("Configure scoped pilot class", "PUT", path, 200, json={
            "department_id": department, "branch_id": branch, "academic_year": "2026-2027",
            "semester": "V (5th Semester)", "section": "S1",
        })
        request("Create canonical subject before assigning faculty", "POST", "/admin/courses", 201, json={
            "code": "QA101", "title": "Synthetic subject", "branchId": branch, "facultyId": None,
        })
        sql(f"""
            insert into public.courses(institution_id,department_id,branch_id,code,title)
            values ('{institution}','{department}','{branch}','LEG101','Unrelated active course 1'),
                   ('{institution}','{department}','{branch}','LEG102','Unrelated active course 2'),
                   ('{institution}','{department}','{branch}','LEG103','Unrelated active course 3');
        """)
        course_codes = ["QA101", "QA102", "QA103", "QA104", "QA105", "QA106"]
        for code in course_codes[1:]:
            request("Create pilot-scoped subject alongside unrelated active courses", "POST", "/admin/courses", 201, json={
                "code": code, "title": f"Synthetic subject {code}", "branchId": branch, "facultyId": None,
            })
        request("Reject a seventh pilot-scoped subject", "POST", "/admin/courses", 409, json={
            "code": "QA107", "title": "Synthetic overflow subject", "branchId": branch, "facultyId": None,
        })
        course = sql(f"select id from public.courses where institution_id='{institution}' and code='QA101';")
        course = str(UUID(course))
        request("Outsider rejected despite approved legacy profile", "GET", "/me", 403, outsider_headers)
        request("Public provisioning disabled", "POST", "/auth/provision", 403, outsider_headers)
        student_email = f"pilot-{uuid4().hex}@example.test"
        faculty_emails = [f"pilot-{uuid4().hex}@example.test" for _ in range(2)]
        student_csv = ("email,full_name,roll_number,department_code,academic_year,semester,section\n"
                       f"{student_email},Synthetic Student,0001,C24,2026-2027,V (5th Semester),S1\n")
        faculty_csv = ("email,full_name,employee_id,department_code,subject_codes\n"
                       f"{faculty_emails[0]},Synthetic Faculty One,,C24,QA101\n"
                       f"{faculty_emails[1]},Synthetic Faculty Two,,C24,QA102\n")
        preview = request("Preview duplicate student roll number", "POST", path + "/roster", 200, json={
            "role": "student", "csv": student_csv + "unused@example.test,Duplicate,0001,QA,Synthetic year,1,A\n",
        })
        assert not preview["valid"] and preview["rows"][1]["issues"]
        for role, csv_source in (("student", student_csv), ("faculty", faculty_csv)):
            assert request("Valid roster preview", "POST", path + "/roster", 200,
                           json={"role": role, "csv": csv_source})["valid"]
            request("Stage roster without creating Auth accounts", "POST", path + "/roster", 201,
                    json={"role": role, "csv": csv_source, "commit": True})
        entries = request("Read scoped roster", "GET", path, 200)["roster"]
        assert len(entries) == 3
        faculty_entries = [entry for entry in entries if entry["account_role"] == "faculty"]
        outsider_employee_path = path + f"/roster/{faculty_entries[0]['id']}/employee-id"
        request("Outsider cannot set a faculty employee ID", "PATCH", outsider_employee_path, 403,
                outsider_headers, json={"employeeId": "SYNTHETIC-OUTSIDER"})
        for entry in entries:
            endpoint = path + f"/roster/{entry['id']}/admit"
            request("Unconfirmed entry cannot be admitted", "POST", endpoint, 409)
            response = client.post(base + "/auth/v1/admin/generate_link", headers=service, json={
                "type": "invite", "email": entry["email"],
            })
            invite = checked(response, 200, "Generate local individual link without email delivery")
            actor = str(UUID(invite["id"]))
            actors.append(actor)
            action = urlsplit(invite["action_link"])
            api_origin = urlsplit(base)
            assert action.scheme == "http" and action.hostname in {"127.0.0.1", "localhost"}
            local_action_link = urlunsplit(action._replace(netloc=api_origin.netloc))
            confirmed = client.get(local_action_link, follow_redirects=False)
            assert confirmed.status_code in {302, 303}
            token = parse_qs(urlsplit(confirmed.headers["location"]).fragment)["access_token"][0]
            password = uuid4().hex
            checked(client.put(base + "/auth/v1/user", headers={"apikey": anon, "Authorization": "Bearer " + token},
                               json={"password": password}), 200, "Invitee sets an individual password")
            headers = signin(entry["email"], password)
            request("Confirmed account waits for roster admission", "GET", "/me", 403, headers)
            if entry["account_role"] == "faculty" and entry["email"] == faculty_emails[0]:
                sql(f"update public.profiles set employee_id='SYNTHETIC-EXISTING' where id='{actor}';")
            request("Admit individually confirmed roster account", "POST", endpoint, 200)
            profile = request("Admitted account can reach its portal", "GET", "/me", 200, headers)
            assert profile["role"] == ("instructor" if entry["account_role"] == "faculty" else "student")
            if entry["account_role"] == "student":
                assert sql(f"""
                    select count(*) from public.enrollments e
                    join public.pilot_class_courses pcc on pcc.course_id=e.course_id
                    where e.student_id='{actor}' and pcc.institution_id='{institution}';
                """) == "6"
                assert sql(f"""
                    select count(*) from public.enrollments e join public.courses c on c.id=e.course_id
                    where e.student_id='{actor}' and c.code like 'LEG%';
                """) == "0"
                request("Deactivate admitted student", "PATCH", admin_base + f"/students/{actor}/status", 200,
                        json={"isActive": False})
                request("Deactivated student is denied", "GET", "/me", 403, headers)
                request("Reactivate admitted student", "PATCH", admin_base + f"/students/{actor}/status", 200,
                        json={"isActive": True})
            else:
                course_code = "QA101" if entry["email"] == faculty_emails[0] else "QA102"
                assigned_course = sql(
                    f"select id from public.courses where institution_id='{institution}' and code='{course_code}';"
                )
                assert sql(f"select instructor_id from public.courses where id='{assigned_course}';") == actor
                request("Assigned faculty can open the course roster", "GET",
                        f"/faculty/courses/{assigned_course}/roster", 200, headers)
                employee_id = sql(f"select employee_id from public.profiles where id='{actor}';")
                if entry["email"] == faculty_emails[0]:
                    assert employee_id == "SYNTHETIC-EXISTING"
                else:
                    assert employee_id == ""
                    employee_path = path + f"/roster/{entry['id']}/employee-id"
                    request("Administrator adds verified employee ID after admission", "PATCH", employee_path, 200,
                            json={"employeeId": "SYNTHETIC-VERIFIED"})
                    assert sql(f"select employee_id from public.profiles where id='{actor}';") == "SYNTHETIC-VERIFIED"
                    request("Existing employee ID cannot be overwritten", "PATCH", employee_path, 409,
                            json={"employeeId": "SYNTHETIC-REPLACEMENT"})
                    assert sql(f"select employee_id from public.profiles where id='{actor}';") == "SYNTHETIC-VERIFIED"
            denied = client.get(base + "/rest/v1/pilot_roster?select=id", headers={"apikey": anon, **headers})
            assert denied.status_code in {401, 403, 404}

        prepared_dir = os.environ.get("PILOT_PREPARED_ROSTER_DIR")
        if prepared_dir:
            prepared_path = Path(prepared_dir)
            student_path = prepared_path / "prepared-iot-students.csv"
            faculty_path = prepared_path / "prepared-iot-faculty.csv"
            preview_path = prepared_path / "onboarding-review-preview.json"
            if not all(file.is_file() for file in (student_path, faculty_path, preview_path)):
                raise RuntimeError("The private prepared-roster rehearsal inputs are incomplete.")
            sql(f"""
                delete from public.pilot_roster where institution_id='{institution}';
                delete from public.courses where institution_id='{institution}';
                delete from public.subjects where department_id='{department}';
            """)
            students_csv = student_path.read_text(encoding="utf-8-sig")
            faculty_prepared_csv = faculty_path.read_text(encoding="utf-8-sig")
            with faculty_path.open(encoding="utf-8-sig", newline="") as source:
                prepared_faculty = list(csv.DictReader(source))
            course_codes = sorted({
                code.strip()
                for faculty in prepared_faculty
                for code in faculty["subject_codes"].split("|")
            })
            if len(prepared_faculty) != 6 or len(course_codes) != 6:
                raise AssertionError("The prepared faculty file must allocate six unique courses.")
            for code in course_codes:
                request("Create prepared pilot course", "POST", "/admin/courses", 201, json={
                    "code": code, "title": code, "branchId": branch, "facultyId": None,
                })
            student_preview = request("Preview all prepared students", "POST", path + "/roster", 200, json={
                "role": "student", "csv": students_csv,
            })
            assert student_preview["valid"] and len(student_preview["rows"]) == 64
            student_stage = request("Stage all 64 prepared students without invitations", "POST",
                                     path + "/roster", 201,
                                     json={"role": "student", "csv": students_csv, "commit": True})
            assert student_stage["count"] == 64
            faculty_preview = request("Preview all prepared faculty with null employee IDs", "POST",
                                      path + "/roster", 200,
                                      json={"role": "faculty", "csv": faculty_prepared_csv})
            assert faculty_preview["valid"] and len(faculty_preview["rows"]) == 6
            faculty_stage = request("Stage all six prepared faculty without invitations", "POST",
                                     path + "/roster", 201,
                                     json={"role": "faculty", "csv": faculty_prepared_csv, "commit": True})
            assert faculty_stage["count"] == 6
            staged_counts = sql(f"""
                select count(*) filter (where account_role='student') || ':' ||
                       count(*) filter (where account_role='faculty') || ':' ||
                       count(*) filter (where account_role='faculty' and institutional_id is null) || ':' ||
                       count(*) filter (where auth_user_id is not null)
                from public.pilot_roster where institution_id='{institution}';
            """)
            assert staged_counts == "64:6:6:0"
            assert sql(f"select count(*) from public.pilot_class_courses where institution_id='{institution}';") == "6"
            assert sql(f"select count(*) from public.enrollments where student_id in (select auth_user_id from public.pilot_roster where institution_id='{institution}' and account_role='student');") == "0"
            import_preview = json.loads(preview_path.read_text(encoding="utf-8"))
            expected_pairs = {
                (student["rollNumber"], course["courseCode"])
                for student in import_preview["importPreparation"]["students"]
                for course in import_preview["courses"]
            }
            prepared_pairs = {
                (entry["rollNumber"], entry["courseCode"])
                for entry in import_preview["importPreparation"]["enrollments"]
            }
            assert len(prepared_pairs) == 384 and prepared_pairs == expected_pairs
            print("Full prepared roster and 384-enrollment preview passed locally; no Auth invitations were created.", flush=True)
        else:
            print("Private real-roster staging was skipped; synthetic invitation tests passed.", flush=True)
        print("Local invitation, nullable faculty IDs, pilot-scoped courses, student isolation, and faculty allocation passed.", flush=True)
        if "--browser" in sys.argv:
            from scripts.test_learning_browser import wait_http

            profile = cleanup.enter_context(TemporaryDirectory(ignore_cleanup_errors=True))
            csv_file = Path(profile) / "student.csv"
            header, sample = student_csv.splitlines()
            rows = [
                sample.replace(student_email, f"pilot-{uuid4().hex}@example.test")
                .replace("Synthetic Student,0001,", f"Synthetic Browser Student {index + 1:02},{100 + index:04},")
                for index in range(64)
            ]
            csv_file.write_text("\n".join([header, *rows]) + "\n", encoding="utf-8")
            origin, debugger = f"http://127.0.0.1:{ui_port}", f"http://127.0.0.1:{debug_port}"
            env.update(VITE_API_BASE_URL=api, VITE_SUPABASE_URL=base, VITE_SUPABASE_PUBLISHABLE_KEY=anon,
                       VITE_PILOT_INVITE_ONLY="true", VITE_DEMO_MODE="false")
            edge = Path(os.environ["ProgramFiles(x86)"]) / "Microsoft/Edge/Application/msedge.exe"
            for command in (
                ["node", "node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", str(ui_port), "--strictPort"],
                [str(edge), "--headless=new", "--disable-gpu", "--no-first-run",
                 f"--remote-debugging-port={debug_port}", f"--user-data-dir={profile}", "about:blank"],
            ):
                child = subprocess.Popen(command, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                cleanup.callback(stop, child)
            wait_http(origin)
            asyncio.run(verify_admin_browser(origin, debugger, credentials["admin"], csv_file))
            assert sql(
                f"select count(*) from public.pilot_roster where institution_id='{institution}' "
                "and full_name like 'Synthetic Browser Student %';"
            ) == "64"
            print("Database verified all 64 records staged in Edge.", flush=True)


if __name__ == "__main__":
    import json

    workdir = os.environ.get("PILOT_TEST_SUPABASE_WORKDIR")
    status_command = ["supabase", "status"]
    if workdir:
        status_command.extend(["--workdir", workdir])
    status_command.extend(["-o", "json"])
    status = subprocess.run(status_command, capture_output=True, text=True, check=True)
    local = json.loads(status.stdout)
    origin = urlsplit(local["API_URL"])
    if origin.hostname not in {"127.0.0.1", "localhost"} or (
        origin.port != 54321 and not workdir
    ):
        raise RuntimeError("This check requires disposable local Supabase.")
    os.environ.update(APP_ENV="development", SUPABASE_URL=local["API_URL"],
                      SUPABASE_PUBLISHABLE_KEY=local["ANON_KEY"], SUPABASE_SECRET_KEY=local["SERVICE_ROLE_KEY"])
    main(local["API_URL"], local["ANON_KEY"], local["SERVICE_ROLE_KEY"])
