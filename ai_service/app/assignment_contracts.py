from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from typing import Annotated

Difficulty = Literal["Easy", "Medium", "Hard", "Mixed"]
QuestionDifficulty = Literal["Easy", "Medium", "Hard"]
OptionId = Literal["A", "B", "C", "D"]
AssignmentStatus = Literal["GENERATED", "IN_PROGRESS", "SUBMITTED", "GRADED", "RESULTS_PUBLISHED"]
AnalysisStatus = Literal["NOT_ELIGIBLE", "PENDING", "PROCESSING", "COMPLETED", "FAILED"]
TopicId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]


class AssignmentGenerateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    requestId: UUID
    courseId: UUID
    topicIds: list[TopicId] = Field(default_factory=list, max_length=10)
    difficulty: Difficulty
    questionCount: int = Field(ge=1, le=10, strict=True)


class AssignmentResponses(BaseModel):
    model_config = ConfigDict(extra="forbid")
    responses: dict[UUID, OptionId] = Field(max_length=10)
    revision: int = Field(ge=0, strict=True)


class CurriculumTopic(BaseModel):
    id: TopicId
    title: str
    description: str = ""


class AssignmentSubject(BaseModel):
    courseId: UUID
    subjectId: UUID
    subject: str
    courseTitle: str
    description: str = ""
    topics: list[CurriculumTopic] = Field(default_factory=list)
    courseTopics: list[object] = Field(default_factory=list, exclude=True)


class GeneratedAssignmentQuestion(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    question: str = Field(min_length=1, max_length=1000)
    options: list[Annotated[str, StringConstraints(min_length=1, max_length=300)]] = Field(min_length=4, max_length=4)
    correctOptionId: OptionId
    explanation: str = Field(min_length=1, max_length=600)
    topicId: TopicId | None
    difficulty: QuestionDifficulty
    evidenceRefs: list[str] = Field(default_factory=list, max_length=5)


class GeneratedAssignment(BaseModel):
    model_config = ConfigDict(extra="forbid")
    questions: list[GeneratedAssignmentQuestion] = Field(min_length=1, max_length=10)


class PublicOption(BaseModel):
    id: OptionId
    text: str


class PublicAssignmentQuestion(BaseModel):
    id: UUID
    question: str
    options: list[PublicOption] = Field(min_length=4, max_length=4)
    subjectId: UUID
    topicId: str | None
    difficulty: QuestionDifficulty
    maximumMarks: Literal[1]
    evidenceRefs: list[str]


class PublishedQuestion(PublicAssignmentQuestion):
    selectedOptionId: OptionId | None
    correctOptionId: OptionId
    correct: bool
    obtainedMarks: int
    explanation: str


class TopicResult(BaseModel):
    id: str | None
    questions: int
    correct: int
    obtained: int
    maximum: int


class PublishedAssignmentResult(BaseModel):
    correct: int
    incorrect: int
    unanswered: int
    obtainedMarks: int
    maximumMarks: int
    accuracy: float
    questions: list[PublishedQuestion]
    topics: list[TopicResult]


class AssignmentSummary(BaseModel):
    id: UUID
    number: int
    courseId: UUID
    subjectId: UUID
    subject: str
    topics: list[CurriculumTopic]
    difficulty: Difficulty
    questionCount: int
    revision: int
    status: AssignmentStatus
    analysisStatus: AnalysisStatus
    createdAt: datetime
    submittedAt: datetime | None = None
    gradedAt: datetime | None = None
    publishedAt: datetime | None = None
    displayedAt: datetime | None = None
    obtainedMarks: int | None = None
    maximumMarks: int | None = None
    accuracy: float | None = None


class AssignmentDetail(AssignmentSummary):
    questions: list[PublicAssignmentQuestion]
    responses: dict[UUID, OptionId]
    result: PublishedAssignmentResult | None = None

    @model_validator(mode="after")
    def published_result_only(self):
        if (self.status == "RESULTS_PUBLISHED") != (self.result is not None):
            raise ValueError("Published assignment result does not match its lifecycle state.")
        return self
