import type { AssignmentDetail, AssignmentDifficulty, AssignmentSubject, AssignmentSummary } from './assignments';

export interface Performance {
  completedAssignments: number;
  totalQuestions: number;
  questionsAttempted: number;
  correct: number;
  incorrect: number;
  unanswered: number;
  obtainedMarks: number;
  maximumMarks: number;
  accuracy: number | null;
}

interface Topic { courseId: string; subjectId: string; topicId: string }
interface Evidence { assignmentId: string; questionId: string }

export interface Concept extends Topic {
  estimate: number | null;
  previous: number | null;
  change: number | null;
  classification: string;
  sufficient: boolean;
  evidenceCount: number;
  difficultySignal: string | null;
  lastAssessmentAt: string;
  history?: { assignmentId: string; previous: number | null; estimate: number | null; completedAt: string; evidenceRefs: Evidence[] }[];
}

export interface PracticePlan extends Topic {
  id: string;
  priority: number;
  action: string;
  estimatedMinutes: number;
  objective: string;
  suggestedDifficulty: AssignmentDifficulty;
  evidenceRefs: Evidence[];
}

interface Explanation {
  recommendationId: string;
  reason: string;
  producingAgent: string;
  method: string;
  correct: number;
  total: number;
  estimate: number | null;
  limitations: string;
}

interface Analytics {
  performance: Performance;
  history: (Performance & { assignmentId: string; assignmentNumber: number; subjectId: string; completedAt: string; scorePercent: number })[];
  topicPerformance: (Topic & Performance)[];
  masteryDistribution: Record<string, number>;
  trend: { status: string; changePoints?: number | null };
  scoreDistribution: { mean: number; median: number; min: number; max: number } | null;
}

interface Stage<T> { status: 'COMPLETED' | 'FAILED'; output?: T }

export interface LearningAnalysis {
  revision: string;
  status: 'NOT_ELIGIBLE' | 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'STALE';
  updated_at?: string;
  catalog: AssignmentSubject[];
  assignments: AssignmentSummary[];
  stages?: {
    student_modeling?: Stage<{
      strengths: Topic[];
      weaknesses: Topic[];
      subjectPerformance: (Performance & { subjectId: string })[];
      topicPerformance: (Performance & Topic & { classification: string; evidenceCount: number })[];
    }>;
    knowledge_tracing?: Stage<{ concepts: Concept[]; limitations: string }>;
    learning_analytics?: Stage<Analytics>;
    recommendation?: Stage<{ recommendations: PracticePlan[] }>;
    explainability?: Stage<{ explanations: Explanation[] }>;
  };
}

export interface IndividualAnalysis extends Analytics {
  assignment: AssignmentDetail;
  concepts: Concept[];
  recommendations: PracticePlan[];
  evidenceRefs: Evidence[];
}

export interface AssignmentLaunch { assignmentId?: string; courseId?: string; topicId?: string; difficulty?: AssignmentDifficulty }
