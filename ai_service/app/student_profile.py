from collections import Counter, defaultdict
from fractions import Fraction
from uuid import UUID

from pydantic import BaseModel, Field, TypeAdapter, model_validator

from ai_service.app.assignment_evidence import AssignmentEvidence


class ProfilePolicy(BaseModel):
    strong_at: int = Field(default=80, ge=1, le=100)
    developing_at: int = Field(default=50, ge=1, le=99)
    min_questions: int = Field(default=3, ge=2)
    min_assignments: int = Field(default=2, ge=2)
    trend_change: int = Field(default=5, ge=1, le=100)

    @model_validator(mode="after")
    def ordered_thresholds(self):
        if self.developing_at >= self.strong_at:
            raise ValueError("The developing threshold must be below the strong threshold.")
        return self


class CourseScope(BaseModel):
    courseId: UUID
    subjectId: UUID | None


def evidence_from_snapshot(actor, snapshot):
    scopes = TypeAdapter(list[CourseScope]).validate_python(snapshot["scopes"])
    rows = TypeAdapter(list[AssignmentEvidence]).validate_python(snapshot["evidence"])
    allowed = {entry.courseId for entry in scopes}
    keys = set()
    attempts = {}
    for row in rows:
        key = (row.assignment_id, row.question_id)
        fingerprint = (row.assignment_number, row.course_id, row.subject_id, row.completed_at)
        if (
            row.student_id != actor or row.course_id not in allowed or key in keys
            or attempts.get(row.assignment_id, fingerprint) != fingerprint
            or row.assignment_number < 1 or row.maximum_marks < 1
            or row.obtained_marks != (row.maximum_marks if row.correct else 0)
            or (row.correct and row.student_response is None) or row.completed_at.tzinfo is None
        ):
            raise ValueError("Inconsistent trusted assignment evidence.")
        keys.add(key)
        attempts[row.assignment_id] = fingerprint
    return scopes, rows


def summarize(rows):
    total = len(rows)
    correct = sum(row.correct for row in rows)
    unanswered = sum(row.student_response is None for row in rows)
    return {
        "completedAssignments": len({row.assignment_id for row in rows}),
        "totalQuestions": total, "questionsAttempted": total - unanswered,
        "correct": correct, "incorrect": total - unanswered - correct, "unanswered": unanswered,
        "obtainedMarks": sum(row.obtained_marks for row in rows),
        "maximumMarks": sum(row.maximum_marks for row in rows),
        "accuracy": round(100 * correct / total, 2) if total else None,
        "evidenceCount": total,
    }


def references(rows):
    return [{"assignmentId": str(row.assignment_id), "questionId": str(row.question_id)} for row in rows]


def sufficiently_supported(metrics, policy):
    return (
        metrics["totalQuestions"] >= policy.min_questions
        and metrics["completedAssignments"] >= policy.min_assignments
    )


def performance(rows, policy):
    metrics = summarize(rows)
    classification = "INSUFFICIENT_EVIDENCE"
    if sufficiently_supported(metrics, policy):
        accuracy = Fraction(100 * metrics["correct"], metrics["totalQuestions"])
        classification = "STRONG" if accuracy >= policy.strong_at else (
            "DEVELOPING" if accuracy >= policy.developing_at else "WEAK"
        )
    return {
        **metrics, "classification": classification, "evidenceRefs": references(rows),
        "difficultyCounts": dict(sorted(Counter(row.difficulty for row in rows).items())),
    }


def trend(recent, historical, policy):
    def strata(rows):
        groups = defaultdict(list)
        for row in rows:
            if row.topic_id is not None:
                key = (row.course_id, row.subject_id, row.topic_id, row.difficulty, row.maximum_marks)
                groups[key].append(row)
        return groups

    recent_groups, historical_groups = strata(recent), strata(historical)
    weight = 0
    comparable_recent = comparable_history = Fraction(0)
    matched = 0
    for key in recent_groups.keys() & historical_groups.keys():
        new = summarize(recent_groups[key])
        old = summarize(historical_groups[key])
        if not (sufficiently_supported(new, policy) and sufficiently_supported(old, policy)):
            continue
        matched += 1
        shared = min(new["totalQuestions"], old["totalQuestions"])
        weight += shared
        comparable_recent += shared * Fraction(new["correct"], new["totalQuestions"])
        comparable_history += shared * Fraction(old["correct"], old["totalQuestions"])

    if not weight:
        return {"status": "INSUFFICIENT_EVIDENCE", "changePoints": None, "matchedGroups": 0}
    new_rate = 100 * comparable_recent / weight
    old_rate = 100 * comparable_history / weight
    delta = new_rate - old_rate
    status = "IMPROVING" if delta >= policy.trend_change else (
        "DECLINING" if delta <= -policy.trend_change else "STABLE"
    )
    return {
        "status": status, "changePoints": round(float(delta), 2), "matchedGroups": matched,
        "recentAccuracy": round(float(new_rate), 2), "historicalAccuracy": round(float(old_rate), 2),
    }


def calculate_profile(actor, scopes, rows, preferences, policy):
    subjects, topics, attempts = defaultdict(list), defaultdict(list), defaultdict(list)
    for row in rows:
        attempts[row.assignment_id].append(row)
        subjects[row.subject_id].append(row)
        if row.topic_id is not None:
            topics[(row.course_id, row.subject_id, row.topic_id)].append(row)
    history_groups = sorted(
        attempts.values(), key=lambda group: (group[0].completed_at, group[0].assignment_number), reverse=True,
    )
    recent_count = min(max(3, policy.min_assignments), max(1, len(history_groups) // 2))
    recent = [row for group in history_groups[:recent_count] for row in group]
    historical = [row for group in history_groups[recent_count:] for row in group]
    subject_performance = [
        {"subjectId": str(subject), **performance(group, policy)} for subject, group in sorted(subjects.items())
    ]
    topic_performance = [
        {"courseId": str(course), "subjectId": str(subject), "topicId": topic, **performance(group, policy)}
        for (course, subject, topic), group in sorted(topics.items())
    ]
    history = [
        {
            "assignmentId": str(group[0].assignment_id), "assignmentNumber": group[0].assignment_number,
            "courseId": str(group[0].course_id), "subjectId": str(group[0].subject_id),
            "completedAt": group[0].completed_at.isoformat(), **performance(group, policy),
        }
        for group in history_groups
    ]
    totals = summarize(rows)
    return {
        "studentId": str(actor), "calculationVersion": 1, "source": "ai_generated_practice",
        "authorizedCourseSubjects": [scope.model_dump(mode="json") for scope in scopes],
        "performance": totals, "evidenceRefs": references(rows),
        "subjectPerformance": subject_performance, "topicPerformance": topic_performance,
        "strengths": [item for item in topic_performance if item["classification"] == "STRONG"],
        "weaknesses": [item for item in topic_performance if item["classification"] == "WEAK"],
        "evidenceSufficient": sufficiently_supported(totals, policy),
        "recentPerformance": summarize(recent), "historicalPerformance": summarize(historical),
        "trend": trend(recent, historical, policy), "recentAssignments": history[:recent_count],
        "assignmentEngagement": {
            "completedAssignments": totals["completedAssignments"], "questionsAttempted": totals["questionsAttempted"],
            "latestCompletionAt": history[0]["completedAt"] if history else None,
        },
        "learningPreferences": list(dict.fromkeys(
            value.strip() for value in preferences if isinstance(value, str) and value.strip()
        )),
        "lastUpdatedAt": None,
    }
