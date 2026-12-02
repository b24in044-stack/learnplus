"""Exercise the local assignment and learning workspaces in a real Edge browser."""
import asyncio
import base64
from contextlib import ExitStack
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from uuid import uuid4

import httpx
import websockets


class Browser:
    def __init__(self, connection):
        self.connection = connection
        self.counter = 0
        self.errors = []
        self.requests = []

    async def command(self, method, *, timeout=30, **params):
        self.counter += 1
        command_id = self.counter
        await self.connection.send(json.dumps({"id": self.counter, "method": method, "params": params}))
        deadline = time.monotonic() + timeout
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError(f"Browser command {method} timed out after {timeout}s.")
            try:
                raw_event = await asyncio.wait_for(self.connection.recv(), remaining)
            except asyncio.TimeoutError as error:
                raise TimeoutError(f"Browser command {method} timed out after {timeout}s.") from error
            event = json.loads(raw_event)
            if event.get("id") == command_id:
                if "error" in event:
                    raise RuntimeError(f"Browser command {method} failed.")
                return event.get("result", {})
            if event.get("method") == "Runtime.exceptionThrown":
                self.errors.append(event["params"]["exceptionDetails"].get("text", "Exception"))
            if event.get("method") == "Network.responseReceived":
                response = event["params"]["response"]
                if "/api/" in response["url"]:
                    self.requests.append((response["url"].split("?")[0], response["status"]))

    async def evaluate(self, expression):
        result = await self.command("Runtime.evaluate", expression=expression, returnByValue=True)
        if "exceptionDetails" in result:
            raise RuntimeError("Browser expression failed")
        return result["result"].get("value")

    async def wait(self, expression, description, timeout=45):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            value = await self.evaluate(expression)
            if value:
                return value
            await asyncio.sleep(.25)
        state = await self.evaluate("""({
          form: Array.from(document.querySelectorAll('main form input, main form select')).map(e => ({
            type: e.type, valid: e.validity.valid, checked: e.checked
          })),
          headings: Array.from(document.querySelectorAll('main h1, main h2')).map(e=>e.textContent),
          alerts: Array.from(document.querySelectorAll('main [role=alert]')).map(e=>e.textContent)
        })""")
        raise AssertionError(description, self.requests[-10:], self.errors, state)

    async def text(self, label, timeout=45):
        await self.wait(f"document.body.innerText.includes({json.dumps(label)})", label, timeout=timeout)

    async def click(self, label):
        await self.wait(
            "(() => {const el = [...document.querySelectorAll('button, a, summary')].find("
            f"e => e.textContent.trim() === {json.dumps(label)} && !e.disabled);"
            "if (!el) return false; el.click(); return true;})()",
            "Click " + label,
        )

    async def enter(self, selector, value):
        assert await self.evaluate(
            f"(() => {{const el = document.querySelector({json.dumps(selector)}); if (!el) return false;"
            "const proto = Object.getPrototypeOf(el);"
            f"Object.getOwnPropertyDescriptor(proto,'value').set.call(el,{json.dumps(value)});"
            "el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));"
            "return true;})()"
        ), selector

    async def upload(self, selector, path):
        document = await self.command("DOM.getDocument")
        field = await self.command(
            "DOM.querySelector",
            nodeId=document["root"]["nodeId"],
            selector=selector,
        )
        if not field.get("nodeId"):
            raise AssertionError(f"File input not found: {selector}")
        await self.command("DOM.setFileInputFiles", nodeId=field["nodeId"], files=[str(path)])

    async def select_labeled(self, label_text, value):
        return await self.evaluate(f"""(() => {{
            const label = [...document.querySelectorAll('main label')].find(item =>
                item.querySelector('select') && item.childNodes[0]?.textContent?.trim() === {json.dumps(label_text)});
            if (!label || ![...label.querySelector('select').options].some(option => option.value === {json.dumps(value)})) return false;
            const select = label.querySelector('select');
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, {json.dumps(value)});
            select.dispatchEvent(new Event('input', {{bubbles:true}}));
            select.dispatchEvent(new Event('change', {{bubbles:true}}));
            return true;
        }})()""")

    async def select_labeled_option_text(self, label_text, option_text):
        return await self.evaluate(f"""(() => {{
            const label = [...document.querySelectorAll('main label')].find(item =>
                item.querySelector('select') && item.childNodes[0]?.textContent?.trim() === {json.dumps(label_text)});
            if (!label) return false;
            const select = label.querySelector('select');
            const option = [...select.options].find(item => item.textContent.includes({json.dumps(option_text)}));
            if (!option) return false;
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, option.value);
            select.dispatchEvent(new Event('input', {{bubbles:true}}));
            select.dispatchEvent(new Event('change', {{bubbles:true}}));
            return true;
        }})()""")

    async def open_individual(self):
        await self.wait("""(() => {
            if ([...document.querySelectorAll('main h2')].some(e=>e.textContent === 'Individual assignment analysis')) return true;
            const point = document.querySelector('figure[aria-label="Assignment performance"] circle[tabindex]');
            point?.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
            return false;
        })()""", "open individual analysis from a performance point")
        await self.text("Individual assignment topic performance")

    async def screenshot(self, path):
        response = await self.command("Page.captureScreenshot", format="png", captureBeyondViewport=True)
        path.write_bytes(base64.b64decode(response["data"]))


def wait_http(url, timeout=75):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            response = httpx.get(url, timeout=6)
            if response.is_success:
                return response
        except httpx.TransportError:
            pass
        time.sleep(.25)
    raise RuntimeError("Local endpoint failed to start: " + url)


async def verify(actor, course, email, password, folder, origin, debugger):
    from scripts.test_local_assignments import sql

    endpoints = wait_http(debugger + "/json/list").json()
    page = next(item for item in endpoints if item["type"] == "page")
    async with websockets.connect(page["webSocketDebuggerUrl"], max_size=32_000_000, open_timeout=5,
                                  ping_interval=None) as connection:
        browser = Browser(connection)
        for domain in ("Runtime", "Page", "Network"):
            await browser.command(domain + ".enable")
        await browser.command("Page.navigate", url=origin + "/login")
        await browser.wait("document.querySelector('input[type=email]') !== null", "login form", timeout=65)
        await browser.enter("input[type=email]", email)
        await browser.enter("input[type=password]", password)
        await browser.click("Sign In to Student Portal")
        await browser.text("Assignment Generation Agent")
        await browser.text("My courses")
        await browser.wait("""(() => {
            if (document.querySelector('main h1')?.textContent === 'Learning Agent') return true;
            const nav = [...document.querySelectorAll('nav[aria-label="Main navigation"] button')]
              .find(e => e.textContent.trim() === 'Learning Agent');
            if (location.hash !== '#learning-path') nav?.click();
            return false;
        })()""", "open Learning Agent after initial navigation")
        await browser.text("No completed assignments are eligible")
        await browser.click("Assignment Generation Agent")

        async def complete(correct):
            await browser.text("Generate Assignment")
            await browser.wait("document.querySelectorAll('form select')[0]?.options.length > 1", "authorized catalog")
            await browser.enter("form select", course)
            await browser.wait("document.querySelectorAll('form select').length >= 2", "difficulty selector")
            await browser.enter("form label:nth-of-type(2) select", "Easy")
            await browser.enter("input[type=number]", "1")
            await browser.wait("(() => {const topic = document.querySelector('form input[type=checkbox]'); if (!topic) return false; if (!topic.checked) topic.click(); return topic.checked;})()", "select topic")
            await browser.click("Generate Assignment")
            await browser.text("Submit assignment", timeout=100)
            if correct:
                assert await browser.evaluate("document.querySelector('input[type=radio]').click() || true")
            await browser.click("Submit assignment")
            await browser.click("Confirm submission")
            await browser.wait("document.querySelector('[aria-label=\"Published results\"]') !== null", "published result")
            await browser.text("100% accuracy" if correct else "0% accuracy")
            await browser.click("Open Learning Agent")

        await complete(True)
        print("Browser verified authentication, first generated assignment, published grade and acknowledgement.", flush=True)
        await browser.text("1 eligible assignments", timeout=90)
        for label in ("Assignment performance", "Subject-wise performance",
                      "Concept mastery distribution", "Topic strengths and weaknesses",
                      "Mastery improvement history", "Today’s learning priorities"):
            await browser.text(label)
        await browser.open_individual()
        print("Browser verified first learner revision and individual analysis.", flush=True)
        await browser.click("View Explanation")
        await browser.click("Practice This Topic")
        await browser.wait("document.querySelector('form input[type=checkbox]')?.checked", "practice topic preselection")
        await complete(False)
        print("Browser verified second generated assignment and published grade.", flush=True)
        await browser.text("2 eligible assignments", timeout=90)
        await browser.text("Analysis completed")
        sql(f"""update private.learning_analysis_runs set status='FAILED', stages=stages - 'explainability'
                 where student_id='{actor}' and status='COMPLETED';""")
        await browser.click("Refresh analysis")
        await browser.text("Analysis failed")
        await browser.click("Retry analysis")
        await browser.text("Analysis completed")
        await browser.open_individual()
        await browser.wait("document.querySelector('select[aria-label=\"Mastery history concept\"]')?.options.length > 1", "mastery history options")
        key = await browser.evaluate("document.querySelector('select[aria-label=\"Mastery history concept\"]').options[1].value")
        await browser.enter('select[aria-label="Mastery history concept"]', key)
        await browser.wait("document.querySelector('[aria-label=\"Mastery improvement history · estimated\"] circle[tabindex]') !== null", "persisted mastery history points")
        await browser.evaluate("document.querySelector('[aria-label=\"Assignment performance\"] circle[tabindex]').focus()")
        await browser.text("Assignment 1 · Synthetic computing")
        for chart in ("Subject-wise performance", "Individual assignment topic performance",
                      "Topic strengths and weaknesses · observed accuracy"):
            selector = json.dumps(f'figure[aria-label="{chart}"] button')
            await browser.wait(f"(() => {{ const bar=document.querySelector({selector}); if (!bar) return false; bar.focus(); return true; }})()", chart + " tooltip")
            await browser.wait(f"!!document.querySelector({selector})?.closest('figure').querySelector('[role=status]')", chart + " details")
        await browser.wait("""(() => {
            const level = [...document.querySelectorAll('figure[aria-label="Concept mastery distribution"] button')]
              .find(button => button.textContent.includes('developing'));
            if (!level) return false;
            level.click();
            return document.querySelector('select[aria-label="Mastery filter"]').value === 'DEVELOPING';
        })()""", "donut filters the mastery dashboard")
        await browser.enter('select[aria-label="Assignment status filter"]', 'COMPLETED')
        await browser.text("View Results")
        await browser.screenshot(folder / "learning-agent-desktop.png")
        await browser.command("Emulation.setDeviceMetricsOverride", width=390, height=844, deviceScaleFactor=1, mobile=True)
        await browser.wait("document.documentElement.scrollWidth <= innerWidth + 1", "mobile overflow")
        await browser.screenshot(folder / "learning-agent-mobile.png")
        await browser.click("Learn with Tutor")
        await browser.wait("[...document.querySelectorAll('textarea,input')].some(el=>el.value==='Loops')", "tutor topic context")
        await browser.command("Page.navigate", url=origin + "/#dashboard")
        await browser.text("2 eligible assignments")
        assert not browser.errors, browser.errors
        failed = [item for item in browser.requests if item[1] >= 400]
        assert not failed, failed
        print("Edge assignment generation, grading, evidence refresh, six charts, mobile layout, Tutor and practice navigation passed.")


def main():
    status_args = ["supabase", "status", "-o", "json"]
    workdir = os.environ.get("PILOT_TEST_SUPABASE_WORKDIR")
    if workdir:
        status_args.extend(["--workdir", workdir])
    status = subprocess.run(status_args, capture_output=True, text=True, check=True)
    local = json.loads(status.stdout)
    base = local["API_URL"]
    from urllib.parse import urlsplit

    endpoint = urlsplit(base)
    if endpoint.hostname not in {"127.0.0.1", "localhost", "::1"} or (
        not workdir and endpoint.port != 54321
    ):
        raise RuntimeError("The browser test requires disposable loopback Supabase.")
    os.environ.update(
        SUPABASE_URL=base,
        SUPABASE_PUBLISHABLE_KEY=local["ANON_KEY"],
        SUPABASE_SECRET_KEY=local["SERVICE_ROLE_KEY"],
    )
    from scripts.test_local_assignments import local_configuration, sql

    base, anon, service = local_configuration()
    api_port, ai_port, ui_port, debug_port = (free_port() for _ in range(4))
    node = f"http://127.0.0.1:{api_port}"
    ai_url = f"http://127.0.0.1:{ai_port}"
    ui = f"http://127.0.0.1:{ui_port}"
    debugger = f"http://127.0.0.1:{debug_port}"
    folder = Path("browser-artifacts")
    folder.mkdir(exist_ok=True)
    email, password = f"phase4-browser-{uuid4().hex}@example.test", uuid4().hex
    subject, course = uuid4(), uuid4()
    headers = {"apikey": service, "Authorization": "Bearer " + service}
    env = dict(os.environ, SUPABASE_URL=base, SUPABASE_PUBLISHABLE_KEY=anon, SUPABASE_SECRET_KEY=service,
               SUPABASE_SERVICE_ROLE_KEY=service, SECURE_ASSIGNMENTS_ENABLED="true", EMBEDDING_ENABLED="false",
               VITE_SUPABASE_URL=base, VITE_SUPABASE_PUBLISHABLE_KEY=anon, DEMO_MODE="false", VITE_DEMO_MODE="false",
               VITE_API_BASE_URL=node + "/api/v1", AI_SERVICE_URL=ai_url,
               PORT=str(api_port), CORS_ORIGINS=ui)
    edge = Path(os.environ.get("ProgramFiles(x86)", "")) / "Microsoft/Edge/Application/msedge.exe"
    with httpx.Client(base_url=base, timeout=10) as client, TemporaryDirectory(ignore_cleanup_errors=True) as profile, ExitStack() as stack:
        build = stack.enter_context(TemporaryDirectory(ignore_cleanup_errors=True))
        preview = Path(build) / "preview.config.mjs"
        preview.write_text(
            f"export default {{preview:{{proxy:{{'/api/v1':'{node}'}}}}}};\n",
            encoding="utf-8",
        )
        subprocess.run(["node", "node_modules/vite/bin/vite.js", "build", "--outDir", build],
                       env=env, check=True, stdout=subprocess.DEVNULL, timeout=90)
        user = client.post("/auth/v1/admin/users", headers=headers,
                           json={"email": email, "password": password, "email_confirm": True})
        user.raise_for_status()
        actor = user.json()["id"]
        stack.callback(client.delete, f"/auth/v1/admin/users/{actor}", headers=headers)
        stack.callback(sql, f"delete from public.courses where id='{course}'; delete from public.subjects where id='{subject}';")
        sql(f"""update public.profiles set is_approved=true where id='{actor}';
        insert into public.subjects(id,code,title) values ('{subject}','P4B','Synthetic computing');
        insert into public.courses(id,subject_id,code,title,topics) values ('{course}','{subject}','P4B','Synthetic course',
          '[{{"id":"loops","title":"Loops"}}]');
        insert into public.enrollments(student_id,course_id,status) values ('{actor}','{course}','active');""")
        ai = ("import uvicorn; from ai_service.app.main import create_app; "
              "from scripts.test_local_assignments import SyntheticQuestionProvider; "
              f"uvicorn.run(create_app(provider_override=SyntheticQuestionProvider()),host='127.0.0.1',port={ai_port})")
        commands = [[sys.executable, "-c", ai], ["node", "server.js"],
                    ["node", "node_modules/vite/bin/vite.js", "preview", "--config", str(preview), "--outDir", build,
                     "--host", "127.0.0.1", "--port", str(ui_port), "--strictPort"],
                    [str(edge), "--headless=new", "--disable-gpu", "--no-first-run", "--window-size=1440,1000",
                     f"--remote-debugging-port={debug_port}", f"--user-data-dir={profile}", "about:blank"]]
        for command in commands:
            process = subprocess.Popen(command, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            stack.callback(stop, process)
        assert wait_http(ai_url + "/health").json()["supabase_connected"]
        assert wait_http(node + "/api/v1/health").json()["supabase_connected"]
        wait_http(ui)
        asyncio.run(verify(actor, str(course), email, password, folder, ui, debugger))


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def stop(process):
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()


if __name__ == "__main__":
    main()
