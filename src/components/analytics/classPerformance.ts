export interface ClassStudent {
  id: string; name: string; roll: string; enrolledAt: string; section: string | null;
}
export interface ClassAnalyticsData {
  students: ClassStudent[];
  semester: string | null;
  demo: boolean;
  passPercentage: number | null;
  units: { id: string; title: string }[];
  outcomes: { id: string; code: string }[];
  exams: {
    id: string; title: string; examination_type: string; maximum_marks: number; published_at: string;
    marks: { student_id: string; marks: number; question_marks: { question_id: string; marks: number }[] }[];
    questions: { id: string; maximum_marks: number; course_unit_id: string | null; course_outcome_id: string | null; topic_title: string | null }[];
  }[];
  assignments: {
    id: string; title: string; max_points: number; due_at: string | null; created_at: string;
    submissions: { student_id: string; submitted_at: string | null; grade: number | null; graded_at: string | null }[];
  }[];
}

export const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
export const percent = (value: number, total: number) => total > 0 ? value / total * 100 : null;
export const formatPercent = (value: number | null) => value === null ? '—' : `${value.toFixed(1)}%`;
export const formatChange = (value: number | null) => value === null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(1)} pp`;

export function analyzeClass(data: ClassAnalyticsData, filters: {
  section: string; exam: string; assignment: string; from: string; to: string;
}, now: number) {
  const inRange = (timestamp: string) => {
    const date = timestamp.slice(0, 10);
    return (!filters.from || date >= filters.from) && (!filters.to || date <= filters.to);
  };
  const students = data.students.filter((student) => !filters.section || (student.section ?? 'Unspecified') === filters.section);
  const byId = new Map(students.map((student) => [student.id, {
    ...student, mse1: [] as number[], mse2: [] as number[], eligible1: 0, eligible2: 0,
    missing: [] as string[], upcoming: 0, grades: [] as number[], submitted: 0, eligibleAssignments: 0,
  }]));
  const evidence = new Map<string, { earned: number; possible: number; observations: number }>();
  const recordEvidence = (key: string, marks: number, maximum: number) => {
    const entry = evidence.get(key) ?? { earned: 0, possible: 0, observations: 0 };
    entry.earned += marks;
    entry.possible += maximum;
    entry.observations += 1;
    evidence.set(key, entry);
  };
  for (const exam of data.exams) {
    const mse = `${exam.examination_type} ${exam.title}`.match(/\bmse[\s-]*([12])\b/i)?.[1];
    if (!mse || !inRange(exam.published_at)) continue;
    for (const student of byId.values()) {
      if (student.enrolledAt > exam.published_at) continue;
      if (mse === '1') student.eligible1++;
      else student.eligible2++;
    }
    const questions = new Map(exam.questions.map((question) => [question.id, question]));
    for (const mark of exam.marks) {
      const student = byId.get(mark.student_id);
      const score = percent(mark.marks, exam.maximum_marks);
      if (!student || student.enrolledAt > exam.published_at || score === null || score < 0 || score > 100) continue;
      (mse === '1' ? student.mse1 : student.mse2).push(score);
      if (filters.exam && mse !== filters.exam) continue;
      for (const detail of mark.question_marks) {
        const question = questions.get(detail.question_id);
        if (!question || detail.marks < 0 || detail.marks > question.maximum_marks) continue;
        if (question.course_unit_id) recordEvidence(`unit:${question.course_unit_id}`, detail.marks, question.maximum_marks);
        if (question.course_outcome_id) recordEvidence(`outcome:${question.course_outcome_id}`, detail.marks, question.maximum_marks);
        if (question.topic_title) recordEvidence(`topic:${question.topic_title}`, detail.marks, question.maximum_marks);
      }
    }
  }
  const assignments = data.assignments
    .filter((assignment) => (!filters.assignment || filters.assignment === assignment.id) && inRange(assignment.due_at ?? assignment.created_at))
    .sort((left, right) => (left.due_at ?? left.created_at).localeCompare(right.due_at ?? right.created_at))
    .map((assignment) => {
      const results = { eligible: 0, onTime: 0, late: 0, missing: 0, upcoming: 0, graded: 0, pending: 0 };
      const grades: number[] = [];
      const submissions = new Map(assignment.submissions.map((submission) => [submission.student_id, submission]));
      for (const student of byId.values()) {
        if (assignment.due_at && student.enrolledAt > assignment.due_at) continue;
        results.eligible++;
        student.eligibleAssignments++;
        const submission = submissions.get(student.id);
        if (!submission?.submitted_at) {
          if (!assignment.due_at || Date.parse(assignment.due_at) <= now) {
            results.missing++;
            student.missing.push(assignment.title);
          } else {
            results.upcoming++;
            student.upcoming++;
          }
          continue;
        }
        student.submitted++;
        if (assignment.due_at && submission.submitted_at > assignment.due_at) results.late++;
        else results.onTime++;
        const grade = submission.grade === null || !submission.graded_at ? null : percent(submission.grade, assignment.max_points);
        if (grade === null || grade < 0 || grade > 100) results.pending++;
        else {
          results.graded++;
          grades.push(grade);
          student.grades.push(grade);
        }
      }
      return { ...assignment, ...results, grades, average: mean(grades), rate: percent(results.onTime + results.late, results.eligible) };
    });
  const reports = [...byId.values()].map((student) => {
    const mse1 = mean(student.mse1);
    const mse2 = mean(student.mse2);
    const scores = filters.exam === '1' ? student.mse1 : filters.exam === '2' ? student.mse2 : [...student.mse1, ...student.mse2];
    const expected = (filters.exam === '2' ? 0 : student.eligible1) + (filters.exam === '1' ? 0 : student.eligible2);
    const examScore = mean(scores);
    const belowPass = examScore !== null && data.passPercentage !== null && examScore < data.passPercentage;
    return {
      ...student, mse1, mse2, examScore, expected, assessed: scores.length,
      change: mse1 === null || mse2 === null ? null : mse2 - mse1,
      assignmentScore: mean(student.grades), belowPass, support: belowPass || student.missing.length > 0,
    };
  });
  const scoreList = (values: (number | null)[]) => values.filter((value): value is number => value !== null);
  const scores = scoreList(reports.map((report) => report.examScore));
  const complete = reports.filter((report) => report.expected > 0 && report.expected === report.assessed);
  const failed = data.passPercentage === null ? 0 : complete.filter((report) => report.belowPass).length;
  const passed = data.passPercentage === null ? 0 : complete.length - failed;
  const counts = assignments.reduce((total, assignment) => ({
    eligible: total.eligible + assignment.eligible, onTime: total.onTime + assignment.onTime,
    late: total.late + assignment.late, missing: total.missing + assignment.missing, upcoming: total.upcoming + assignment.upcoming,
    graded: total.graded + assignment.graded, pending: total.pending + assignment.pending,
  }), { eligible: 0, onTime: 0, late: 0, missing: 0, upcoming: 0, graded: 0, pending: 0 });
  const performance = (prefix: string, labels: { id: string; name: string }[]) => labels.flatMap(({ id, name }) => {
    const entry = evidence.get(`${prefix}:${id}`);
    return entry ? [{ id, name, value: percent(entry.earned, entry.possible), observations: entry.observations }] : [];
  }).sort((a, b) => (a.value ?? 0) - (b.value ?? 0));
  return {
    reports, assignments, counts, scores, passed, failed, unavailable: students.length - passed - failed,
    assessed: scores.length, missingResults: reports.reduce((sum, report) => sum + report.expected - report.assessed, 0),
    mse1: mean(scoreList(reports.map((report) => report.mse1))), mse2: mean(scoreList(reports.map((report) => report.mse2))),
    improvement: mean(scoreList(reports.map((report) => report.change))),
    matched: reports.filter((report) => report.change !== null).length,
    assignmentAverage: mean(assignments.flatMap((assignment) => assignment.grades)),
    units: performance('unit', data.units.map((unit) => ({ id: unit.id, name: unit.title }))),
    outcomes: performance('outcome', data.outcomes.map((outcome) => ({ id: outcome.id, name: outcome.code }))),
    topics: performance('topic', [...evidence.keys()].filter((key) => key.startsWith('topic:'))
      .map((key) => ({ id: key.slice(6), name: key.slice(6) }))),
  };
}
