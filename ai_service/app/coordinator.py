import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, replace
from typing import Any

from ai_service.app.agents.tutor import TutorAgent
from ai_service.app.agents.adaptive import adaptive_plan
from ai_service.app.agent_execution import ExecutionContext
from ai_service.app.agent_registry import AgentId
from ai_service.app.errors import ServiceUnavailableError, UnsupportedIntentError
from ai_service.app.schemas import AgentStep


@dataclass(frozen=True)
class CoordinatedAnswer:
    content: str
    intent: str
    provider: str
    model: str
    input_tokens: int
    output_tokens: int
    workflow_id: str
    agent_steps: tuple[AgentStep, ...] = ()
    agent_id: AgentId = AgentId.TUTOR


@dataclass(frozen=True)
class CoordinatedWorkflow:
    task_type: str
    data: dict[str, Any]
    agent_steps: list[dict[str, Any]]
    workflow_id: str = ""


class Coordinator:
    """Routes authenticated requests to implemented specialist services."""

    async def learning_analysis_operation(
        self, context: ExecutionContext, operation: Callable[[], Awaitable[dict[str, Any]]],
    ) -> dict[str, Any]:
        return await context.run(
            AgentId.COORDINATOR, "Orchestrated trusted learning analysis.", operation,
        )

    _assessment_pattern = re.compile(r"\b(generate|create|grade|score)\b.*\b(quiz|assessment|test|questions?)\b", re.I)
    _analytics_pattern = re.compile(r"\b(analytics|performance trend|weak topics?|learning progress report)\b", re.I)
    _intent_patterns = (
        ("learning_support", re.compile(r"\b(learning path|study roadmap|what should i learn|learning plan)\b", re.I)),
        ("examination_preparation", re.compile(r"\b(exam|examination|previous paper|revision plan)\b", re.I)),
        ("assignment_support", re.compile(r"\b(assignment|submission|coding task|homework)\b", re.I)),
        ("project_research", re.compile(r"\b(project|research|paper|milestone|report)\b", re.I)),
        ("academic_support", re.compile(r"\b(syllabus|outcome|course|unit|lecture|notes?)\b", re.I)),
        ("performance_support", re.compile(r"\b(score|marks|progress|weak topic|performance)\b", re.I)),
    )

    def __init__(self, tutor: TutorAgent | None, agents: Any = None, specialists=None) -> None:
        self._tutor = tutor
        self._agents = agents
        self._specialists = specialists or {}

    async def handle(
        self,
        history: list[dict[str, str]],
        message: str,
        sources: list[dict[str, object]] | None = None,
        learning_context: dict[str, Any] | None = None,
        *,
        context: ExecutionContext | None = None,
        retrieve_sources: Callable[[], Awaitable[list[dict[str, object]]]] | None = None,
    ) -> CoordinatedAnswer:
        if self._tutor is None:
            raise UnsupportedIntentError("The Tutor Agent is not configured.")
        context = context or ExecutionContext(
            workflow_id="tutor",
            course_id=(learning_context or {}).get("course_id") or (learning_context or {}).get("courseId"),
        )
        result = await context.run(
            AgentId.COORDINATOR, "Routed the tutoring workflow and collected its result.",
            lambda: self._handle(history, message, sources, learning_context, context, retrieve_sources),
            expected=CoordinatedAnswer,
        )
        return replace(result, agent_steps=tuple(context.steps))

    async def _handle(self, history, message, sources, learning_context, context, retrieve_sources):
        intent = "summarize" if re.search(r"\b(summarize|summary|overview)\b", message, re.I) else "tutoring"
        for candidate, pattern in self._intent_patterns:
            if pattern.search(message):
                intent = candidate
                break
        if self._assessment_pattern.search(message):
            if not self._specialists:
                raise UnsupportedIntentError("Assessment generation is not available in this AI service.")
            intent = "examination_preparation"
        elif self._analytics_pattern.search(message):
            if not self._specialists:
                raise UnsupportedIntentError("Learning analytics are not available in this AI service.")
            intent = "performance_support"
        explicit = re.match(r"^/(tutor|learning|assignment|exam|performance)\b", message, re.I)
        adapter = {"examination_preparation": "exam", "assignment_support": "assignment", "performance_support": "performance", "learning_support": "learning"}.get(intent, "tutor")
        if explicit:
            adapter = explicit.group(1).lower()
            intent = {"tutor": "tutoring", "learning": "learning_support", "assignment": "assignment_support", "exam": "examination_preparation", "performance": "performance_support"}[adapter]
        agent = self._specialists.get(adapter, self._tutor)
        context.workflow_id = {
            "assignment": "assignment_generation", "exam": "exam_preparation",
        }.get(adapter, "research_planning" if intent == "project_research" else adapter)
        if context.course_id and learning_context is None:
            learning_context = await context.run(
                AgentId.KNOWLEDGE_GRAPH, "Loaded explicit concepts for the enrolled course.",
                lambda: self._agents.knowledge_graph.build(context.course_id),
                fields=("courseId", "concepts"),
            )
        if retrieve_sources is not None:
            sources = await retrieve_sources()
            context.evidence_refs = tuple(str(source["chunk_id"]) for source in sources)
        if self._agents is not None and self._specialists:
            evidence = await self._optional_agent(
                context, AgentId.LEARNING_ANALYTICS, "Loaded learner evidence for adaptive tutoring.",
                lambda: self._agents.learning_analytics.analyze(context.course_id),
            )
            if evidence is not None:
                plan = adaptive_plan(evidence)
                fields = ("estimatedConceptMastery", "evidenceNotes")
                if adapter in {"learning", "performance"}:
                    fields += ("verifiedAcademicMarks", "aiPractice", "reportedProgress")
                else:
                    plan.pop("practiceScores", None)
                evidence = {key: evidence[key] for key in fields if key in evidence}
                if adapter in {"learning", "exam", "performance"}:
                    recommendations = await self._optional_agent(
                        context, AgentId.RECOMMENDATION, "Selected evidence-based revision actions.",
                        lambda: self._agents.recommendation.recommend(context.course_id),
                        fields=("recommendations",),
                    )
                    if recommendations is not None:
                        evidence = {"analytics": evidence, "recommendations": recommendations}
                if adapter == "performance":
                    profile = await self._optional_agent(
                        context, AgentId.STUDENT_MODELING, "Summarized the student's academic engagement.",
                        lambda: self._agents.student_modeling.build_profile(context.course_id, persist=False),
                        fields=("enrolledCourses",),
                    )
                    if profile is not None:
                        evidence["engagement"] = {
                            key: profile[key] for key in ("learningActivityCount", "serverGradedAssessmentCount")
                            if key in profile
                        }
                    explanation = await context.run(
                        AgentId.EXPLAINABILITY, "Described the provenance of performance evidence.",
                        lambda: self._agents.explainability.explain(
                            {key: None for key in evidence},
                            [{"source": "authorized learner records", "fields": sorted(evidence)}],
                        ),
                        fields=("evidence", "provenance"),
                    )
                    evidence["explainability"] = {
                        "evidence": explanation["evidence"], "uncertainty": explanation.get("uncertainty"),
                    }
                learning_context = {
                    "adaptive_handoff": plan,
                    "student_learning_evidence": evidence,
                    "course_outline": learning_context,
                }

        async def generate() -> CoordinatedAnswer:
            if learning_context is None:
                content, usage = await agent.answer(history, message, sources)
            else:
                content, usage = await agent.answer(history, message, sources, learning_context=learning_context)
            return CoordinatedAnswer(
                content=content, intent=intent, provider=str(usage["provider"]), model=str(usage["model"]),
                input_tokens=int(usage["input_tokens"]), output_tokens=int(usage["output_tokens"]),
                workflow_id=context.workflow_id,
            )

        return await context.run(
            AgentId.TUTOR, "Generated academic guidance with the configured provider.",
            generate, expected=CoordinatedAnswer,
        )

    @staticmethod
    async def _optional_agent(context, agent_id, description, operation, **contract):
        try:
            return await context.run(agent_id, description, operation, **contract)
        except ServiceUnavailableError:
            return None

    async def execute(
        self, task_type: str, *, context: ExecutionContext | None = None, **payload: Any,
    ) -> CoordinatedWorkflow:
        workflow_id = {
            "assessment_generate": "assignment_generation",
            "assessment_evaluate": "assignment_generation",
            "personalized_learning": "learning",
            "learning_analytics": "performance",
            "insights": "performance",
        }.get(task_type, task_type)
        context = context or ExecutionContext(
            workflow_id=workflow_id, course_id=payload.get("course_id"), topic=payload.get("topic"),
        )
        context.workflow_id = workflow_id
        data = await context.run(
            AgentId.COORDINATOR, "Dispatched the workflow and collected its results.",
            lambda: self._execute(task_type, context, payload),
        )
        return CoordinatedWorkflow(
            task_type, data, [step.model_dump(mode="json") for step in context.steps], workflow_id,
        )

    async def faculty_assessment(self, context, assessment, load_course, **parameters):
        async def draft():
            return await assessment.generate_faculty_draft(course=await load_course(), **parameters)

        return await context.run(
            AgentId.COORDINATOR, "Routed the faculty draft request.",
            lambda: context.run(AgentId.ASSESSMENT, "Generated a faculty review draft.", draft, fields=("questions",)),
        )

    async def assignment_operation(self, context, description, operation):
        from ai_service.app.assignment_contracts import AssignmentDetail

        return await context.run(
            AgentId.COORDINATOR, "Routed the secure assignment operation.",
            lambda: context.run(AgentId.ASSESSMENT, description, operation, expected=AssignmentDetail),
            expected=AssignmentDetail,
        )

    async def _execute(self, task_type: str, context: ExecutionContext, payload: dict[str, Any]):
        if task_type == "research_planning":
            topic = str(payload.get("topic") or "").strip()
            problem = str(payload.get("message") or "").strip()
            if not topic:
                raise ValueError("A research topic is required.")
            return {
                "topic": topic,
                "source_verified": False,
                "notice": "This is a structured research planning template. No literature, citation, author, DOI, or publication has been verified.",
                "problem_statement": problem or f"Define the measurable problem addressed by {topic}.",
                "objectives": [
                    f"Define the scope and measurable outcome for {topic}.",
                    "Identify the target population, context, and constraints.",
                    "Evaluate the proposed approach using reproducible criteria.",
                ],
                "research_questions": [
                    f"What factors most affect the outcome in {topic}?",
                    "How can the proposed approach be evaluated against a clear baseline?",
                ],
                "proposal_structure": ["Introduction", "Problem statement", "Objectives", "Literature review", "Methodology", "Evaluation", "Limitations", "References"],
                "literature_review_plan": [
                    "Search authoritative scholarly indexes using topic-specific terms.",
                    "Record title, authors, venue, year, DOI, URL, and inclusion rationale.",
                    "Verify every citation against the source before submission.",
                ],
                "methodology_options": ["Systematic review", "Comparative experiment", "Survey or interview study", "Prototype and evaluation"],
                "milestones": ["Scope and questions", "Source collection and verification", "Methodology design", "Data or prototype work", "Analysis and review", "Final submission"],
            }
        if self._agents is None:
            raise UnsupportedIntentError("The requested specialist agents are not configured.")

        run = context.run
        course_id = context.course_id
        if task_type == "personalized_learning":
            profile = await run(
                "student_modeling",
                "Built an explainable profile from the authenticated student's authorized records.",
                lambda: self._agents.student_modeling.build_profile(course_id),
                fields=("enrolledCourses",),
            )
            mastery = await run(
                "knowledge_tracing",
                "Estimated concept mastery from recorded graded practice responses.",
                lambda: self._agents.knowledge_tracing.estimate(course_id),
                fields=("concepts",),
            )
            analytics = await run(
                "learning_analytics",
                "Separated verified academic marks, practice scores, and estimated mastery.",
                lambda: self._agents.learning_analytics.analyze(
                    course_id, mastery=context.previous_output(AgentId.KNOWLEDGE_TRACING),
                ),
                fields=("aiPractice", "estimatedConceptMastery"),
            )
            recommendations = await run(
                "recommendation",
                "Selected revision actions supported by course topics and learning evidence.",
                lambda: self._agents.recommendation.recommend(course_id),
                fields=("recommendations",),
            )
            data = {
                "profile": profile,
                "mastery": mastery,
                "analytics": analytics,
                "recommendations": recommendations,
            }
            evidence = [
                {"source": "student-owned learning profile", "fields": ["enrollments", "activity counts"]},
                {"source": "published course records", "fields": ["topics and explicit prerequisites"]},
            ]
            if analytics["aiPractice"]["attemptCount"]:
                evidence.append({
                    "source": "AI-generated practice responses",
                    "fields": ["practice scores", "estimated concept mastery"],
                })
            if analytics["verifiedAcademicMarks"]:
                evidence.append({
                    "source": "verified_subject_marks",
                    "fields": ["official academic marks"],
                })
            if analytics["officialExaminations"]:
                evidence.append({
                    "source": "published official examination evidence",
                    "fields": ["officialExaminations", "officialTopicEvidence", "faculty-confirmed outcome mappings"],
                })
            if analytics["attendanceContext"]:
                evidence.append({
                    "source": "attendance records",
                    "fields": ["participation context only; not concept mastery"],
                })
            data["explainability"] = await run(
                "explainability",
                "Described the evidence and uncertainty behind the personalized learning results.",
                lambda: self._agents.explainability.explain(
                    {key: None for key in data},
                    evidence,
                ),
                fields=("evidence", "provenance"),
            )
            return data

        if task_type == "student_modeling":
            data = await run(
                "student_modeling",
                "Built an explainable profile from the authenticated student's authorized records.",
                lambda: self._agents.student_modeling.build_profile(course_id),
                fields=("enrolledCourses",),
            )
        elif task_type == "knowledge_tracing":
            data = await run(
                "knowledge_tracing",
                "Estimated mastery using the documented Bayesian evidence model.",
                lambda: self._agents.knowledge_tracing.estimate(course_id),
                fields=("concepts",),
            )
        elif task_type in {"insights", "learning_analytics"}:
            data = await run(
                "learning_analytics",
                "Analyzed verified marks, server-graded results, practice scores, and estimated mastery separately.",
                lambda: self._agents.learning_analytics.analyze(course_id),
                fields=("aiPractice", "estimatedConceptMastery"),
            )
        elif task_type == "knowledge_graph":
            if not course_id:
                raise ValueError("A course ID is required for the knowledge graph.")
            data = await run(
                "knowledge_graph",
                "Built a course graph using only explicit source relationships.",
                lambda: self._agents.knowledge_graph.build(course_id),
                fields=("courseId", "concepts", "relationships"),
            )
        elif task_type == "recommendations":
            await run(
                "student_modeling",
                "Loaded the authenticated student's authorized learning profile.",
                lambda: self._agents.student_modeling.build_profile(course_id),
                fields=("enrolledCourses",),
            )
            data = await run(
                "recommendation",
                "Selected evidence-backed revision and practice actions.",
                lambda: self._agents.recommendation.recommend(course_id),
                fields=("recommendations",),
            )
        elif task_type == "assessment_generate":
            data = await run(
                "assessment",
                "Generated an explicitly AI-labeled practice assessment using Groq.",
                lambda: self._agents.assessment.generate(
                    course_id=course_id,
                    topic=context.topic,
                    difficulty=payload["difficulty"],
                    learning_objectives=payload["learning_objectives"],
                    question_count=payload["question_count"],
                    question_format=payload["question_format"],
                ),
                fields=("assessmentId", "questions"),
            )
        elif task_type == "assessment_evaluate":
            data = await run(
                "assessment",
                "Graded the student's AI-generated practice submission.",
                lambda: self._agents.assessment.evaluate(payload["assessment_id"], payload["answers"]),
                fields=("submissionId", "courseId", "questionResults"),
            )
            context.course_id = data["courseId"]
            mastery = data.get("masteryUpdates", [])
            await self._optional_agent(
                context, AgentId.STUDENT_MODELING, "Refreshed the learner profile after graded practice.",
                lambda: self._agents.student_modeling.build_profile(context.course_id),
                fields=("enrolledCourses",),
            )
            analytics = await self._optional_agent(
                context, "learning_analytics",
                "Recomputed learning insights after the practice submission.",
                lambda: self._agents.learning_analytics.analyze(context.course_id),
                fields=("aiPractice", "estimatedConceptMastery"),
            )
            recommendations = await self._optional_agent(
                context, "recommendation",
                "Selected follow-up practice from updated concept evidence.",
                lambda: self._agents.recommendation.recommend(context.course_id),
                fields=("recommendations",),
            )
            if analytics is not None:
                data["analytics"] = analytics
                data["adaptiveHandoff"] = adaptive_plan(analytics)
            if recommendations is not None:
                data["recommendations"] = recommendations
            data["masteryUpdates"] = mastery
        else:
            raise UnsupportedIntentError("The requested coordinator task is not implemented.")

        data["explainability"] = await run(
            "explainability",
            "Described the evidence and uncertainty behind the agent output.",
            lambda: self._agents.explainability.explain(
                {key: None for key in data},
                [{
                    "source": "authenticated student's authorized Supabase records",
                    "fields": sorted(key for key in data if key != "explainability"),
                }],
            ),
            fields=("evidence", "provenance"),
        )
        return data
