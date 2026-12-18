"""Deterministic analysis of committed, acknowledged practice evidence."""
import asyncio
from collections import Counter, defaultdict
from datetime import datetime, timezone
from functools import partial
import logging
from statistics import mean, median, pstdev
from uuid import UUID

import httpx
from postgrest.exceptions import APIError

from ai_service.app.agent_execution import ExecutionContext
from ai_service.app.agent_registry import AgentId
from ai_service.app.agents.learning import (
    ExplainabilityAgent, KnowledgeTracingAgent, LearningAnalyticsAgent,
    RecommendationAgent, StudentModelingAgent,
)
from ai_service.app.assignment_repository import AssignmentRepository
from ai_service.app.coordinator import Coordinator
from ai_service.app.errors import ForbiddenError, ServiceUnavailableError
from ai_service.app.student_profile import evidence_from_snapshot, references, summarize
from ai_service.app.trusted_tracing import estimate_mastery
from ai_service.app.student_profile_repository import StudentProfileRepository
from ai_service.app.supabase_client import create_admin_supabase_client, response_data

logger = logging.getLogger(__name__)


def analytics(rows, tracing, profile):
    assignments, difficulties, topics = defaultdict(list), defaultdict(list), defaultdict(list)
    for row in rows:
        assignments[row.assignment_id].append(row)
        difficulties[row.difficulty].append(row)
        if row.topic_id is not None:
            topics[row.course_id, row.subject_id, row.topic_id].append(row)
    history = []
    for group in sorted(assignments.values(), key=lambda g: g[0].assignment_number, reverse=True):
        first = group[0]
        totals = summarize(group)
        history.append({
            "assignmentId": str(first.assignment_id), "assignmentNumber": first.assignment_number,
            "courseId": str(first.course_id), "subjectId": str(first.subject_id),
            "completedAt": first.completed_at.isoformat(), **totals,
            "scorePercent": round(100 * totals["obtainedMarks"] / totals["maximumMarks"], 2),
            "difficultyCounts": dict(Counter(row.difficulty for row in group)),
            "topicIds": sorted({row.topic_id for row in group if row.topic_id is not None}),
        })
    scores = [100 * sum(row.obtained_marks for row in group) / sum(row.maximum_marks for row in group)
              for group in assignments.values()]
    return {
        "performance": summarize(rows), "history": history,
        "difficultyPerformance": {key: summarize(group) for key, group in sorted(difficulties.items())},
        "topicPerformance": [{"courseId": str(c), "subjectId": str(s), "topicId": t, **summarize(group)}
                             for (c, s, t), group in sorted(topics.items())],
        "masteryDistribution": dict(Counter(c["classification"] for c in tracing.get("concepts", []))),
        "subjectPerformance": profile.get("subjectPerformance", []),
        "recentPerformance": profile.get("recentPerformance"),
        "historicalPerformance": profile.get("historicalPerformance"),
        "engagement": profile.get("assignmentEngagement"),
        "evidenceSufficient": profile.get("evidenceSufficient", False),
        "trend": profile.get("trend", {"status": "INSUFFICIENT_EVIDENCE"}),
        "scoreDistribution": ({
            **{name: round(fn(scores), 2) for name, fn in
               (("mean", mean), ("median", median), ("min", min), ("max", max))},
            "populationStdDev": round(pstdev(scores), 2) if len(scores) > 1 else None,
        } if scores else None),
    }


def recommendations(tracing, profile, analysis, catalog=()):
    reported = {(p["courseId"], p["subjectId"], p["topicId"]): p for p in analysis["topicPerformance"]}
    curriculum = {(str(item.courseId), str(item.subjectId)): item for item in catalog}
    foundations = set()
    for (course, subject), entry in curriculum.items():
        authorized = {topic.id for topic in entry.topics}
        for row in entry.courseTopics:
            if not isinstance(row, dict) or not isinstance(row.get("id"), str) or row["id"] not in authorized:
                continue
            prerequisites = row.get("prerequisites", [])
            if isinstance(prerequisites, str):
                prerequisites = [prerequisites]
            if isinstance(prerequisites, list):
                foundations.update((course, subject, topic) for topic in prerequisites
                                   if isinstance(topic, str) and topic in authorized and topic != row["id"])
    items = []
    for concept in tracing["concepts"]:
        course, subject, topic = (concept[key] for key in ("courseId", "subjectId", "topicId"))
        performance = reported[course, subject, topic]
        if concept["difficultySignal"] == "RECURRING_DIFFICULTY":
            priority, action, reason = 1, "REVIEW", "RECURRING_DIFFICULTY"
        elif (course, subject, topic) in foundations and concept["sufficient"] and performance["accuracy"] < 50:
            priority, action, reason = 2, "REVIEW", "VERIFIED_PREREQUISITE"
        elif concept["sufficient"] and concept["change"] is not None and concept["change"] <= -5:
            priority, action, reason = 3, "REVIEW", "DECLINING_ESTIMATE"
        elif not concept["sufficient"]:
            priority, action, reason = 4, "PRACTICE", "INSUFFICIENT_EVIDENCE"
        elif concept["classification"] in {"DEVELOPING", "WEAK"}:
            priority, action, reason = 5, "PRACTICE", "DEVELOPING_ESTIMATE"
        else:
            priority, action, reason = 6, "PRACTICE", "MAINTENANCE"
        items.append({
            "id": f"{course}:{subject}:{topic}", "courseId": course, "subjectId": subject, "topicId": topic,
            "priority": priority, "action": action, "reason": reason,
            "estimatedMinutes": 15 if action == "REVIEW" else 10,
            "evidenceRefs": concept["evidenceRefs"], "evidenceCount": concept["evidenceCount"],
            "estimate": concept["estimate"], "assessmentAt": concept["lastAssessmentAt"],
            "confidence": "SUPPORTED" if concept["sufficient"] else "LIMITED",
            "correct": performance["correct"], "total": performance["totalQuestions"],
            "suggestedDifficulty": "Easy" if action == "REVIEW" else "Medium",
            "objective": "Review the topic and demonstrate correct application on new questions."
                         if action == "REVIEW" else "Answer new questions on this topic and review the feedback.",
        })
    return {"recommendations": sorted(items, key=lambda item: (item["priority"], item["id"])),
            "recordedPreferences": profile.get("learningPreferences", [])}


def explanations(plan):
    reasons = {
        "RECURRING_DIFFICULTY": "Incorrect answers were recorded on more than one completed assignment.",
        "VERIFIED_PREREQUISITE": "An authorized curriculum relationship identifies this topic as a prerequisite, and practice accuracy is below 50%.",
        "DECLINING_ESTIMATE": "The latest practice changed the estimate downward by at least five points.",
        "INSUFFICIENT_EVIDENCE": "More answered questions across separate assignments are needed.",
        "DEVELOPING_ESTIMATE": "The weighted practice estimate indicates that further practice may help.",
        "MAINTENANCE": "Use spaced practice to maintain performance on this topic.",
    }
    return {"explanations": [{
        "recommendationId": item["id"], "reason": reasons[item["reason"]],
        "producingAgent": "recommendation", "explainingAgent": "explainability",
        "estimate": item["estimate"], "correct": item["correct"], "total": item["total"],
        "method": "deterministic_practice_rules_v1", "evidenceRefs": item["evidenceRefs"],
        "evidenceCount": item["evidenceCount"], "confidence": item["confidence"],
        "assessmentAt": item["assessmentAt"],
        "limitations": "Generated practice is limited evidence. The suggested time is an estimate.",
    } for item in plan["recommendations"]]}


class LearningAnalysis:
    def __init__(self, settings, actor):
        self.settings = settings
        self.actor = UUID(str(actor))
        self.repository = StudentProfileRepository(settings, self.actor)
        self.calculation_key = self.repository.calculation_key + ":phase4-v2:" + str(settings.tracing_thresholds)

    def _rpc(self, revision, operation, **arguments):
        try:
            client = create_admin_supabase_client(self.settings)
            result = response_data(client.rpc("learning_analysis_run", {
                "actor": str(self.actor), "operation": operation, "calculation_key": self.calculation_key,
                "revision_id": revision, **arguments,
            }).execute())
        except APIError as error:
            if error.code == "42501":
                raise ForbiddenError("Learning analysis is unavailable to this account.") from error
            raise ServiceUnavailableError("Learning analysis storage is unavailable.") from error
        except httpx.HTTPError as error:
            raise ServiceUnavailableError("Learning analysis storage is unavailable.") from error
        if not isinstance(result, dict) or not isinstance(result.get("status"), str):
            raise ServiceUnavailableError("Learning analysis storage returned an invalid response.")
        return result

    async def _call(self, revision, operation, **arguments):
        return await asyncio.to_thread(self._rpc, revision, operation, **arguments)

    async def _snapshot(self):
        snapshot = await self.repository.snapshot(calculation_key=self.calculation_key)
        try:
            return snapshot["revision"], evidence_from_snapshot(self.actor, snapshot)[1]
        except (KeyError, ValueError) as error:
            raise ServiceUnavailableError("The learning evidence is inconsistent.") from error

    async def overview(self):
        revision, _ = await self._snapshot()
        result = await self._call(revision, "read")
        expires_at = result.pop("expires_at", None)
        if result["status"] == "PROCESSING" and expires_at and datetime.fromisoformat(expires_at) <= datetime.now(timezone.utc):
            result["status"] = "FAILED"
        return {"revision": revision, **result}

    async def individual(self, assignment_id):
        _, rows = await self._snapshot()
        selected = [row for row in rows if row.assignment_id == assignment_id]
        if not selected:
            raise ForbiddenError("No eligible learning evidence for this assignment.")
        tracing = estimate_mastery(selected, self.settings.tracing_thresholds)
        analysis = analytics(selected, tracing, {})
        return {**analysis, **tracing, **recommendations(tracing, {}, analysis), "evidenceRefs": references(selected)}

    async def process(self, request_id=None):
        revision, rows = await self._snapshot()
        claim = await self._call(revision, "claim")
        token = claim.get("token")
        if token is None:
            return claim["status"]
        stages = claim["stages"]
        context = ExecutionContext(request_id=request_id, actor_id=str(self.actor), workflow_id="learning_analysis")
        model = StudentModelingAgent.for_assignment_actor(self.settings, self.actor)

        async def stage(name, handler):
            existing = stages.get(name, {})
            if existing.get("status") == "COMPLETED":
                return existing["output"]
            try:
                output = await handler()
                result = await self._call(revision, "stage", claim_token=token, stage_name=name, stage_output=output)
            except Exception:
                try:
                    await self._call(revision, "fail", claim_token=token, stage_name=name)
                except (ForbiddenError, ServiceUnavailableError):
                    logger.warning("Could not persist learning analysis failure", extra={"stage": name})
                raise
            if result["status"] == "STALE":
                raise StaleAnalysis
            return output

        async def evidence():
            return {"performance": summarize(rows), "evidenceRefs": references(rows)}

        async def prepare_plan(tracing, profile, analysis):
            catalog = await AssignmentRepository(self.settings, "", str(self.actor)).catalog()
            return await RecommendationAgent.plan_assignments(tracing, profile, analysis, catalog)

        async def execute():
            await stage("assignment_evidence", evidence)
            profile = await stage("student_modeling", partial(
                context.run, AgentId.STUDENT_MODELING, "Updated trusted student profile.", model.assignment_profile,
            ))
            tracing = await stage("knowledge_tracing", partial(
                context.run, AgentId.KNOWLEDGE_TRACING, "Estimated concept mastery from practice.",
                partial(KnowledgeTracingAgent.trace_assignments, rows, self.settings.tracing_thresholds),
                fields=("concepts",),
            ))
            analysis = await stage("learning_analytics", partial(
                context.run, AgentId.LEARNING_ANALYTICS, "Computed practice performance analytics.",
                partial(LearningAnalyticsAgent.analyze_assignments, rows, tracing, profile),
            ))
            plan = await stage("recommendation", partial(
                context.run, AgentId.RECOMMENDATION, "Ranked evidence-based practice actions.",
                partial(prepare_plan, tracing, profile, analysis), fields=("recommendations",),
            ))
            await stage("explainability", partial(
                context.run, AgentId.EXPLAINABILITY, "Linked practice actions to evidence.",
                partial(ExplainabilityAgent.explain_assignment_plan, plan),
            ))
            return await self._call(revision, "finish", claim_token=token)

        try:
            result = await Coordinator(None).learning_analysis_operation(context, execute)
        except StaleAnalysis:
            return "STALE"
        return result["status"]


class StaleAnalysis(Exception):
    """A newer authorized snapshot or processing lease superseded this run."""
