export type AssignmentDifficulty = 'Easy' | 'Medium' | 'Hard' | 'Mixed';
export type AssignmentOptionId = 'A' | 'B' | 'C' | 'D';
export type AssignmentStatus = 'GENERATED' | 'IN_PROGRESS' | 'SUBMITTED' | 'GRADED' | 'RESULTS_PUBLISHED';
export type AssignmentAnalysisStatus = 'NOT_ELIGIBLE' | 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
export type AssignmentAnswers = Record<string, AssignmentOptionId>;

export interface CurriculumTopic {
  id: string;
  title: string;
  description: string;
}

export interface AssignmentSubject {
  courseId: string;
  subjectId: string;
  subject: string;
  courseTitle: string;
  description: string;
  topics: CurriculumTopic[];
}

export interface NewAssignmentRequest {
  requestId: string;
  courseId: string;
  topicIds: string[];
  difficulty: AssignmentDifficulty;
  questionCount: number;
}

export interface AssignmentQuestion {
  id: string;
  question: string;
  options: { id: AssignmentOptionId; text: string }[];
  subjectId: string;
  topicId: string | null;
  difficulty: Exclude<AssignmentDifficulty, 'Mixed'>;
  maximumMarks: number;
  evidenceRefs: string[];
}

export interface AssignmentSummary {
  id: string;
  number: number;
  courseId: string;
  subjectId: string;
  subject: string;
  topics: CurriculumTopic[];
  difficulty: AssignmentDifficulty;
  questionCount: number;
  status: AssignmentStatus;
  analysisStatus: AssignmentAnalysisStatus;
  revision: number;
  createdAt: string;
  submittedAt: string | null;
  gradedAt: string | null;
  publishedAt: string | null;
  displayedAt: string | null;
  obtainedMarks: number | null;
  maximumMarks: number | null;
  accuracy: number | null;
}

export interface AssignmentDetail extends AssignmentSummary {
  questions: AssignmentQuestion[];
  responses: AssignmentAnswers;
  result: {
    correct: number;
    incorrect: number;
    unanswered: number;
    obtainedMarks: number;
    maximumMarks: number;
    accuracy: number;
    topics: { id: string | null; questions: number; correct: number; obtained: number; maximum: number }[];
    questions: (AssignmentQuestion & {
      selectedOptionId: AssignmentOptionId | null;
      correctOptionId: AssignmentOptionId;
      correct: boolean;
      obtainedMarks: number;
      explanation: string;
    })[];
  } | null;
}
