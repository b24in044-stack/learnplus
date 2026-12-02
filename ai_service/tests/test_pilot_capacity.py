import asyncio
from uuid import uuid4

import httpx
import pytest

from ai_service.app.config import Settings
from ai_service.app.main import create_app


@pytest.mark.parametrize(("users", "accepted"), [(1, 1), (5, 2), (10, 2)])
def test_pilot_admission(users, accepted):
    app = create_app(Settings(_env_file=None, embedding_enabled=False,
                              ai_pilot_concurrent_requests=2, ai_pilot_requests_per_minute=6))

    @app.post("/v1/agents/tutor")
    async def probe():
        await asyncio.sleep(0.05)
        return {"ok": True}

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://pilot.test") as client:
            async def send(actor=None):
                return await client.post("/v1/agents/tutor", headers={"X-Pilot-Actor": str(actor or uuid4())})

            responses = await asyncio.gather(*(send() for _ in range(users)))
            assert sum(r.status_code == 200 for r in responses) == accepted
            assert all(r.status_code == 200 or (r.status_code == 429 and r.headers["Retry-After"] in {"5", "60"})
                       for r in responses)
            assert (await client.get("/health")).status_code == 200
            actor = uuid4()
            assert (await send(actor)).status_code == 200
            assert (await send(actor)).status_code == 200
            limited = await send(actor)
            assert limited.status_code == 429 and "your pilot AI allowance" in limited.text
            for _ in range(6 - accepted - 2):
                assert (await send()).status_code == 200
            response = await send()
            assert response.status_code == 429 and response.headers["Retry-After"] == "60"

    asyncio.run(run())
