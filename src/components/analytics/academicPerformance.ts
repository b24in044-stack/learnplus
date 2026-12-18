import type { Course, OfficialExamStudentResult } from '../../types';

export type MseNumber = 1 | 2;

export interface MarksSummary {
  earnedMarks: number;
  maximumMarks: number;
  percentage: number;
}

export interface SubjectExamSummary {
  courseId: string;
  courseCode: string;
  courseTitle: string;
  mse1: MarksSummary | null;
  mse2: MarksSummary | null;
  overall: MarksSummary | null;
  improvement: number | null;
}

export interface AcademicExamSummary {
  subjects: SubjectExamSummary[];
  mse1: MarksSummary | null;
  mse2: MarksSummary | null;
  improvement: number | null;
  highestSubject: SubjectExamSummary | null;
  lowestSubject: SubjectExamSummary | null;
}

export interface UnitExamPerformance {
  resultId: string;
  courseId: string;
  courseCode: string;
  courseTitle: string;
  examinationTitle: string;
  mseNumber: MseNumber | null;
  unitId: string;
  unitTitle: string;
  earnedMarks: number;
  maximumMarks: number;
  percentage: number;
}

export function getMseNumber(result: Pick<OfficialExamStudentResult, 'examinationTitle' | 'examinationType'>): MseNumber | null {
  const match = `${result.examinationType} ${result.examinationTitle}`.match(/\bmse[\s-]*([12])\b/i);
  if (match?.[1] === '1') return 1;
  if (match?.[1] === '2') return 2;
  return null;
}

function summarize(results: OfficialExamStudentResult[]): MarksSummary | null {
  if (results.length === 0) return null;
  let earnedMarks = 0;
  let maximumMarks = 0;
  for (const result of results) {
    if (
      !Number.isFinite(result.marks)
      || !Number.isFinite(result.maximumMarks)
      || result.maximumMarks <= 0
      || result.marks < 0
      || result.marks > result.maximumMarks
    ) {
      throw new Error(`Published marks are invalid for ${result.examinationTitle}.`);
    }
    earnedMarks += result.marks;
    maximumMarks += result.maximumMarks;
  }
  return {
    earnedMarks,
    maximumMarks,
    percentage: earnedMarks / maximumMarks * 100,
  };
}

export function buildAcademicExamSummary(
  results: OfficialExamStudentResult[],
  authorizedCourses: Course[],
): AcademicExamSummary {
  const courseIds = new Set(authorizedCourses.map((course) => course.id));
  const currentResults = results.filter((result) => courseIds.has(result.courseId) && getMseNumber(result) !== null);
  const subjects = authorizedCourses.map((course) => {
    const courseResults = currentResults.filter((result) => result.courseId === course.id);
    const mse1Results = courseResults.filter((result) => getMseNumber(result) === 1);
    const mse2Results = courseResults.filter((result) => getMseNumber(result) === 2);
    const mse1 = summarize(mse1Results);
    const mse2 = summarize(mse2Results);
    const overall = summarize([...mse1Results, ...mse2Results]);
    return {
      courseId: course.id,
      courseCode: course.code,
      courseTitle: course.title,
      mse1,
      mse2,
      overall,
      improvement: mse1 && mse2 ? mse2.percentage - mse1.percentage : null,
    };
  });
  const pairedSubjects = subjects.filter((subject) => subject.improvement !== null);
  const overallSummary = (mseNumber: MseNumber) => summarize(
    currentResults.filter((result) => getMseNumber(result) === mseNumber),
  );
  const rankedSubjects = subjects.filter((subject) => subject.overall !== null);
  return {
    subjects,
    mse1: overallSummary(1),
    mse2: overallSummary(2),
    improvement: pairedSubjects.length
      ? pairedSubjects.reduce((total, subject) => total + (subject.improvement || 0), 0) / pairedSubjects.length
      : null,
    highestSubject: rankedSubjects.reduce<SubjectExamSummary | null>(
      (highest, subject) => !highest || (subject.overall?.percentage ?? 0) > (highest.overall?.percentage ?? 0)
        ? subject
        : highest,
      null,
    ),
    lowestSubject: rankedSubjects.reduce<SubjectExamSummary | null>(
      (lowest, subject) => !lowest || (subject.overall?.percentage ?? 0) < (lowest.overall?.percentage ?? 0)
        ? subject
        : lowest,
      null,
    ),
  };
}

export function buildUnitExamPerformance(results: OfficialExamStudentResult[]): UnitExamPerformance[] {
  return results.flatMap((result) => {
    const units = new Map<string, { title: string; earnedMarks: number; maximumMarks: number }>();
    for (const question of result.questionResults) {
      if (!question.courseUnitId || !question.courseUnitTitle) continue;
      const current = units.get(question.courseUnitId) ?? {
        title: question.courseUnitTitle,
        earnedMarks: 0,
        maximumMarks: 0,
      };
      current.earnedMarks += question.marks;
      current.maximumMarks += question.maximumMarks;
      units.set(question.courseUnitId, current);
    }
    return [...units.entries()]
      .filter(([, unit]) => unit.maximumMarks > 0)
      .map(([unitId, unit]) => ({
        resultId: result.id,
        courseId: result.courseId,
        courseCode: result.courseCode || '',
        courseTitle: result.courseTitle,
        examinationTitle: result.examinationTitle,
        mseNumber: getMseNumber(result),
        unitId,
        unitTitle: unit.title,
        earnedMarks: unit.earnedMarks,
        maximumMarks: unit.maximumMarks,
        percentage: unit.earnedMarks / unit.maximumMarks * 100,
      }));
  });
}
