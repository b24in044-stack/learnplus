"""Exercise project guide assignment and document grounding with disposable local accounts."""

import asyncio
from contextlib import ExitStack, nullcontext
from io import BytesIO
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory, TemporaryFile
import time
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import httpx
from openpyxl import Workbook


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def stop(process):
    process.terminate()
    try:
        process.wait(10)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def sql_literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def load_kits_curriculum():
    preview_path = Path(__file__).resolve().parents[1] / "pilot-data" / "onboarding-review-preview.json"
    if not preview_path.is_file():
        raise RuntimeError("The prepared KITS curriculum preview is required for this local acceptance.")
    preview = json.loads(preview_path.read_text(encoding="utf-8"))
    source = preview.get("curriculumImportPayload")
    if not isinstance(source, list) or len(source) != 6:
        raise RuntimeError("The prepared curriculum must contain exactly six courses.")
    courses = []
    for row in source:
        if not isinstance(row, dict):
            raise RuntimeError("The prepared curriculum contains an invalid course.")
        units, outcomes, topics = row.get("units"), row.get("outcomes"), row.get("topics")
        if not all(isinstance(value, list) for value in (units, outcomes, topics)):
            raise RuntimeError("Every prepared course needs units, topics, and outcomes.")
        course = {
            "code": row.get("courseCode"),
            "title": row.get("courseName"),
            "units": units,
            "outcomes": outcomes,
            "topics": topics,
        }
        if not isinstance(course["code"], str) or not isinstance(course["title"], str):
            raise RuntimeError("A prepared course is missing its code or title.")
        courses.append(course)
    if (
        sum(len(course["units"]) for course in courses) != 24
        or sum(len(course["outcomes"]) for course in courses) != 24
        or sum(len(course["topics"]) for course in courses) != 24
    ):
        raise RuntimeError("Prepared KITS curriculum counts must be 24 units, topics, and outcomes.")
    return courses


def seed_kits_curriculum(sql, institution, faculty, student, source_courses):
    courses = []
    statements = []
    for source in source_courses:
        course_id = str(uuid4())
        subject_id = str(uuid4())
        unit_ids = {}
        units = []
        for unit in source["units"]:
            number = int(unit["unit_number"])
            unit_id = str(uuid4())
            unit_ids[number] = unit_id
            units.append({
                "id": unit_id,
                "number": number,
                "title": str(unit["title"]),
                "description": str(unit.get("description") or ""),
            })
        outcomes = [{
            "id": str(uuid4()),
            "code": str(outcome["code"]),
            "description": str(outcome["description"]),
        } for outcome in source["outcomes"]]
        topics = []
        for topic in source["topics"]:
            number = int(topic.get("unitNumber", topic.get("unit_number", 0)))
            if number not in unit_ids:
                raise RuntimeError("A prepared topic does not match an authorized unit.")
            topics.append({
                "id": str(topic["id"]),
                "title": str(topic["title"]),
                "unitId": unit_ids[number],
                "prerequisites": topic.get("prerequisites", []),
            })
        course = {
            "id": course_id,
            "subjectId": subject_id,
            "code": source["code"],
            "title": source["title"],
            "units": units,
            "outcomes": outcomes,
            "topics": topics,
        }
        statements.extend([
            "insert into public.subjects(id,code,title) values "
            f"('{subject_id}',{sql_literal(source['code'])},{sql_literal(source['title'])});",
            "insert into public.courses(id,institution_id,instructor_id,subject_id,code,title,topics) values "
            f"('{course_id}','{institution}','{faculty}','{subject_id}',{sql_literal(source['code'])},"
            f"{sql_literal(source['title'])},{sql_literal(json.dumps(topics, ensure_ascii=False))}::jsonb);",
            f"insert into public.enrollments(student_id,course_id,status) values ('{student}','{course_id}','active');",
        ])
        for unit in units:
            statements.append(
                "insert into public.course_units(id,course_id,unit_number,title,description,display_order) values "
                f"('{unit['id']}','{course_id}',{unit['number']},{sql_literal(unit['title'])},"
                f"{sql_literal(unit['description'])},{unit['number']});"
            )
        for order, outcome in enumerate(outcomes, start=1):
            statements.append(
                "insert into public.course_outcomes(id,course_id,code,description,display_order) values "
                f"('{outcome['id']}','{course_id}',{sql_literal(outcome['code'])},"
                f"{sql_literal(outcome['description'])},{order});"
            )
        courses.append(course)
    sql("\n".join(statements))
    return courses


def write_synthetic_exam_files(folder, course):
    topic = course["topics"][0]
    unit = next(unit for unit in course["units"] if unit["id"] == topic["unitId"])
    outcome = course["outcomes"][0]
    question = (
        f"1. Explain exactly the syllabus topic {topic['title']} (authorized topic ID {topic['id']}) "
        f"from unit {unit['title']}. Use this syllabus material: {unit['description'][:450]} "
        f"Describe how the answer supports outcome {outcome['code']}."
    )
    question = question.encode("ascii", errors="ignore").decode("ascii")
    escaped = question.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    stream = f"BT /F1 12 Tf 54 730 Td ({escaped}) Tj ET".encode("ascii")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        f"<< /Length {len(stream)} >>\nstream\n".encode("ascii") + stream + b"\nendstream",
    ]
    pdf = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for index, body in enumerate(objects, start=1):
        offsets.append(len(pdf))
        pdf.extend(f"{index} 0 obj\n".encode("ascii") + body + b"\nendobj\n")
    xref_offset = len(pdf)
    pdf.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    pdf.extend(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        pdf.extend(f"{offset:010d} 00000 n \n".encode("ascii"))
    pdf.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
        f"startxref\n{xref_offset}\n%%EOF\n".encode("ascii")
    )
    pdf_path = Path(folder) / "synthetic-kits-examination.pdf"
    pdf_path.write_bytes(pdf)

    def workbook(path, marks):
        output = BytesIO()
        book = Workbook()
        sheet = book.active
        sheet.title = "Official Marks"
        sheet.append(["roll_number", "Q1"])
        sheet.append(["SYNTHETIC-001", marks])
        book.save(output)
        Path(path).write_bytes(output.getvalue())

    marks_path = Path(folder) / "synthetic-kits-marks.xlsx"
    corrected_path = Path(folder) / "synthetic-kits-corrected-marks.xlsx"
    workbook(marks_path, 2)
    workbook(corrected_path, 10)
    return pdf_path, marks_path, corrected_path, question


async def verify_browser(origin, debugger, accounts, course, kits_course, exam_files, after_publish):
    import websockets
    from scripts.test_learning_browser import Browser, wait_http

    page = next(item for item in wait_http(debugger + "/json/list").json() if item["type"] == "page")
    async with websockets.connect(page["webSocketDebuggerUrl"], max_size=32_000_000, ping_interval=None) as connection:
        browser = Browser(connection)
        for domain in ("Runtime", "Page", "Network", "DOM"):
            await browser.command(domain + ".enable")

        async def login(role, portal):
            await browser.command("Storage.clearDataForOrigin", origin=origin, storageTypes="all")
            await browser.command("Page.navigate", url=f"{origin}/login?browserCheck={uuid4().hex}#login/{role}")
            await browser.wait("document.querySelector('input[type=email]') !== null", f"{role} login")
            await browser.enter("input[type=email]", accounts[role][0])
            await browser.enter("input[type=password]", accounts[role][1])
            await browser.click(f"Sign In to {portal} Portal")
            await browser.wait("document.querySelector('input[type=email]') === null", f"{role} signed in")

        await login("admin", "Administrator")
        await browser.text("Agent health monitoring")
        print("Browser admin sign-in and agent monitoring passed.", flush=True)

        await login("student", "Student")
        await browser.command("Page.navigate", url=origin + "/#projects")
        await browser.wait(
            "document.querySelector('select[aria-label=\"Course and project guide\"]')?.options.length > 1",
            "eligible project guide options",
        )
        await browser.enter('input[placeholder="Project title"]', "Browser guide project")
        await browser.enter('select[aria-label="Course and project guide"]', course)
        await browser.click("Register project")
        await browser.text("Project registered.")
        await browser.command("Page.navigate", url=origin + "/#planner")
        await browser.click("Prioritize study activities")
        await browser.text("40% mastery")
        await browser.command("Emulation.setDeviceMetricsOverride", width=390, height=844, deviceScaleFactor=1, mobile=True)
        await browser.wait("document.documentElement.scrollWidth <= innerWidth + 1", "planner fits mobile viewport")
        await browser.command("Emulation.clearDeviceMetricsOverride")
        print("Browser student guide selection and planner passed on desktop and mobile.", flush=True)

        await login("faculty", "Faculty")
        await browser.command("Page.navigate", url=origin + "/#projects")
        await browser.text("Browser guide project")
        await browser.wait("""(() => {
            const project = [...document.querySelectorAll('button')].find(button =>
                button.textContent.includes('Browser guide project'));
            if (!project) return false;
            project.click();
            return true;
        })()""", "open the assigned project")
        await browser.wait("document.querySelector('textarea[placeholder=\"Review feedback\"]') !== null", "review form")
        await browser.enter('textarea[placeholder="Review feedback"]', "Browser guide approval")
        await browser.wait("""(() => {
            const option = document.querySelector('option[value="approved"]');
            if (!option) return false;
            option.parentElement.setAttribute('aria-label', 'Browser review decision');
            return true;
        })()""", "review decision field")
        await browser.enter('select[aria-label="Browser review decision"]', "approved")
        await browser.click("Save review")
        await browser.text("Browser guide approval")
        await browser.command("Page.navigate", url=origin + "/#instructor")
        await browser.wait("""(() => {
            const tab = [...document.querySelectorAll('button')].find(button =>
                button.textContent.trim().startsWith('Course Documents ('));
            if (!tab) return false;
            tab.click();
            return true;
        })()""", "faculty course documents tab")
        await browser.text("Synthetic Larkspur handout")
        await browser.text("Indexed")
        await browser.text("Published")
        await browser.enter('input[placeholder="Announcement title"]', "Synthetic browser announcement")
        await browser.enter('textarea[placeholder="Message for enrolled students"]', "Synthetic faculty update")
        await browser.click("Publish announcement")
        await browser.wait(
            "document.querySelector('input[placeholder=\"Announcement title\"]')?.value === ''",
            "published announcement form clears",
        )
        await browser.command("Page.navigate", url=origin + "/#attendance")
        await browser.text("Attendance management")
        await browser.wait("document.querySelector('main select')?.options.length > 1", "faculty attendance course")
        await browser.enter("main select", course)
        await browser.click("Load enrolled roster")
        await browser.text("Complete enrolled roster")
        await browser.click("Mark all present")
        await browser.click("Submit attendance")
        await browser.text("Attendance submitted for the complete enrolled roster.")
        await browser.enter('select[aria-label^="Attendance for"]', "absent")
        await browser.enter('input[aria-label="Correction reason"]', "Synthetic browser correction")
        await browser.click("Save audited correction")
        await browser.text("Attendance correction saved and audited.")

        await browser.command("Page.navigate", url=origin + "/#instructor")
        await browser.text("Official examinations")
        assert await browser.select_labeled("Course", kits_course["id"])
        await browser.enter('main input[name="title"]', "Synthetic KITS browser exam")
        await browser.enter('main input[name="type"]', "Unit test")
        await browser.enter('main input[name="maximum"]', "10")
        await browser.click("Create examination")
        await browser.text("Synthetic KITS browser exam · draft")
        await browser.upload('input[accept=".pdf,.docx,.txt"]', exam_files[0])
        await browser.text("Extracted 1 questions from", timeout=120)
        await browser.click("Suggest mappings with Groq")
        await browser.text("Received 1 suggestions", timeout=180)
        mapping = await browser.evaluate("""(() => {
            const field = [...document.querySelectorAll('fieldset')].find(item =>
                item.querySelector('legend')?.textContent.trim() === 'Question 1' && item.querySelectorAll('select').length === 3);
            if (!field) return null;
            const selects = [...field.querySelectorAll('select')];
            return {
                unitId: selects[0].value,
                unitTitle: selects[0].selectedOptions[0]?.textContent,
                topicId: selects[1].value,
                topicTitle: selects[1].selectedOptions[0]?.textContent,
                outcomeId: selects[2].value,
                outcomeTitle: selects[2].selectedOptions[0]?.textContent,
                optionCounts: selects.map(select => select.options.length),
            };
        })()""")
        assert mapping and mapping["unitId"] and mapping["topicId"] and mapping["outcomeId"], (
            "Groq must suggest authorized unit, topic, and outcome mappings."
        )
        assert mapping["topicId"] == kits_course["topics"][0]["id"], (
            "The live mapping must resolve to the course topic described in the synthetic paper."
        )
        assert all(count > 1 for count in mapping["optionCounts"]), mapping
        assert await browser.evaluate("""(() => {
            const field = [...document.querySelectorAll('fieldset')].find(item =>
                item.querySelector('legend')?.textContent.trim() === 'Question 1' && item.querySelectorAll('select').length === 3);
            const maximum = field?.querySelector('input[type=number]');
            if (!maximum) return false;
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(maximum, '10');
            maximum.dispatchEvent(new Event('input', {bubbles:true}));
            maximum.dispatchEvent(new Event('change', {bubbles:true}));
            return true;
        })()"""), "question maximum marks input"
        assert await browser.evaluate("""(() => {
            const field = [...document.querySelectorAll('fieldset')].find(item =>
                item.querySelector('legend')?.textContent.trim() === 'Question 1' && item.querySelectorAll('select').length === 3);
            const confirmation = field?.querySelector('input[type=checkbox]');
            if (!confirmation) return false;
            if (!confirmation.checked) confirmation.click();
            return confirmation.checked;
        })()"""), "confirm the faculty-reviewed question mapping"
        await browser.click("Save mappings")
        await browser.text("Question mappings saved.")
        await browser.upload('input[accept=".csv,.xlsx,text/csv"]', exam_files[1])
        await browser.wait("""(() => {
            const button = [...document.querySelectorAll('button')].find(item => item.textContent.trim() === 'Preview marks');
            return button && !button.disabled;
        })()""", "XLSX marks parsed")
        await browser.click("Preview marks")
        await browser.text("SYNTHETIC-001 · 2/10")
        await browser.click("Save reviewed marks")
        await browser.text("1 marks saved.")
        await browser.click("Publish results")
        await browser.text("Results published.")
        after_publish(mapping)
        print(
            "Browser uploaded a PDF, obtained live Groq syllabus mappings, confirmed them, "
            "imported XLSX marks and published an official result.",
            flush=True,
        )
        assert not browser.errors, browser.errors

        await login("student", "Student")
        await browser.command("Page.navigate", url=origin + "/#attendance")
        await browser.text("Your attendance")
        await browser.text("1 absent")
        await browser.command("Page.navigate", url=origin + "/#dashboard")
        await browser.text("Synthetic KITS browser exam")
        await browser.text("Official result: 2/10")
        await browser.text("Verified topic performance")
        await browser.text(mapping["topicTitle"])
        await browser.click("Practice topic in Tutor")
        await browser.wait(
            'document.querySelector("textarea[placeholder*=\\"academic question\\"]") !== null',
            "targeted Tutor composer",
        )
        prompt = f"Explain {mapping['topicTitle']} in the context of my weak published examination result. Give one short revision example."
        await browser.enter('textarea[placeholder*="academic question"]', prompt)
        await browser.evaluate(
            'document.querySelector("textarea[placeholder*=\\"academic question\\"]").closest("form").requestSubmit()'
        )
        await browser.wait("""(() => {
            const messages = [...document.querySelectorAll('main .whitespace-pre-wrap')];
            return messages.length >= 2 && !document.body.innerText.includes('Preparing response...')
                && document.querySelector('textarea[placeholder*="academic question"]')?.value === ''
                && messages[messages.length - 1].textContent.trim().length >= 80;
        })()""", "live targeted Tutor response", timeout=180)
        tutor_response = await browser.evaluate("""(() => {
            const messages = [...document.querySelectorAll('main .whitespace-pre-wrap')];
            return {length: messages[messages.length - 1].textContent.trim().length};
        })()""")
        assert tutor_response["length"] >= 80
        print("Browser verified a live Tutor explanation launched from official weak-topic evidence.", flush=True)
        await browser.command("Page.navigate", url=origin + "/#dashboard")
        await browser.text("Start practice for " + mapping["topicTitle"])
        await browser.click("Start practice for " + mapping["topicTitle"])
        await browser.text("Assignment Generation Agent")
        await browser.wait(
            f"""(() => document.querySelector('main select')?.value === {json.dumps(kits_course["id"])}
                && [...document.querySelectorAll('main input[type=checkbox]')].some(input => input.checked))()""",
            "official weak topic preselected for secure practice",
        )
        await browser.click("Generate Assignment")
        await browser.wait("""(() => new Set(
            [...document.querySelectorAll('main input[type=radio]')].map(input => input.name)
        ).size === 5)()""", "five targeted assignment questions", timeout=180)
        selected_answers = await browser.evaluate("""(() => {
            const names = [...new Set([...document.querySelectorAll('main input[type=radio]')].map(input => input.name))];
            for (const name of names) {
                [...document.querySelectorAll('main input[type=radio]')].find(input => input.name === name)?.click();
            }
            return names.length;
        })()""")
        assert selected_answers == 5
        await browser.click("Submit assignment")
        await browser.click("Confirm submission")
        await browser.text("Published results", timeout=180)
        await browser.command("Page.navigate", url=origin + "/#planner")
        await browser.text("Study Planner & Goal Tracking")
        await browser.text("Review " + mapping["topicTitle"])
        print("Browser completed targeted practice and found the official revision task in Study Planner.", flush=True)
        await browser.wait("""(() => {
            const control = document.querySelector('button[aria-label="Notifications"]');
            if (!control) return false;
            control.click();
            return true;
        })()""", "open student notifications")
        await browser.text("Synthetic browser announcement")
        await browser.command("Page.navigate", url=origin + "/#projects")
        await browser.wait("""(() => {
            const project = [...document.querySelectorAll('button')].find(button =>
                button.textContent.includes('Browser guide project'));
            if (!project) return false;
            project.click();
            return true;
        })()""", "student opens approved project")
        await browser.text("Browser guide approval")

        await login("faculty", "Faculty")
        await browser.command("Page.navigate", url=origin + "/#instructor")
        assert await browser.select_labeled("Course", kits_course["id"])
        await browser.wait("""(() => {
            const label = [...document.querySelectorAll('main label')].find(item =>
                item.querySelector('select') && item.childNodes[0]?.textContent?.trim() === 'Examination');
            return [...(label?.querySelector('select')?.options || [])]
                .some(option => option.textContent.includes('Synthetic KITS browser exam'));
        })()""", "published examination available for correction")
        assert await browser.select_labeled_option_text("Examination", "Synthetic KITS browser exam")
        await browser.enter('input[aria-label="Correction reason"]', "Synthetic browser marks correction")
        await browser.upload('input[accept=".csv,.xlsx,text/csv"]', exam_files[2])
        await browser.wait("""(() => {
            const button = [...document.querySelectorAll('button')].find(item => item.textContent.trim() === 'Preview marks');
            return button && !button.disabled;
        })()""", "corrected XLSX marks parsed")
        await browser.click("Preview marks")
        await browser.text("SYNTHETIC-001 · 10/10")
        await browser.click("Save reviewed marks")
        await browser.text("1 marks saved.")
        await browser.text("Synthetic browser marks correction")
        print("Browser corrected published marks with an audit reason.", flush=True)
        await login("student", "Student")
        await browser.command("Page.navigate", url=origin + "/#dashboard")
        await browser.text("Synthetic KITS browser exam")
        await browser.text("Official result: 10/10")
        has_weak_action = await browser.evaluate(f"""(() => {{
            const row = [...document.querySelectorAll('li')].find(item => item.textContent.includes({json.dumps(mapping["topicTitle"])}));
            return !!row?.querySelector('button[aria-label="Practice topic in Tutor"]');
        }})()""")
        assert not has_weak_action, "A corrected full-mark result must no longer expose a weak-topic practice action."
        assert not browser.errors, browser.errors
        failed = [item for item in browser.requests if item[1] >= 400]
        assert not failed, failed
        print("Faculty correction recalculated official marks and removed the corrected exam's weak-topic action.", flush=True)
        return mapping


async def verify_kits_dashboard(origin, debugger, accounts, courses, exam_titles):
    import websockets
    from scripts.test_learning_browser import Browser, wait_http

    page = next(item for item in wait_http(debugger + "/json/list").json() if item["type"] == "page")
    async with websockets.connect(page["webSocketDebuggerUrl"], max_size=32_000_000, ping_interval=None) as connection:
        browser = Browser(connection)
        for domain in ("Runtime", "Page", "Network"):
            await browser.command(domain + ".enable")
        await browser.command("Storage.clearDataForOrigin", origin=origin, storageTypes="all")
        await browser.command("Page.navigate", url=f"{origin}/login?browserCheck={uuid4().hex}#login/student")
        await browser.wait("document.querySelector('input[type=email]') !== null", "student login after exam analysis")
        await browser.enter("input[type=email]", accounts["student"][0])
        await browser.enter("input[type=password]", accounts["student"][1])
        await browser.click("Sign In to Student Portal")
        await browser.wait("document.querySelector('input[type=email]') === null", "student signed in")
        await browser.command("Page.navigate", url=origin + "/#dashboard")
        await browser.text("Official examination results")
        for course in courses:
            await browser.text(course["title"])
        for title in exam_titles:
            await browser.text(title)
        counts = await browser.evaluate("""(() => {
            const section = [...document.querySelectorAll('main h2')].find(item =>
                item.textContent.trim() === 'Official examination results')?.parentElement;
            return {
                results: section?.querySelectorAll('article').length || 0,
                subjectPerformance: !!section?.querySelector('[aria-label="Subject performance"]'),
                topicEvidence: !!section?.querySelector('[aria-label="Verified topic performance"]'),
                outcomes: section?.innerText.includes('Course outcome evidence') || false,
            };
        })()""")
        assert counts["results"] >= len(exam_titles), counts
        assert counts["subjectPerformance"] and counts["topicEvidence"] and counts["outcomes"], counts
        assert not browser.errors, browser.errors
        failed = [item for item in browser.requests if item[1] >= 400]
        assert not failed, failed
        print(
            f"Student dashboard shows {counts['results']} official exam results, course performance, "
            "confirmed topic evidence, and course-outcome evidence.",
            flush=True,
        )


def main():
    status_args = ["supabase", "status", "-o", "json"]
    workdir = os.environ.get("PILOT_TEST_SUPABASE_WORKDIR")
    if workdir:
        status_args.extend(["--workdir", workdir])
    status = subprocess.run(status_args, capture_output=True, text=True, check=True)
    local = json.loads(status.stdout)
    base = local["API_URL"]
    address = urlsplit(base)
    if address.hostname not in {"127.0.0.1", "localhost", "::1"} or (
        not workdir and address.port != 54321
    ):
        raise RuntimeError("This test requires disposable local Supabase.")
    anon, secret = local["ANON_KEY"], local["SERVICE_ROLE_KEY"]
    os.environ.update(
        APP_ENV="development", NODE_ENV="development", DEMO_MODE="false",
        SUPABASE_URL=base, SUPABASE_PUBLISHABLE_KEY=anon, SUPABASE_SECRET_KEY=secret,
    )
    from scripts.test_local_assignments import sql

    service = {"apikey": secret, "Authorization": "Bearer " + secret}
    kits_source_courses = load_kits_curriculum() if "--browser" in sys.argv else []
    with httpx.Client(timeout=90) as client, ExitStack() as cleanup:
        accounts = {}

        def account(role=None):
            email, password = f"remediation-{uuid4().hex}@example.test", uuid4().hex
            if role:
                accounts[role] = email, password
            response = client.post(base + "/auth/v1/admin/users", headers=service, json={
                "email": email, "password": password, "email_confirm": True,
            })
            response.raise_for_status()
            user_id = str(UUID(response.json()["id"]))
            cleanup.callback(client.delete, base + f"/auth/v1/admin/users/{user_id}", headers=service)
            response = client.post(base + "/auth/v1/token?grant_type=password", headers={"apikey": anon},
                                   json={"email": email, "password": password})
            response.raise_for_status()
            return user_id, {"Authorization": "Bearer " + response.json()["access_token"]}

        student, student_headers = account("student")
        faculty, faculty_headers = account("faculty")
        outsider, outsider_headers = account()
        other_faculty, other_faculty_headers = account()
        admin, admin_headers = account("admin")
        course, institution, problem, subject = (str(uuid4()) for _ in range(4))
        cleanup.callback(sql, f"delete from public.projects where institution_id='{institution}';"
                         f"delete from public.attendance_corrections where session_id in "
                         f"(select id from public.attendance_sessions where course_id='{course}');"
                         f"delete from public.attendance_sessions where course_id='{course}';"
                         f"delete from public.coding_problems where id='{problem}';"
                         f"delete from public.courses where id='{course}';"
                         f"delete from public.subjects where id='{subject}';"
                         f"delete from public.institutions where id='{institution}';")
        sql(f"""
            insert into public.institutions(id,name,code,created_by)
            values ('{institution}','Synthetic remediation','qa-{institution[:8]}','{admin}');
            update public.profiles set institution_id='{institution}',is_approved=true,
              role=case when id in ('{faculty}','{other_faculty}') then 'faculty'
                        when id='{admin}' then 'admin' else 'student' end,
              full_name=case when id='{student}' then 'Synthetic Student' else full_name end,
              roll_number=case when id='{student}' then 'SYNTHETIC-001' else roll_number end
              where id in ('{student}','{faculty}','{other_faculty}','{admin}');
            update public.profiles set is_approved=true where id='{outsider}';
            insert into public.subjects(id,code,title) values ('{subject}','QA','Synthetic computing');
            insert into public.courses(id,institution_id,instructor_id,subject_id,code,title,topics)
            values ('{course}','{institution}','{faculty}','{subject}','QA','Synthetic grounding',
                    '[{{"id":"loops","title":"Loops"}}]');
            insert into public.enrollments(student_id,course_id,status)
            values ('{student}','{course}','active');
            insert into public.student_progress(student_id,course_id,topic_id,topic_title,mastery_score,total_attempts)
            values ('{student}','{course}','loops','Loops',40,2);
            insert into public.coding_problems(id,slug,course_id,title,topic_tag,difficulty,description,starter_code)
            values ('{problem}','lab-{problem}','{course}','Synthetic coding problem','loops','Easy',
                    'Repeat a bounded operation','{{"python":"pass","javascript":"// sample"}}');
            insert into public.coding_test_cases(problem_id,input,expected,is_hidden)
            values ('{problem}','visible input','visible output',false),('{problem}','private input','private output',true);
        """)
        kits_courses = seed_kits_curriculum(
            sql, institution, faculty, student, kits_source_courses,
        ) if kits_source_courses else []
        if kits_courses:
            kits_course_ids = ",".join(sql_literal(item["id"]) for item in kits_courses)
            kits_subject_ids = ",".join(sql_literal(item["subjectId"]) for item in kits_courses)
            cleanup.callback(sql, f"""
                delete from public.tasks where owner_id='{student}' and course_id in ({kits_course_ids});
                delete from public.official_examinations where course_id in ({kits_course_ids});
                delete from public.courses where id in ({kits_course_ids});
                delete from public.subjects where id in ({kits_subject_ids});
            """)
            assert sql(f"select count(*) from public.course_units where course_id in ({kits_course_ids});") == "24"
            assert sql(f"select count(*) from public.course_outcomes where course_id in ({kits_course_ids});") == "24"
            assert sql(f"select count(*) from public.enrollments where student_id='{student}' and course_id in ({kits_course_ids});") == "6"

        api_port, ai_port, ui_port, debug_port = (free_port() for _ in range(4))
        node, ai = f"http://127.0.0.1:{api_port}", f"http://127.0.0.1:{ai_port}"
        ui, debugger = f"http://127.0.0.1:{ui_port}", f"http://127.0.0.1:{debug_port}"
        env = dict(os.environ, PORT=str(api_port), AI_SERVICE_URL=ai, CORS_ORIGINS=ui,
                   SECURE_ASSIGNMENTS_ENABLED="true",
                   VITE_API_BASE_URL=node + "/api/v1", VITE_SUPABASE_URL=base,
                   VITE_SUPABASE_PUBLISHABLE_KEY=anon, VITE_DEMO_MODE="false")
        service_processes = []
        telemetry = cleanup.enter_context(TemporaryFile()) if {"--browser", "--live-learning"}.intersection(sys.argv) else None
        if telemetry:
            def report_telemetry():
                telemetry.seek(0)
                stages = {}
                for line in telemetry.read().splitlines():
                    try:
                        event = json.loads(line)
                    except ValueError:
                        continue
                    if event.get("message") == "agent execution":
                        key = (event.get("agent"), event.get("execution_status"))
                        stages[key] = stages.get(key, 0) + 1
                print("Canonical execution log counts:", sorted(stages.items()), flush=True)
            cleanup.callback(report_telemetry)
        for command, url in (
            ([sys.executable, "-m", "uvicorn", "ai_service.app.main:app", "--host", "127.0.0.1",
              "--port", str(ai_port)], ai + "/health"),
            (["node", "server.js"], node + "/api/v1/health"),
        ):
            output = telemetry if telemetry and command[0] == sys.executable else subprocess.DEVNULL
            process = subprocess.Popen(command, env=env, stdout=output, stderr=output)
            cleanup.callback(stop, process)
            service_processes.append(process.pid)
            for _ in range(100):
                if process.poll() is not None:
                    raise RuntimeError("Application process exited during startup.")
                try:
                    if client.get(url).is_success:
                        break
                except httpx.TransportError:
                    pass
                time.sleep(0.5)
            else:
                raise RuntimeError("Application process did not become ready.")

        if "--capacity-only" in sys.argv:
            from concurrent.futures import ThreadPoolExecutor
            from statistics import median
            from threading import Barrier

            from scripts.pilot_memory import working_set_sampler

            participants = [account() for _ in range(20)]
            members = ",".join(f"'{actor}'" for actor, _ in participants)
            sql(f"""
                update public.profiles set institution_id='{institution}',is_approved=true
                    where id in ({members});
                insert into public.enrollments(student_id,course_id,status)
                    select id,'{course}','active' from public.profiles where id in ({members});
            """)
            watch = working_set_sampler(service_processes)
            previous_start = None
            for size in (1, 5, 10, 20):
                if previous_start is not None:
                    # Start each wave after the previous wave's rolling budget has expired.
                    time.sleep(max(0, 63 - (time.perf_counter() - previous_start)))
                barrier = Barrier(size)

                def probe(headers):
                    barrier.wait(timeout=10)
                    started = time.perf_counter()
                    response = client.post(node + "/api/v1/agents/execute", headers=headers, json={
                        "task_type": "knowledge_graph", "course_id": course,
                    })
                    return response.status_code, time.perf_counter() - started

                previous_start = time.perf_counter()
                with watch(f"Capacity {size}"), ThreadPoolExecutor(max_workers=size) as workers:
                    samples = list(workers.map(probe, [headers for _, headers in participants[:size]]))
                statuses = [status for status, _ in samples]
                timings = [duration for _, duration in samples]
                completed = [duration for status, duration in samples if status == 200]
                failures = len(statuses) - statuses.count(200) - statuses.count(429)
                completion_median = f"{median(completed):.2f}s" if completed else "unavailable"
                print(f"Capacity {size}: {statuses.count(200)} completed, {statuses.count(429)} limited, "
                      f"0 queued, {failures} unexpected failures, "
                      f"p50 {median(timings):.2f}s, max {max(timings):.2f}s, "
                      f"completion p50 {completion_median}.", flush=True)
                assert 200 in statuses and set(statuses) <= {200, 429}
            return

        monitor = None
        if "--measure" in sys.argv:
            from scripts.pilot_memory import working_set_sampler
            monitor = working_set_sampler(service_processes)
        measured = {"Faculty indexes material", "Live grounded Tutor", "Live Groq assignment generation"}

        def request(label, method, path, headers, expected=200, origin=node, **kwargs):
            started = time.perf_counter()
            with monitor(label) if monitor and label in measured else nullcontext():
                response = client.request(method, origin + "/api/v1" + path, headers=headers, **kwargs)
            if label in measured:
                print(f"{label}: {(time.perf_counter() - started):.2f} s", flush=True)
            print(f"{label}: HTTP {response.status_code}", flush=True)
            if response.status_code != expected:
                raise AssertionError((label, response.status_code, response.text[:300]))
            return response.json() if response.content else None

        def publish_synthetic_exam(course_row, title, question_count, marks, topic_id=None):
            topic = next(
                item for item in course_row["topics"]
                if item["id"] == (topic_id or course_row["topics"][0]["id"])
            )
            outcome = course_row["outcomes"][0]
            exam = request(
                title, "POST", f"/faculty/courses/{course_row['id']}/official-examinations",
                faculty_headers, 201,
                json={
                    "title": title,
                    "examinationType": "Synthetic unit test",
                    "maximumMarks": question_count * 10,
                    "requestKey": str(uuid4()),
                },
            )
            questions = [{
                "questionNumber": number,
                "questionText": f"Synthetic verified question {number} for {topic['title']}.",
                "maximumMarks": 10,
                "courseUnitId": topic["unitId"],
                "courseOutcomeId": outcome["id"],
                "topicId": topic["id"],
                "topicTitle": topic["title"],
                "mappingConfirmed": True,
            } for number in range(1, question_count + 1)]
            request(
                title + " mappings", "PUT",
                f"/faculty/official-examinations/{exam['id']}/questions",
                faculty_headers, json={"questions": questions},
            )
            csv_rows = [
                ",".join(["roll_number", *(f"Q{number}" for number in range(1, question_count + 1))]),
                ",".join(["SYNTHETIC-001", *(str(value) for value in marks)]),
            ]
            request(
                title + " marks", "POST",
                f"/faculty/official-examinations/{exam['id']}/marks/import",
                faculty_headers, 201,
                json={
                    "csv": "\n".join(csv_rows),
                    "requestKey": str(uuid4()),
                    "preview": False,
                },
            )
            request(
                title + " publication", "POST",
                f"/faculty/official-examinations/{exam['id']}/publish",
                faculty_headers,
            )
            return exam["id"]

        kits_exam_titles = []
        if kits_courses:
            for index, kits_course in enumerate(kits_courses):
                if index == 0:
                    continue
                first_title = f"Synthetic KITS Evidence A {kits_course['code']}"
                publish_synthetic_exam(kits_course, first_title, 2, [0, 0])
                kits_exam_titles.append(first_title)
                second_title = f"Synthetic KITS Evidence B {kits_course['code']}"
                publish_synthetic_exam(kits_course, second_title, 1, [0])
                kits_exam_titles.append(second_title)
            assert sql(
                f"select count(*) from public.official_exam_learning_evidence "
                f"where student_id='{student}' and course_id in ({kits_course_ids});"
            ) == "10"

        plan = request("Planner prioritizes verified weak topic", "POST", "/planner/optimize", student_headers,
                       json={"examFocusCourseId": course, "dailyTargetHours": 0.25})
        assert plan[0]["topic"] == "Loops" and plan[0]["estimatedMinutes"] == 15
        assert "40% mastery" in plan[0]["reason"]
        request("Outsider cannot plan for course", "POST", "/planner/optimize", outsider_headers, 404,
                json={"examFocusCourseId": course})
        problems = request("Coding Lab problem list", "GET", "/lab/problems", student_headers)
        selected_problem = next(item for item in problems if item["id"] == problem)
        assert set(selected_problem["starterCode"]) == {"python", "javascript"}
        assert [case["input"] for case in selected_problem["testCases"]] == ["visible input"]
        request("Coding Lab preserves disabled execution", "POST", "/lab/execute", student_headers, 503,
                json={"problemId": problem, "language": "javascript", "code": "// synthetic submission"})
        assert sql(f"select language || ':' || status from public.coding_submissions where problem_id='{problem}';") == "javascript:unavailable"

        guides = request("Eligible guide", "GET", "/projects/guide-options", student_headers)
        course_guides = [item for item in guides if item["courseId"] == course]
        assert [(item["courseId"], item["guideId"]) for item in course_guides] == [(course, faculty)]
        project = {"title": "Synthetic review", "courseId": course}
        request("Unallocated faculty rejected", "POST", "/projects", student_headers, 403,
                json={**project, "guideId": other_faculty})
        project = request("Project and guide created", "POST", "/projects", student_headers, 201,
                          json={**project, "guideId": faculty})
        project_path = "/projects/" + str(UUID(project["id"]))
        assert project["guide_id"] == faculty
        assert any(item["id"] == project["id"] for item in request(
            "Guide sees assigned project", "GET", "/projects", faculty_headers))
        request("Unallocated faculty cannot review", "POST", project_path + "/feedback", other_faculty_headers, 404,
                json={"decision": "approved", "content": "Unauthorized review"})
        request("Assigned guide feedback", "POST", project_path + "/feedback", faculty_headers, 201,
                json={"decision": "approved", "content": "Synthetic guide approval"})
        details = request("Student reads guide approval", "GET", project_path, student_headers)
        assert details["status"] == "approved" and details["guide_name"] and details["feedback"]
        assert sql(f"select count(*) from public.audit_logs where entity_id='{project['id']}' "
                   "and action='project.guide_assigned';") == "1"
        allocation = f"/admin/courses/{course}/assignment"
        request("Admin changes course allocation", "PATCH", allocation, admin_headers,
                json={"facultyId": other_faculty})
        request("Admin reassigns project guide", "PATCH", project_path + "/guide", admin_headers,
                json={"guideId": other_faculty})
        assert request("New guide reads project", "GET", project_path, other_faculty_headers)["guide_id"] == other_faculty
        request("Former guide loses project access", "GET", project_path, faculty_headers, 404)
        request("Admin restores course allocation", "PATCH", allocation, admin_headers,
                json={"facultyId": faculty})

        material = request("Faculty upload", "POST", f"/courses/{course}/materials", faculty_headers, 201,
                           files={"file": ("audit.txt", b"The fictional Larkspur checkpoint code is AZURE-614.", "text/plain")},
                           data={"title": "Synthetic Larkspur handout", "category": "syllabus", "publish": "false"})
        cleanup.callback(client.delete, node + "/api/v1/course-materials/" + material["id"], headers=faculty_headers)
        document = str(UUID(material["documentId"]))
        ingest = {"document_id": document, "course_id": course}
        request("Unallocated faculty cannot index", "POST", "/documents/ingest", other_faculty_headers, 404, json=ingest)
        indexed = request("Faculty indexes material", "POST", "/documents/ingest", faculty_headers, json=ingest)
        assert indexed["chunks_count"] > 0
        print(f"Index model: {indexed['embedding_model']}", flush=True)
        if indexed["embedding_model"] != "lexical-only":
            generation = sql(f"select active_generation from public.documents where id='{document}';")
            assert request("Duplicate faculty indexing is idempotent", "POST", "/documents/ingest",
                           faculty_headers, json=ingest) == indexed
            assert sql(f"select active_generation from public.documents where id='{document}';") == generation
        search = {"query": "Larkspur checkpoint", "course_id": course}
        request("Outside student cannot search", "POST", "/rag/search", outsider_headers, 403, origin=ai, json=search)
        draft = request("Enrolled student searches before publication", "POST", "/rag/search", student_headers,
                        origin=ai, json=search)
        assert not any(item["document_id"] == document for item in draft["results"])
        request("Faculty publishes indexed handout", "PATCH", f"/course-documents/{document}/publication",
                faculty_headers, json={"published": True})
        request("Unallocated faculty cannot retrieve course material", "GET",
                "/course-materials/" + material["id"] + "/download", other_faculty_headers, 404)
        result = request("Enrolled student searches", "POST", "/rag/search", student_headers, origin=ai, json=search)
        assert any(item["document_id"] == document for item in result["results"])
        print(f"Retrieval mode: {result['retrieval_mode']}", flush=True)
        lexical = client.post(base + "/rest/v1/rpc/search_document_chunks",
                              headers={"apikey": anon, **student_headers}, json={
                                  "search_text": search["query"], "target_course_id": course,
                              })
        assert lexical.is_success and any(item["document_id"] == document for item in lexical.json())
        print("Published handout returned by lexical retrieval.", flush=True)
        if "--browser" in sys.argv:
            profile = cleanup.enter_context(TemporaryDirectory(ignore_cleanup_errors=True))
            edge = Path(os.environ["ProgramFiles(x86)"]) / "Microsoft/Edge/Application/msedge.exe"
            for command in (
                ["node", "node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", str(ui_port), "--strictPort"],
                [str(edge), "--headless=new", "--disable-gpu", "--no-first-run", "--window-size=1440,1000",
                 f"--remote-debugging-port={debug_port}", f"--user-data-dir={profile}", "about:blank"],
            ):
                process = subprocess.Popen(command, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                cleanup.callback(stop, process)
            from scripts.test_learning_browser import wait_http

            wait_http(ui)
            exam_folder = cleanup.enter_context(TemporaryDirectory())
            exam_files = write_synthetic_exam_files(exam_folder, kits_courses[0])

            def seed_primary_support_exam(mapping):
                title = "Synthetic KITS Evidence A " + kits_courses[0]["code"]
                publish_synthetic_exam(kits_courses[0], title, 2, [10, 10], mapping["topicId"])
                kits_exam_titles.append(title)

            browser_mapping = asyncio.run(
                verify_browser(
                    ui, debugger, accounts, course, kits_courses[0], exam_files,
                    seed_primary_support_exam,
                ),
            )
            kits_exam_titles.append("Synthetic KITS browser exam")
            paper_response = client.get(
                base + "/rest/v1/examination_papers",
                headers=service,
                params={
                    "select": "bucket_id,object_path",
                    "course_id": "eq." + kits_courses[0]["id"],
                },
            )
            paper_response.raise_for_status()
            papers = paper_response.json()
            assert papers and all(item.get("bucket_id") and item.get("object_path") for item in papers)

            def remove_exam_paper_objects():
                from urllib.parse import quote

                for paper in papers:
                    object_url = (
                        base + "/storage/v1/object/" + quote(paper["bucket_id"], safe="")
                        + "/" + quote(paper["object_path"], safe="/")
                    )
                    response = client.delete(object_url, headers=service)
                    if not response.is_success:
                        raise RuntimeError("Synthetic examination-paper cleanup failed.")

            cleanup.callback(remove_exam_paper_objects)
            for index, kits_course in enumerate(kits_courses):
                personalized = request(
                    "KITS personalized analysis " + kits_course["code"],
                    "POST", "/agents/personalized-learning", student_headers,
                    origin=ai, json={"course_id": kits_course["id"]},
                )
                data = personalized["data"]
                steps = {item["agent_id"] for item in personalized["agent_steps"]}
                assert {
                    "coordinator", "student_modeling", "knowledge_tracing",
                    "learning_analytics", "recommendation", "knowledge_graph", "explainability",
                } <= steps, steps
                assert data["profile"]["enrolledCourses"] == [{
                    "courseId": kits_course["id"],
                    "courseCode": kits_course["code"],
                    "title": kits_course["title"],
                }]
                assert data["profile"]["verifiedAcademicRecordCount"] == 2
                assert len(data["analytics"]["officialExaminations"]) == 2
                assert len(data["mastery"]["officialTopicEvidence"]) == 2
                assert all(row["topic_evidence"] for row in data["analytics"]["officialExaminations"])
                assert any(
                    evidence["source"] == "published official examination evidence"
                    for evidence in data["explainability"]["evidence"]
                )
                assert data["analytics"]["aiPractice"]["source"] == "AI-generated practice assessments"
                if index == 0:
                    assert data["analytics"]["aiPractice"]["attemptCount"] >= 1
                else:
                    assert data["analytics"]["aiPractice"]["attemptCount"] == 0

                graph = request(
                    "KITS knowledge graph " + kits_course["code"],
                    "POST", "/agents/execute", student_headers,
                    origin=ai,
                    json={"task_type": "knowledge_graph", "course_id": kits_course["id"]},
                )
                graph_data = graph["data"]
                assert len(graph_data["concepts"]) == len(kits_course["topics"])
                assert graph_data["outcomeRelationships"]
                mapped_concept = next(
                    concept for concept in graph_data["concepts"]
                    if concept["title"] == kits_course["topics"][0]["title"]
                )
                assert any(
                    edge["topicId"] == mapped_concept["id"]
                    for edge in graph_data["outcomeRelationships"]
                )
                if index:
                    recommendation = request(
                        "KITS official evidence recommendation " + kits_course["code"],
                        "GET", "/agents/recommendations?course_id=" + kits_course["id"],
                        student_headers, origin=ai,
                    )["data"]["recommendations"]
                    supported = next(
                        (item for item in recommendation
                         if item["topicId"] == kits_course["topics"][0]["id"]),
                        None,
                    )
                    assert supported and supported["evidence"]["source"] == "official examination"
                    assert supported["evidence"]["questionCount"] == 3
                    assert len(supported["evidence"]["examinationIds"]) == 2

            assert browser_mapping["topicId"] == kits_courses[0]["topics"][0]["id"]
            assert sql(
                f"select case when e.marks=10 and e.maximum_marks=10 "
                f"and (e.topic_evidence->0->>'marks')::numeric=10 then 'recalculated' else 'invalid' end "
                f"from public.official_exam_learning_evidence e "
                f"join public.official_examinations x on x.id=e.examination_id "
                f"where x.course_id='{kits_courses[0]['id']}' and x.title='Synthetic KITS browser exam';"
            ) == "recalculated"
            assert sql(
                f"select count(*) from public.official_exam_mark_audit a "
                f"join public.official_examinations x on x.id=a.examination_id "
                f"where x.course_id='{kits_courses[0]['id']}' and x.title='Synthetic KITS browser exam' "
                "and a.correction_reason='Synthetic browser marks correction';"
            ) == "1"
            assert sql(
                f"select metadata->>'active' from public.tasks where owner_id='{student}' "
                f"and legacy_collection='official_exam_review' "
                f"and metadata->>'courseId'={sql_literal(kits_courses[0]['id'])} "
                f"and metadata->>'topicId'={sql_literal(browser_mapping['topicId'])};"
            ) == "false"
            assert sql(
                f"select count(*) from public.student_agent_records where owner_id='{student}' "
                f"and course_id='{kits_courses[0]['id']}' and record_type='practice_submissions';"
            ) == "1"
            assert sql(
                f"select count(*) from public.student_agent_records where owner_id='{student}' "
                f"and course_id='{kits_courses[0]['id']}' and record_type='concept_mastery';"
            ) != "0"
            asyncio.run(verify_kits_dashboard(ui, debugger, accounts, kits_courses, kits_exam_titles))
            print(
                "Nine-agent KITS workflow verified: live Groq Tutor, Assessment, and question mapping; "
                "deterministic analytics; verified mastery evidence; graph relationships; official-evidence "
                "recommendations and explainability across all six courses.",
                flush=True,
            )
            return

        session = request("Student creates Tutor session", "POST", "/chat/sessions", student_headers, 201,
                          json={"title": "Synthetic Tutor audit", "courseId": course})
        answer = request("Live grounded Tutor", "POST", "/agents/tutor", student_headers, json={
            "session_id": session["id"], "message": "According to the handout, what is the Larkspur checkpoint code?",
            "course_id": course, "use_documents": True,
        })
        assert "AZURE-614" in answer["content"]
        assert any(citation["document_id"] == document for citation in answer["citations"])
        print("Tutor cited the uploaded handout and returned the synthetic code.", flush=True)
        print("Tutor agent steps:", [step.get("agent_id") or step.get("agent") for step in answer["agent_steps"]])
        if "--live-learning" in sys.argv:
            start = time.perf_counter()
            key = str(uuid4())
            path = "/agents/assignments"
            attempt = request("Live Groq assignment generation", "POST", path, student_headers, 201, json={
                "requestId": key, "courseId": course, "topicIds": ["loops"], "difficulty": "Easy", "questionCount": 1,
            })
            print(f"Live assignment generation seconds: {time.perf_counter()-start:.2f}", flush=True)
            question = attempt["questions"][0]
            assert "correctOptionId" not in question
            attempt_path = path + "/" + str(UUID(attempt["id"]))
            result = request("Graded live generated assignment", "POST", attempt_path + "/submit", student_headers,
                             json={"revision": 0, "responses": {question["id"]: "A"}})
            assert result["status"] == "RESULTS_PUBLISHED" and result["result"]["accuracy"] in {0, 100}
            with monitor("Learning analysis") if monitor else nullcontext():
                request("Acknowledged live generated assignment", "POST", attempt_path + "/ack", student_headers)
                for _ in range(12):
                    analysis = request("Live assignment learning pipeline", "GET", "/agents/learning-analysis", student_headers)
                    if analysis["status"] == "COMPLETED":
                        break
                    time.sleep(2)
            assert analysis["status"] == "COMPLETED"
            assert analysis["assignments"][0]["id"] == attempt["id"]
            stages = {key: value["status"] for key, value in analysis["stages"].items()}
            assert len(stages) == 6 and set(stages.values()) == {"COMPLETED"}
            print("Learning stages:", stages, flush=True)
            graph = request("Knowledge Graph returns the enrolled topic", "POST", "/agents/execute", student_headers,
                            json={"task_type": "knowledge_graph", "course_id": course})
            print("Graph agent steps:", [step.get("agent_id") or step.get("agent") for step in graph["agent_steps"]])



if __name__ == "__main__":
    main()
