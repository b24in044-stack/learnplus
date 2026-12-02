"""Verify model-free document ingestion with disposable Supabase Auth and Storage."""
from uuid import uuid4

from fastapi.testclient import TestClient
import httpx

from ai_service.app.config import Settings
from ai_service.app.main import create_app
from scripts.test_local_assignments import local_configuration, sql


def main():
    url, anon, secret = local_configuration()
    admin_headers = {"apikey": secret, "Authorization": f"Bearer {secret}"}
    email, password = f"rag-{uuid4().hex}@example.test", uuid4().hex
    course, document = uuid4(), uuid4()
    content = b"Recursion terminates when the base case applies."
    with httpx.Client(base_url=url, timeout=10) as transport:
        user = transport.post("/auth/v1/admin/users", headers=admin_headers,
                              json={"email": email, "password": password, "email_confirm": True})
        user.raise_for_status()
        actor = user.json()["id"]
        path = f"users/{actor}/documents/{document}.txt"
        try:
            login = transport.post("/auth/v1/token?grant_type=password", headers={"apikey": anon},
                                   json={"email": email, "password": password})
            login.raise_for_status()
            token = login.json()["access_token"]
            sql(f"""update public.profiles set is_approved=true where id='{actor}';
                insert into public.courses(id,code,title) values ('{course}','LEX-RAG','Synthetic recursion');
                insert into public.enrollments(student_id,course_id,status) values ('{actor}','{course}','active');
                insert into public.documents(id,owner_id,course_id,title,file_type,file_size_bytes,object_path)
                  values ('{document}','{actor}','{course}','Synthetic notes','text',{len(content)},'{path}');""")
            upload = transport.post(f"/storage/v1/object/student-documents/{path}", content=content,
                                    headers={"apikey": anon, "Authorization": f"Bearer {token}",
                                             "Content-Type": "text/plain"})
            assert upload.is_success, ("upload", upload.status_code, upload.json().get("message"))
            settings = Settings(_env_file=None, supabase_url=url, supabase_publishable_key=anon,
                                SUPABASE_SECRET_KEY=secret, embedding_enabled=False)
            with TestClient(create_app(settings)) as app:
                headers = {"Authorization": f"Bearer {token}"}
                ingest = app.post("/api/v1/documents/ingest", headers=headers,
                                  json={"document_id": str(document), "course_id": str(course)})
                assert ingest.is_success, ("ingest", ingest.status_code, ingest.json().get("detail"))
                assert ingest.json()["embedding_model"] == "lexical-only"
                search = app.post("/api/v1/rag/search", headers=headers,
                                  json={"query": "recursion", "course_id": str(course)})
                assert search.is_success, ("search", search.status_code)
                assert search.json()["retrieval_mode"] == "lexical"
                hit, = search.json()["results"]
                assert hit["document_id"] == str(document) and hit["content"] == content.decode()
            print("Local Auth, Storage, PostgREST and FastAPI lexical ingestion and retrieval passed.")
        finally:
            transport.request("DELETE", "/storage/v1/object/student-documents", headers=admin_headers,
                              json={"prefixes": [path]})
            transport.delete(f"/auth/v1/admin/users/{actor}", headers=admin_headers)
            sql(f"delete from public.courses where id='{course}';")


if __name__ == "__main__":
    main()
