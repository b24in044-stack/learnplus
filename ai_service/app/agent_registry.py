from dataclasses import dataclass
from enum import StrEnum
from types import MappingProxyType


class AgentId(StrEnum):
    COORDINATOR = "coordinator"
    TUTOR = "tutor"
    ASSESSMENT = "assessment"
    STUDENT_MODELING = "student_modeling"
    KNOWLEDGE_TRACING = "knowledge_tracing"
    LEARNING_ANALYTICS = "learning_analytics"
    KNOWLEDGE_GRAPH = "knowledge_graph"
    RECOMMENDATION = "recommendation"
    EXPLAINABILITY = "explainability"


@dataclass(frozen=True)
class AgentDefinition:
    name: str
    responsibility: str
    handlers: tuple[str, ...]
    academic_context: str
    permissions: str
    uses_groq: bool = False
    needs_database: bool = True

    @property
    def dependencies(self) -> list[str]:
        return [
            "Supabase Auth",
            *(["PostgreSQL"] if self.needs_database else []),
            *(["Groq"] if self.uses_groq else []),
        ]


AGENT_REGISTRY = MappingProxyType({
    AgentId.COORDINATOR: AgentDefinition(
        "Coordinator Agent", "Dispatch workflows and assemble their results.", ("handle", "execute", "faculty_assessment"),
        "Authenticated actor, workflow and optional course.", "Delegates to authorized repositories.", needs_database=False,
    ),
    AgentId.TUTOR: AgentDefinition(
        "Tutor Agent", "Generate contextual academic guidance.", ("answer",),
        "Owned chat history, authorized course evidence and optional retrieved passages.",
        "Read scoped context. The API persists the turn under the student account.", uses_groq=True,
    ),
    AgentId.ASSESSMENT: AgentDefinition(
        "Assessment Agent", "Generate practice and drafts and grade submitted practice.",
        ("generate", "evaluate", "generate_faculty_draft", "generate_assignment"), "Enrolled student or assigned faculty course and validated assessment inputs.",
        "Student-owned practice records or assigned faculty course. Redact practice answer references at the API.", uses_groq=True,
    ),
    AgentId.STUDENT_MODELING: AgentDefinition(
        "Student Modeling Agent", "Summarize profile, preferences, engagement and history.", ("build_profile",),
        "Approved student profile and optional authorized course.", "Read own learner evidence and update own derived profile.",
    ),
    AgentId.KNOWLEDGE_TRACING: AgentDefinition(
        "Knowledge Tracing Agent", "Estimate and update mastery from graded evidence.", ("estimate", "update_from_responses"),
        "Student-owned mastery or server-scored practice responses.", "Read own estimates and update via existing mastery RPC.",
    ),
    AgentId.LEARNING_ANALYTICS: AgentDefinition(
        "Learning Analytics Agent", "Summarize performance, progress and engagement.", ("analyze",),
        "Authorized progress, activity, marks and practice.", "Read authenticated student's scoped evidence.",
    ),
    AgentId.KNOWLEDGE_GRAPH: AgentDefinition(
        "Knowledge Graph Agent", "Resolve explicit curriculum concepts and prerequisites.", ("build",),
        "Enrolled course.", "Read authorized course topic metadata.",
    ),
    AgentId.RECOMMENDATION: AgentDefinition(
        "Recommendation Agent", "Recommend revision based on available mastery and course evidence.", ("recommend",),
        "Own mastery, course graph and published materials.", "Read authorized, course-matched records only.",
    ),
    AgentId.EXPLAINABILITY: AgentDefinition(
        "Explainability Agent", "Describe provenance and limits of validated results.", ("explain",),
        "Workflow output fields and evidence references.", "No direct database access.", needs_database=False,
    ),
})


WORKSPACE_AGENTS = MappingProxyType({
    "assignment_generation": (AgentId.ASSESSMENT, AgentId.COORDINATOR, AgentId.STUDENT_MODELING, AgentId.KNOWLEDGE_TRACING, AgentId.RECOMMENDATION),
    "learning": (AgentId.STUDENT_MODELING, AgentId.KNOWLEDGE_TRACING, AgentId.LEARNING_ANALYTICS, AgentId.RECOMMENDATION, AgentId.EXPLAINABILITY),
    "exam_preparation": (AgentId.ASSESSMENT, AgentId.TUTOR, AgentId.RECOMMENDATION, AgentId.KNOWLEDGE_TRACING),
    "performance": (AgentId.LEARNING_ANALYTICS, AgentId.STUDENT_MODELING, AgentId.EXPLAINABILITY, AgentId.RECOMMENDATION),
    "tutor": (AgentId.TUTOR, AgentId.KNOWLEDGE_TRACING, AgentId.KNOWLEDGE_GRAPH, AgentId.RECOMMENDATION),
})


def agent_definition(agent_id: str | AgentId) -> AgentDefinition:
    return AGENT_REGISTRY[AgentId(agent_id)]
