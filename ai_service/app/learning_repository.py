import asyncio
import logging
import re
from typing import Any
from uuid import UUID

import httpx
from postgrest.exceptions import APIError

from ai_service.app.config import Settings
from ai_service.app.errors import ForbiddenError, ServiceUnavailableError
from ai_service.app.supabase_client import (
    create_admin_supabase_client,
    create_user_supabase_client,
    optional_row,
    response_data,
    response_rows,
)

AGENT_RECORD_TYPES = {
    "learning_profiles",
    "concept_mastery",
    "practice_assessments",
    "practice_submissions",
}

logger = logging.getLogger(__name__)


class SupabaseLearningRepository:
    def __init__(
        self,
        settings: Settings,
        access_token: str,
        user_id: str | UUID,
        client: Any = None,
    ) -> None:
        self._settings = settings
        self._access_token = access_token
        self._user_id = str(user_id)
        self._client = client

    def _supabase(self):
        return self._client or create_user_supabase_client(self._settings, self._access_token)

    async def sync_knowledge_graph(
        self,
        course_id: str,
        concepts: list[dict[str, Any]],
        relationships: list[dict[str, Any]],
    ) -> dict[str, Any]:
        def execute_sync():
            return response_data(self._supabase().rpc(
                "sync_knowledge_graph",
                {
                    "target_course_id": course_id,
                    "concepts": concepts,
                    "relationships": relationships,
                },
            ).execute())

        try:
            result = await asyncio.to_thread(execute_sync)
            return result if isinstance(result, dict) else {}
        except APIError as error:
            code = getattr(error, "code", None)
            if code == "42501":
                raise ForbiddenError("Course graph access is not authorized.")
            raise ServiceUnavailableError("The persisted knowledge graph could not be updated.") from error

    def assignment_profile_repository(self):
        from urllib.parse import urlsplit
        from ai_service.app.student_profile_repository import StudentProfileRepository

        if self._settings.secure_assignments_enabled and urlsplit(self._settings.supabase_url or "").hostname in {
            "127.0.0.1", "::1", "localhost",
        }:
            return StudentProfileRepository(self._settings, self._user_id)
        return None

    @staticmethod
    def _run_query(query, *, decode=response_data):
        try:
            response = query.execute()
            return decode(response)
        except APIError as error:
            code = getattr(error, "code", None)
            safe_code = (
                code
                if isinstance(code, str) and code.isascii() and code.isalnum() and len(code) <= 12
                else "unknown"
            )
            message = getattr(error, "message", "")
            missing_column = (
                re.search(r"column ([A-Za-z0-9_.]+) does not exist", message, re.IGNORECASE)
                if isinstance(message, str)
                else None
            )
            safe_detail = f"; missing column {missing_column.group(1)}" if missing_column else ""
            logger.warning(
                "Supabase learning data query failed with code %s%s",
                safe_code,
                safe_detail,
                extra={"supabase_error_code": safe_code},
            )
            if getattr(error, "code", None) == "42501":
                raise ForbiddenError("The authenticated account cannot access this learning data.") from error
            raise ServiceUnavailableError("The Supabase learning data request failed.") from error
        except httpx.HTTPError as error:
            raise ServiceUnavailableError("Supabase learning data is unavailable.") from error

    @staticmethod
    def _map_course(row: dict[str, Any]) -> dict[str, Any]:
        return {
            **row,
            "subjectId": row.get("subject_id"),
            "facultyUid": row.get("instructor_id"),
            "instructorUid": row.get("instructor_id"),
        }

    @staticmethod
    def _map_enrollment(row: dict[str, Any]) -> dict[str, Any]:
        return {
            **row,
            "studentUid": row.get("student_id"),
            "courseId": row.get("course_id"),
            "subjectId": row.get("subject_id"),
            "enrolledAt": row.get("enrolled_at"),
        }

    @staticmethod
    def _map_record(collection_name: str, row: dict[str, Any]) -> dict[str, Any]:
        if collection_name == "student_progress":
            return {
                **row,
                "studentUid": row.get("student_id"),
                "courseId": row.get("course_id"),
                "topicId": row.get("topic_id"),
                "topicTitle": row.get("topic_title"),
                "masteryScore": row.get("mastery_score"),
                "totalAttempts": row.get("total_attempts"),
                "isCompleted": row.get("is_completed"),
                "lastStudiedAt": row.get("last_studied_at"),
            }
        if collection_name == "learning_activity":
            return {
                **row,
                "studentUid": row.get("student_id"),
                "courseId": row.get("course_id"),
                "activityType": row.get("activity_type"),
                "createdAt": row.get("created_at"),
            }
        if collection_name == "assessment_submissions":
            return {
                **row,
                "studentUid": row.get("student_id"),
                "courseId": row.get("course_id"),
                "submittedAt": row.get("submitted_at"),
                "maximumScore": row.get("total_questions"),
            }
        if collection_name == "verified_subject_marks":
            return {
                **row,
                "studentUid": row.get("student_id"),
                "courseId": row.get("course_id"),
                "subjectId": row.get("subject_id"),
                "score": row.get("marks"),
                "maximumScore": row.get("max_marks"),
                "verifiedByUid": row.get("verified_by"),
                "verifiedAt": row.get("verified_at"),
            }
        if collection_name == "semester_results":
            return {
                **row,
                "studentUid": row.get("student_id"),
                "verifiedByUid": row.get("verified_by"),
                "verifiedAt": row.get("verified_at"),
                "semesterNumber": row.get("semester_number"),
                "resultStatus": row.get("result_status"),
            }
        return row

    def _load_student_data(self, course_id: str | None = None) -> dict[str, Any]:
        # This trusted read is scoped to the already authenticated user and their enrollments.
        client = self._client or create_admin_supabase_client(self._settings)
        profile_fields = "id,email,role,is_approved"
        if self._settings.pilot_invite_only:
            profile_fields += ",institution_id"
        profile_data = self._run_query(
            client.table("profiles")
            .select(profile_fields)
            .eq("id", self._user_id)
            .maybe_single(),
            decode=optional_row,
        )
        if (
            not isinstance(profile_data, dict)
            or profile_data.get("role") != "student"
            or profile_data.get("is_approved") is not True
        ):
            raise ForbiddenError("No approved student profile exists for this account.")
        profile = profile_data

        enrollment_rows = self._run_query(
            client.table("enrollments")
            .select("*")
            .eq("student_id", self._user_id)
            .limit(1000),
            decode=response_rows,
        )
        enrollments = [
            self._map_enrollment(row)
            for row in enrollment_rows
            if isinstance(row, dict)
            and str(row.get("status", "active")).lower() in {"active", "enrolled", "completed"}
        ]
        pilot_institution = self._settings.pilot_institution_id
        if self._settings.pilot_invite_only:
            if not pilot_institution or profile.get("institution_id") != pilot_institution:
                raise ForbiddenError("No approved pilot institution exists for this account.")
            pilot_courses = self._run_query(
                client.table("pilot_class_courses").select("course_id")
                .eq("institution_id", pilot_institution),
                decode=response_rows,
            )
            active_pilot_ids = {str(row["course_id"]) for row in pilot_courses}
            enrollments = [
                row for row in enrollments
                if str(row.get("course_id")) in active_pilot_ids and row.get("status") == "active"
            ]
        course_ids = list({str(row["course_id"]) for row in enrollments if row.get("course_id")})
        course_rows = []
        if course_ids:
            course_rows = self._run_query(
                client.table("courses")
                .select("*")
                .in_("id", course_ids)
                .limit(1000),
                decode=response_rows,
            )
        courses = [
            self._map_course(row)
            for row in course_rows
            if isinstance(row, dict) and row.get("id") in course_ids
            and (not self._settings.pilot_invite_only or (
                row.get("status") == "active" and row.get("institution_id") == pilot_institution
            ))
        ]
        valid_course_ids = {str(course["id"]) for course in courses}
        if course_id and course_id not in valid_course_ids:
            raise ForbiddenError("The authenticated student is not enrolled in this course.")
        selected_subject_ids = {
            course.get("subjectId")
            for course in courses
            if course_id and str(course["id"]) == course_id and course.get("subjectId")
        }

        table_names = {
            "student_progress": "student_progress",
            "learning_activity": "learning_activity",
            "assessment_submissions": "assessment_submissions",
            "verified_subject_marks": "verified_subject_marks",
            "semester_results": "semester_results",
        }
        own_records: dict[str, list[dict[str, Any]]] = {}
        for key, table in table_names.items():
            query = client.table(table).select("*").eq("student_id", self._user_id).limit(1000)
            rows = self._run_query(query, decode=response_rows)
            mapped = [
                self._map_record(key, row)
                for row in rows
                if isinstance(row, dict)
                and (
                    (not self._settings.pilot_invite_only and not row.get("course_id"))
                    or str(row.get("course_id")) in valid_course_ids
                )
                and (
                    not course_id
                    or not row.get("course_id")
                    or str(row.get("course_id")) == course_id
                )
            ]
            if key in {"verified_subject_marks", "semester_results"}:
                mapped = [
                    row for row in mapped
                    if row.get("verifiedByUid") and row.get("verifiedAt") is not None
                ]
            if (
                course_id
                and key == "verified_subject_marks"
            ):
                mapped = [
                    row for row in mapped
                    if row.get("courseId") == course_id
                    or (not row.get("courseId") and row.get("subjectId") in selected_subject_ids)
                ]
            if course_id and key == "semester_results":
                mapped = []
            own_records[key] = mapped

        return {
            "profile": profile,
            "enrollments": [row for row in enrollments if row.get("courseId") in valid_course_ids],
            "courses": [row for row in courses if not course_id or str(row["id"]) == course_id],
            "progress": own_records["student_progress"],
            "activity": own_records["learning_activity"],
            "assessment_submissions": own_records["assessment_submissions"],
            "verified_marks": own_records["verified_subject_marks"],
            "semester_results": own_records["semester_results"],
        }

    async def get_student_data(self, course_id: str | None = None) -> dict[str, Any]:
        try:
            return await asyncio.to_thread(self._load_student_data, course_id)
        except ForbiddenError:
            raise
        except ServiceUnavailableError:
            raise

    async def get_official_exam_evidence(self, course_id: str | None = None) -> list[dict[str, Any]]:
        def load():
            query = self._supabase().table("official_exam_learning_evidence").select(
                "examination_id,course_id,examination_title,marks,maximum_marks,topic_evidence,source_updated_at"
            ).eq("student_id", self._user_id).order("source_updated_at", desc=True).limit(100)
            if course_id:
                query = query.eq("course_id", course_id)
            try:
                return response_rows(query.execute())
            except APIError as error:
                if error.code not in {"42P01", "PGRST205"}:
                    raise ServiceUnavailableError("Official examination evidence could not be loaded.") from error
                return []

        return await asyncio.to_thread(load)

    async def get_attendance_context(self, course_id: str | None = None) -> list[dict[str, Any]]:
        def load():
            query = self._supabase().table("attendance_records").select(
                "status,attendance_sessions!inner(course_id)"
            ).eq("student_id", self._user_id).limit(1001)
            if course_id:
                query = query.eq("attendance_sessions.course_id", course_id)
            try:
                rows = response_rows(query.execute())
            except APIError as error:
                if error.code in {"42P01", "PGRST205"}:
                    return []
                raise ServiceUnavailableError("Attendance context could not be loaded.") from error
            if len(rows) > 1000:
                return []
            groups = {}
            for row in rows:
                session = row.get("attendance_sessions") or {}
                key = session.get("course_id")
                if not key:
                    continue
                counts = groups.setdefault(key, {"courseId": key, "recorded": 0, "attended": 0, "excused": 0})
                counts["recorded"] += 1
                counts["attended"] += row.get("status") in {"present", "late"}
                counts["excused"] += row.get("status") == "excused"
            return list(groups.values())

        return await asyncio.to_thread(load)

    def _load_faculty_course(self, course_id: str) -> dict[str, Any]:
        response = self._run_query(
            self._supabase()
            .table("courses")
            .select(
                "id,code,title,description,instructor_id,subject_id,department_id,branch_id,"
                "regulation_id,academic_year_id,semester_id,credits,topics,status,metadata,created_at,updated_at"
            )
            .eq("id", course_id)
            .maybe_single(),
            decode=optional_row,
        )
        if not isinstance(response, dict) or str(response.get("instructor_id")) != self._user_id:
            raise ForbiddenError("The requested course is not assigned to this faculty account.")
        return self._map_course(response)

    async def get_faculty_course(self, course_id: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._load_faculty_course, course_id)

    def _load_faculty_recommendation_evidence(self, course_id: str) -> dict[str, Any]:
        self._load_faculty_course(course_id)
        client = self._client or create_admin_supabase_client(self._settings)
        enrollments = self._run_query(
            client.table("enrollments").select("student_id")
            .eq("course_id", course_id).in_("status", ["active", "enrolled"]).limit(5000),
            decode=response_rows,
        )
        student_ids = sorted({
            str(row["student_id"]) for row in enrollments
            if isinstance(row, dict) and row.get("student_id")
        })
        exams = self._run_query(
            client.table("official_examinations")
            .select("id,title,examination_type,maximum_marks,published_at")
            .eq("course_id", course_id).eq("status", "published").limit(500),
            decode=response_rows,
        )
        exam_ids = [str(row["id"]) for row in exams if isinstance(row, dict) and row.get("id")]
        marks = self._run_query(
            client.table("official_exam_marks")
            .select("examination_id,student_id,marks,question_marks")
            .in_("examination_id", exam_ids).limit(10000),
            decode=response_rows,
        ) if exam_ids else []
        questions = self._run_query(
            client.table("official_exam_questions")
            .select("id,maximum_marks,course_unit_id,topic_title,mapping_confirmed")
            .in_("examination_id", exam_ids).eq("mapping_confirmed", True).limit(5000),
            decode=response_rows,
        ) if exam_ids else []
        unit_ids = sorted({
            str(row["course_unit_id"]) for row in questions
            if isinstance(row, dict) and row.get("course_unit_id")
        })
        units = self._run_query(
            client.table("course_units").select("id,title")
            .eq("course_id", course_id).in_("id", unit_ids).limit(500),
            decode=response_rows,
        ) if unit_ids else []
        assignments = self._run_query(
            client.table("assignments").select("id,title,max_points,due_at,created_at,status")
            .eq("course_id", course_id).in_("status", ["published", "closed"]).limit(1000),
            decode=response_rows,
        )
        assignment_ids = [str(row["id"]) for row in assignments if isinstance(row, dict) and row.get("id")]
        submissions = self._run_query(
            client.table("assignment_submissions")
            .select("assignment_id,student_id,submitted_at,status,grade,graded_at")
            .in_("assignment_id", assignment_ids).neq("status", "draft").limit(10000),
            decode=response_rows,
        ) if assignment_ids else []
        progress = self._run_query(
            client.table("student_progress")
            .select("student_id,topic_id,topic_title,mastery_score,total_attempts,is_completed")
            .eq("course_id", course_id).in_("student_id", student_ids).limit(10000),
            decode=response_rows,
        ) if student_ids else []
        mastery = self._run_query(
            client.table("student_agent_records").select("owner_id,payload")
            .eq("course_id", course_id).eq("record_type", "concept_mastery")
            .in_("owner_id", student_ids).limit(10000),
            decode=response_rows,
        ) if student_ids else []
        courses = self._run_query(
            client.table("courses").select("institution_id").eq("id", course_id).limit(1),
            decode=response_rows,
        )
        institution_id = courses[0].get("institution_id") if courses else None
        institutions = self._run_query(
            client.table("institutions").select("metadata")
            .eq("id", institution_id).limit(1),
            decode=response_rows,
        ) if institution_id else []
        pass_percentage = (institutions[0].get("metadata") or {}).get("official_exam_pass_percentage") if institutions else None
        if type(pass_percentage) not in (int, float) or not 0 <= pass_percentage <= 100:
            pass_percentage = None
        return {
            "courseId": course_id,
            "enrollmentIds": student_ids,
            "passPercentage": pass_percentage,
            "exams": exams,
            "marks": marks,
            "questions": questions,
            "units": units,
            "assignments": assignments,
            "submissions": submissions,
            "progress": progress,
            "mastery": mastery,
        }

    async def get_faculty_recommendation_evidence(self, course_id: str) -> dict[str, Any]:
        return await asyncio.to_thread(self._load_faculty_recommendation_evidence, course_id)

    def _load_course_materials(self, course_id: str) -> list[dict[str, Any]]:
        rows = self._run_query(
            self._supabase()
            .table("course_materials")
            .select("*")
            .eq("course_id", course_id)
            .eq("published", True)
            .eq("publication_status", "published")
            .limit(500),
            decode=response_rows,
        )
        return [
            {
                **row,
                "courseId": row.get("course_id"),
                "publicationStatus": row.get("publication_status"),
                "documentId": row.get("document_id"),
                "ownerUid": row.get("owner_id"),
            }
            for row in rows
            if isinstance(row, dict)
            and row.get("published") is True
            and row.get("publication_status") == "published"
        ]

    async def get_course_materials(self, course_id: str) -> list[dict[str, Any]]:
        await self.get_student_data(course_id)
        return await asyncio.to_thread(self._load_course_materials, course_id)

    def _agent_record_client(self, collection_name: str):
        if collection_name == "learning_profiles" and self._client is None:
            return create_admin_supabase_client(self._settings)
        return self._supabase()

    def _get_agent_record(self, collection_name: str, record_id: str) -> dict[str, Any] | None:
        if collection_name not in AGENT_RECORD_TYPES:
            raise ValueError("Unsupported learning record type.")
        row = self._run_query(
            self._agent_record_client(collection_name)
            .table("student_agent_records")
            .select("*")
            .eq("owner_id", self._user_id)
            .eq("record_type", collection_name)
            .eq("legacy_id", record_id)
            .maybe_single(),
            decode=optional_row,
        )
        if not isinstance(row, dict):
            return None
        payload = row.get("payload") if isinstance(row.get("payload"), dict) else {}
        return {
            **payload,
            "id": record_id,
            "ownerUid": row.get("owner_id"),
            "courseId": row.get("course_id"),
            "updatedAt": row.get("updated_at"),
        }

    async def get_agent_record(self, collection_name: str, record_id: str) -> dict[str, Any] | None:
        return await asyncio.to_thread(self._get_agent_record, collection_name, record_id)

    def _list_agent_records(self, collection_name: str, limit: int) -> list[dict[str, Any]]:
        if collection_name not in AGENT_RECORD_TYPES:
            raise ValueError("Unsupported learning record type.")
        client = self._supabase()
        rows = None
        if self._client is None and collection_name in {"concept_mastery", "practice_submissions"}:
            try:
                rows = self._run_query(
                    client.rpc("read_legacy_agent_records", {"kind": collection_name, "max_rows": limit}),
                    decode=response_rows,
                )
            except ServiceUnavailableError as error:
                # Existing read compatibility before the migration. Migrated grants deny raw fallback.
                if getattr(error.__cause__, "code", None) != "PGRST202":
                    raise
        if rows is None:
            rows = self._run_query(
                client.table("student_agent_records").select("*")
                .eq("owner_id", self._user_id).eq("record_type", collection_name)
                .order("updated_at", desc=True).limit(limit),
                decode=response_rows,
            )
        return [
            {
                **(row.get("payload") if isinstance(row.get("payload"), dict) else {}),
                "id": row.get("legacy_id"),
                "ownerUid": row.get("owner_id"),
                "courseId": row.get("course_id"),
                "updatedAt": row.get("updated_at"),
            }
            for row in rows
            if isinstance(row, dict)
        ]

    async def list_agent_records(self, collection_name: str, limit: int = 500) -> list[dict[str, Any]]:
        return await asyncio.to_thread(self._list_agent_records, collection_name, limit)

    def _save_agent_record(
        self,
        collection_name: str,
        record_id: str,
        data: dict[str, Any],
        merge: bool,
    ) -> None:
        if collection_name not in AGENT_RECORD_TYPES:
            raise ValueError("Unsupported learning record type.")
        client = self._agent_record_client(collection_name)
        payload = dict(data)
        if merge:
            current = self._get_agent_record(collection_name, record_id)
            if current:
                payload = {**current, **payload}
        course_id = None if collection_name == "learning_profiles" else payload.get("courseId")
        record = {
            "legacy_id": record_id,
            "owner_id": self._user_id,
            "course_id": str(course_id) if course_id else None,
            "record_type": collection_name,
            "payload": payload,
        }
        self._run_query(
            client.table("student_agent_records").upsert(
                record,
                on_conflict="owner_id,record_type,legacy_id",
            )
        )

    async def save_agent_record(
        self,
        collection_name: str,
        record_id: str | None,
        data: dict[str, Any],
        merge: bool = False,
    ) -> str:
        if not record_id:
            raise ValueError("Learning records require a stable record ID.")
        await asyncio.to_thread(self._save_agent_record, collection_name, record_id, data, merge)
        return record_id

    def _record_learning_activity(self, activity_type: str, course_id: str, assessment_id: str) -> None:
        self._run_query(
            self._supabase().rpc(
                "record_ai_learning_activity",
                {
                    "target_course_id": course_id,
                    "target_activity_type": activity_type,
                    "target_assessment_id": assessment_id,
                },
            )
        )

    async def record_learning_activity(
        self,
        activity_type: str,
        course_id: str,
        assessment_id: str,
    ) -> None:
        await self.get_student_data(course_id)
        await asyncio.to_thread(
            self._record_learning_activity,
            activity_type,
            course_id,
            assessment_id,
        )

    def _record_mastery_evidence(
        self,
        concept_id: str,
        concept_title: str,
        correct: bool,
        course_id: str,
        source_id: str,
    ) -> dict[str, Any]:
        response = self._run_query(
            self._supabase().rpc(
                "record_concept_mastery_evidence",
                {
                    "target_course_id": course_id,
                    "target_concept_id": concept_id,
                    "target_concept_title": concept_title,
                    "answer_correct": correct,
                    "target_source_id": source_id,
                },
            )
        )
        if not isinstance(response, dict):
            raise ServiceUnavailableError("Supabase returned an invalid concept mastery result.")
        return response

    async def record_mastery_evidence(
        self,
        concept_id: str,
        concept_title: str,
        correct: bool,
        course_id: str,
        source_id: str,
    ) -> dict[str, Any]:
        await self.get_student_data(course_id)
        return await asyncio.to_thread(
            self._record_mastery_evidence,
            concept_id,
            concept_title,
            correct,
            course_id,
            source_id,
        )
