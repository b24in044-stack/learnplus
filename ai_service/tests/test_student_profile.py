from datetime import datetime, timedelta, timezone
from uuid import UUID

import pytest
from pydantic import TypeAdapter

from ai_service.app.agents.learning import StudentModelingAgent
from ai_service.app.assignment_evidence import AssignmentEvidence
from ai_service.app.errors import ForbiddenError, ServiceUnavailableError
from ai_service.app.student_profile import CourseScope, ProfilePolicy, calculate_profile

STUDENT, SUBJECT, COURSE, OTHER_COURSE = (UUID(int=i) for i in range(1, 5))
SCOPES = [
    CourseScope(courseId=COURSE, subjectId=SUBJECT),
    CourseScope(courseId=OTHER_COURSE, subjectId=SUBJECT),
]


def evidence(number, answers, *, course=COURSE, difficulty="Easy", maximum=1, topic="loops"):
    return [AssignmentEvidence(
        student_id=STUDENT, assignment_id=UUID(int=100 + number), assignment_number=number,
        course_id=course, subject_id=SUBJECT, question_id=UUID(int=1000 + number * 100 + index),
        topic_id=topic, difficulty=difficulty, student_response=None if result is None else "A",
        correct=result is True, obtained_marks=maximum if result else 0, maximum_marks=maximum,
        completed_at=datetime(2026, 11, 1, tzinfo=timezone.utc) + timedelta(days=number),
        source="ai_generated_practice", provenance="server_graded_ai_practice_v1",
    ) for index, result in enumerate(answers)]


def profile(rows, policy=None):
    return calculate_profile(STUDENT, SCOPES, rows, [], policy or ProfilePolicy())


def test_empty_history_and_insufficient_single_assignment():
    empty = profile([])
    assert empty["performance"]["accuracy"] is None
    assert empty["performance"]["completedAssignments"] == 0
    assert empty["assignmentEngagement"]["latestCompletionAt"] is None
    assert empty["learningPreferences"] == []
    single = profile(evidence(1, [False] * 4))
    assert single["topicPerformance"][0]["classification"] == "INSUFFICIENT_EVIDENCE"
    assert single["weaknesses"] == []
    assert single["trend"]["status"] == "INSUFFICIENT_EVIDENCE"


def test_aggregates_use_questions_and_marks_separately_and_isolate_cross_course_topics():
    rows = (
        evidence(1, [True, True], maximum=3) + evidence(2, [True, True, True, True])
        + evidence(3, [False, None], course=OTHER_COURSE, maximum=4)
        + evidence(4, [False], course=OTHER_COURSE)
    )
    result = profile(rows)
    assert result["performance"] == {
        "completedAssignments": 4, "totalQuestions": 9, "questionsAttempted": 8,
        "correct": 6, "incorrect": 2, "unanswered": 1, "obtainedMarks": 10,
        "maximumMarks": 19, "accuracy": 66.67, "evidenceCount": 9,
    }
    assert result["subjectPerformance"][0]["accuracy"] == 66.67
    assert [item["courseId"] for item in result["strengths"]] == [str(COURSE)]
    assert [item["courseId"] for item in result["weaknesses"]] == [str(OTHER_COURSE)]
    assert result["weaknesses"][0]["topicId"] == result["strengths"][0]["topicId"]
    assert len(result["strengths"][0]["evidenceRefs"]) == 6
    assert result["strengths"][0]["difficultyCounts"] == {"Easy": 6}
    tuned = profile(evidence(1, [True, True]) + evidence(2, [True, False]),
                    ProfilePolicy(strong_at=75))
    assert tuned["topicPerformance"][0]["classification"] == "STRONG"


@pytest.mark.parametrize("past,recent,expected", [
    ([False, None], [True, True], "IMPROVING"),
    ([True, True], [False, None], "DECLINING"),
    ([True, False], [False, True], "STABLE"),
])
def test_trends_compare_supported_matching_strata(past, recent, expected):
    rows = evidence(1, past) + evidence(2, past) + evidence(3, recent) + evidence(4, recent)
    assert profile(rows)["trend"]["status"] == expected


def test_trend_rejects_non_equivalent_course_difficulty_and_weight():
    baseline = evidence(1, [True, True]) + evidence(2, [True, True])
    for change in ({"course": OTHER_COURSE}, {"maximum": 2}, {"difficulty": "Hard"}):
        latest = evidence(3, [False, False], **change) + evidence(4, [False, False], **change)
        assert profile(baseline + latest)["trend"]["status"] == "INSUFFICIENT_EVIDENCE"


class FixtureRepository:
    actor = STUDENT
    policy = ProfilePolicy()

    def __init__(self, rows):
        self.rows = rows
        self.state = "PENDING"
        self.saved = None
        self.revision = "first"
        self.publications = 0

    async def snapshot(self):
        return {
            "revision": self.revision, "status": self.state, "profile": self.saved,
            "scopes": [scope.model_dump(mode="json") for scope in SCOPES],
            "preferences": ["Visual examples", "", False],
            "evidence": TypeAdapter(list[AssignmentEvidence]).dump_python(self.rows, mode="json"),
        }

    async def save(self, revision, calculated):
        if revision != self.revision:
            return {"status": "STALE"}
        self.publications += 1
        self.saved = {**calculated, "lastUpdatedAt": "2026-11-28T10:00:00Z"}
        self.state = "COMPLETED"
        return {"status": self.state, "profile": self.saved}

    async def mark_failed(self, revision):
        assert revision == self.revision
        self.state = "FAILED"


@pytest.mark.asyncio
async def test_agent_scopes_selected_assignment_subject_topic_and_uses_cached_overall():
    repository = FixtureRepository(evidence(1, [True]) + evidence(2, [False, None], course=OTHER_COURSE))
    agent = StudentModelingAgent(None, repository)
    overall = await agent.assignment_profile()
    assert overall == await agent.assignment_profile()
    assert repository.publications == 1
    assert overall["learningPreferences"] == ["Visual examples"]
    assert overall["lastUpdatedAt"]
    assert overall["performance"]["completedAssignments"] == 2
    individual = await agent.assignment_performance(UUID(int=101))
    assert individual["performance"]["accuracy"] == 100
    assert individual["performance"]["evidenceCount"] == 1
    assert (await agent.subject_profile(SUBJECT))["performance"]["evidenceCount"] == 3
    assert (await agent.topic_performance(OTHER_COURSE, "loops"))["performance"]["evidenceCount"] == 2
    assert (await agent.recent_assignment_history())[0]["assignmentNumber"] == 2
    assert await agent.strengths_and_weaknesses() == {"strengths": [], "weaknesses": []}
    with pytest.raises(ForbiddenError):
        await agent.topic_performance(UUID(int=99), "loops")
    with pytest.raises(LookupError):
        await agent.assignment_performance(UUID(int=99))


@pytest.mark.asyncio
@pytest.mark.parametrize("corruption", ["duplicate", "other_student", "other_course"])
async def test_malformed_scope_fails_closed_and_valid_retry_recovers(corruption):
    good = evidence(1, [True])
    corrupted = {
        "duplicate": [*good, *good],
        "other_student": [good[0].model_copy(update={"student_id": UUID(int=99)})],
        "other_course": [good[0].model_copy(update={"course_id": UUID(int=99)})],
    }[corruption]
    repository = FixtureRepository(corrupted)
    agent = StudentModelingAgent(None, repository)
    with pytest.raises(ServiceUnavailableError):
        await agent.assignment_profile()
    assert await agent.profile_update_status() == "FAILED"
    assert repository.publications == 0
    repository.rows = good
    assert (await agent.assignment_profile())["updateStatus"] == "COMPLETED"
    assert repository.publications == 1


@pytest.mark.asyncio
async def test_stale_snapshot_retries_with_new_evidence_before_publishing():
    class ChangedRepository(FixtureRepository):
        async def save(self, revision, calculated):
            if revision == "first":
                self.rows += evidence(2, [False])
                self.revision = "next"
                return {"status": "STALE"}
            return await super().save(revision, calculated)

    repository = ChangedRepository(evidence(1, [True]))
    profile = await StudentModelingAgent(None, repository).assignment_profile()
    assert profile["performance"]["completedAssignments"] == 2
    assert profile["performance"]["accuracy"] == 50
    assert repository.publications == 1
