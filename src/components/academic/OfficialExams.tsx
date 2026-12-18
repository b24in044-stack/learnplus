import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import type { Course, OfficialExamStudentResult } from '../../types';
import { buildAcademicExamSummary, buildUnitExamPerformance, getMseNumber } from '../analytics/academicPerformance';
import { Card } from '../ui/Card';

type Detail = Awaited<ReturnType<typeof api.getOfficialExam>>;
type Question = Detail['questions'][number];

export function FacultyOfficialExams({ courses }: { courses: Course[] }) {
  const [selectedCourse, setCourse] = useState('');
  const courseId = selectedCourse || courses[0]?.id || '';
  const selectedCourseData = courses.find(course => course.id === courseId);
  const [exams, setExams] = useState<Awaited<ReturnType<typeof api.listOfficialExams>>>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [foundation, setFoundation] = useState<Awaited<ReturnType<typeof api.getCourseAcademicFoundation>>>();
  const [csv, setCsv] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<Array<{ rollNumber: string; marks: number }>>([]);
  const [requestKey, setRequestKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!courseId) return;
    let active = true;
    setDetail(null);
    setExams([]);
    setFoundation(undefined);
    setError('');
    Promise.all([api.listOfficialExams(courseId), api.getCourseAcademicFoundation(courseId)])
      .then(([items, curriculum]) => {
        if (active) { setExams(items); setFoundation(curriculum); }
      })
      .catch((failure: Error) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [courseId]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setMessage('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'The request failed.'); }
    finally { setBusy(false); }
  }

  async function open(examId: string) {
    const next = await api.getOfficialExam(examId);
    setDetail(next);
    setQuestions(next.questions);
    setPreview([]);
  }

  function updateQuestion(index: number, changes: Partial<Question>) {
    setQuestions(items => items.map((item, position) => position === index ? { ...item, ...changes } : item));
    setPreview([]);
  }

  if (!courseId) return null;
  return (
    <Card className="p-5 space-y-4">
      <h2 className="text-lg font-semibold">Official examinations</h2>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <fieldset disabled={busy} className="min-w-0 space-y-4 [&_fieldset]:min-w-0 [&_label]:min-w-0 [&_label]:max-w-full [&_input]:max-w-full [&_textarea]:max-w-full">
        <label className="block">Course <select value={courseId} onChange={event => { setCourse(event.target.value); setCsv(''); setReason(''); }}>
          {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
        </select></label>
        <label className="block">Examination <select value={detail?.examination.id ?? ''} onChange={event => {
          const id = event.target.value;
          setCsv('');
          setReason('');
          if (id) void run(() => open(id));
          else setDetail(null);
        }}>
          <option value="">Select an examination</option>
          {exams.map(exam => <option key={exam.id} value={exam.id}>{exam.title} ({exam.status})</option>)}
        </select></label>
        <form className="flex flex-wrap gap-3" onSubmit={event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void run(async () => {
            const exam = await api.createOfficialExam(courseId, {
              title: String(form.get('title')), examinationType: String(form.get('type')),
              maximumMarks: Number(form.get('maximum')), requestKey: crypto.randomUUID(),
            });
            setExams(await api.listOfficialExams(courseId));
            setCsv('');
            setReason('');
            await open(exam.id);
          });
        }}>
          <label>Title <input required name="title" maxLength={200} /></label>
          <label>Type <input required name="type" maxLength={80} /></label>
          <label>Maximum marks <input required name="maximum" type="number" min=".01" max="999999.99" step=".01" /></label>
          <button type="submit">Create examination</button>
        </form>
        {detail && <>
          <h3 className="font-semibold">{detail.examination.title} · {detail.examination.status}</h3>
          {detail.examination.status === 'draft' && detail.marks.length === 0 && (
            <div className="space-y-3">
              <h4 className="font-semibold">Question mappings</h4>
              <label className="block">Question paper <input type="file" accept=".pdf,.docx,.txt" onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) return;
                void run(async () => {
                  if (file.size > 10 * 1024 * 1024) throw new Error('Choose a question paper up to 10 MiB.');
                  const extension = file.name.split('.').pop()?.toLowerCase();
                  if (extension !== 'pdf' && extension !== 'docx' && extension !== 'txt') {
                    throw new Error('Choose a PDF, DOCX, or TXT question paper.');
                  }
                  const uploaded = await api.uploadOfficialExamQuestionPaper(detail.examination.id, file);
                  const result = await api.extractOfficialExamQuestionPaper(courseId, detail.examination.id, uploaded.paperId);
                  const extracted = result.questions.map(question => ({
                    question_number: question.questionNumber,
                    question_text: question.questionText,
                    maximum_marks: 0,
                    course_unit_id: null,
                    course_outcome_id: null,
                    topic_id: null,
                    topic_title: null,
                    mapping_confirmed: false,
                  }));
                  setQuestions(extracted);
                  setPreview([]);
                  const ocrMessage = result.ocrPages.length
                    ? ` Local OCR was used on pages ${result.ocrPages.join(', ')}; verify that text carefully.`
                    : '';
                  setMessage(`Extracted ${extracted.length} questions from ${result.pageCount} pages. Review the text and enter marks and mappings before saving.${ocrMessage}`);
                });
              }} /></label>
              {questions.map((question, index) => (
                <fieldset key={index} className="flex flex-wrap gap-3">
                  <legend>Question {question.question_number}</legend>
                  <label>Text <input value={question.question_text} maxLength={5000} onChange={event => updateQuestion(index, { question_text: event.target.value, mapping_confirmed: false })} /></label>
                  <label>Maximum <input type="number" min=".01" step=".01" value={question.maximum_marks} onChange={event => updateQuestion(index, { maximum_marks: Number(event.target.value), mapping_confirmed: false })} /></label>
                  <label>Unit <select value={question.course_unit_id || ''} onChange={event => updateQuestion(index, { course_unit_id: event.target.value || null, mapping_confirmed: false })}>
                    <option value="">Select unit</option>
                    {foundation?.units.map(unit => <option key={unit.id} value={unit.id}>{unit.title}</option>)}
                  </select></label>
                  <label>Topic <select value={question.topic_id || ''} onChange={event => {
                    const selectedTopic = selectedCourseData?.topics?.find(topic => topic.id === event.target.value);
                    updateQuestion(index, {
                      topic_id: selectedTopic?.id || null,
                      topic_title: selectedTopic?.title || null,
                      mapping_confirmed: false,
                    });
                  }}>
                    <option value="">Select verified topic</option>
                    {selectedCourseData?.topics?.map(topic => <option key={topic.id} value={topic.id}>{topic.title}</option>)}
                  </select></label>
                  <label>Outcome <select value={question.course_outcome_id || ''} onChange={event => updateQuestion(index, { course_outcome_id: event.target.value || null, mapping_confirmed: false })}>
                    <option value="">Select outcome</option>
                    {foundation?.outcomes.map(outcome => <option key={outcome.id} value={outcome.id}>{outcome.code} · {outcome.description}</option>)}
                  </select></label>
                  <label><input type="checkbox" checked={question.mapping_confirmed} disabled={!question.course_unit_id} onChange={event => updateQuestion(index, { mapping_confirmed: event.target.checked })} /> Confirm mapping</label>
                </fieldset>
              ))}
              <button disabled={questions.length >= 100 || questions.some(item => item.question_number === 100)} onClick={() => setQuestions(items => [...items, {
                question_number: Math.max(0, ...items.map(item => item.question_number)) + 1, question_text: '', maximum_marks: 0,
                course_unit_id: null, course_outcome_id: null, topic_id: null, topic_title: null, mapping_confirmed: false,
              }])}>Add question</button>
              {questions.some(question => question.question_text.trim()) && (
                <button className="ml-4" onClick={() => void run(async () => {
                  const items = questions.filter(question => question.question_text.trim()).map(question => ({
                    questionNumber: question.question_number,
                    questionText: question.question_text,
                  }));
                  const { mappings } = await api.suggestOfficialExamMappings(courseId, detail.examination.id, items);
                  const byQuestion = new Map(mappings.map(item => [item.questionNumber, item]));
                  setQuestions(items => items.map(item => {
                    const suggestion = byQuestion.get(item.question_number);
                    return suggestion ? {
                      ...item,
                      course_unit_id: suggestion.unitId,
                      course_outcome_id: suggestion.outcomeId,
                      topic_id: suggestion.topicId,
                      topic_title: suggestion.topicTitle,
                      mapping_confirmed: false,
                    } : item;
                  }));
                  setMessage(`Received ${mappings.length} suggestions. Review and confirm each mapping before saving.`);
                })}>Suggest mappings with Groq</button>
              )}
              {questions.length > 0 && <button className="ml-4" onClick={() => void run(async () => {
                await api.saveOfficialExamQuestions(detail.examination.id, questions.map(question => ({
                  questionNumber: question.question_number, questionText: question.question_text,
                  maximumMarks: question.maximum_marks, courseUnitId: question.course_unit_id,
                  courseOutcomeId: question.course_outcome_id, topicId: question.topic_id,
                  topicTitle: question.topic_title, mappingConfirmed: question.mapping_confirmed,
                })));
                await open(detail.examination.id);
                setMessage('Question mappings saved.');
              })}>Save mappings</button>}
            </div>
          )}
          <label className="block">Marks CSV or Excel <input type="file" accept=".csv,.xlsx,text/csv" onChange={event => {
            const file = event.target.files?.[0];
            setCsv('');
            setPreview([]);
            if (file) void run(async () => {
              const extension = file.name.split('.').pop()?.toLowerCase();
              if (extension === 'xlsx') {
                if (file.size > 256 * 1024) throw new Error('Choose an Excel workbook up to 256 KiB.');
                const result = await api.parseOfficialExamWorkbook(file);
                if (!result.csv) throw new Error('The workbook contains no marks.');
                setCsv(result.csv);
              } else if (extension === 'csv') {
                if (file.size > 1_048_576) throw new Error('Choose a CSV marks file up to 1 MiB.');
                setCsv(await file.text());
              } else {
                throw new Error('Choose a CSV or XLSX marks file.');
              }
              setRequestKey(crypto.randomUUID());
            });
          }} /></label>
          <label className="block">Correction reason <input name="correctionReason" value={reason} maxLength={1000} onChange={event => setReason(event.target.value)} /></label>
          <button disabled={!csv} onClick={() => void run(async () => {
            setPreview([]);
            const result = await api.importOfficialExamMarks(detail.examination.id, { csv, requestKey, correctionReason: reason, preview: true });
            setPreview(result.rows || []);
          })}>Preview marks</button>
          {preview.length > 0 && <div className="space-y-2">
            <ul className="max-h-60 overflow-auto">
              {preview.map(row => <li key={row.rollNumber}>{row.rollNumber} · {row.marks}/{detail.examination.maximumMarks}</li>)}
            </ul>
            <button onClick={() => void run(async () => {
              const result = await api.importOfficialExamMarks(detail.examination.id, { csv, requestKey, correctionReason: reason, preview: false });
              await open(detail.examination.id);
              setCsv('');
              setMessage(result.duplicate ? 'This import was already saved.' : `${result.savedCount} marks saved.`);
            })}>Save reviewed marks</button>
          </div>}
          <p>{detail.marks.length} student results saved</p>
          {detail.examination.status === 'draft' && <button disabled={!detail.marks.length} onClick={() => void run(async () => {
            await api.publishOfficialExam(detail.examination.id);
            await open(detail.examination.id);
            setExams(await api.listOfficialExams(courseId));
            setMessage('Results published.');
          })}>Publish results</button>}
          {detail.auditHistory.length > 0 && <details><summary>Correction history</summary><ul>
            {detail.auditHistory.map(entry => <li key={entry.id}>{new Date(entry.changed_at).toLocaleString()} · {entry.previous_marks} → {entry.next_marks} · {entry.correction_reason}</li>)}
          </ul></details>}
        </>}
      </fieldset>
    </Card>
  );
}

export function StudentOfficialExams({
  onTutor,
  onPractice,
  courses,
  results: suppliedResults,
  filter: suppliedFilter,
  showFilters = true,
}: {
  onTutor: (courseId: string, topic: string) => void;
  onPractice: (courseId: string, topicId: string, topicTitle: string) => Promise<void>;
  courses: Course[];
  results?: OfficialExamStudentResult[];
  filter?: 'overview' | 'mse1' | 'mse2';
  showFilters?: boolean;
}) {
  const [loadedResults, setLoadedResults] = useState<OfficialExamStudentResult[]>();
  const [error, setError] = useState('');
  const [practiceError, setPracticeError] = useState('');
  const [plannerMessage, setPlannerMessage] = useState('');
  const [pendingTopic, setPendingTopic] = useState('');
  const [internalFilter, setInternalFilter] = useState<'overview' | 'mse1' | 'mse2'>('overview');
  const filter = suppliedFilter ?? internalFilter;
  const [unitsByCourse, setUnitsByCourse] = useState<Record<string, string[]>>({});
  const results = suppliedResults ?? loadedResults;

  useEffect(() => {
    let active = true;
    if (suppliedResults) {
      setLoadedResults(suppliedResults);
      return () => { active = false; };
    }
    api.getOfficialExamResults().then(rows => {
      if (active) setLoadedResults(rows);
    }).catch((failure: Error) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [suppliedResults]);

  useEffect(() => {
    let active = true;
    if (!courses.length) {
      setUnitsByCourse({});
      return () => { active = false; };
    }
    void Promise.all(courses.map(async course => {
      try {
        const foundation = await api.getCourseAcademicFoundation(course.id);
        return [course.id, foundation.units.map(unit => unit.title)] as const;
      } catch {
        return [course.id, null] as const;
      }
    })).then(entries => {
      if (!active) return;
      setUnitsByCourse(Object.fromEntries(entries.flatMap(([courseId, units]) => units ? [[courseId, units]] : [])));
      if (entries.some(([, units]) => units === null)) {
        setError('Some course unit totals could not be loaded; only verified exam mappings are shown.');
      }
    });
    return () => { active = false; };
  }, [courses]);

  async function startPractice(courseId: string, topicId: string, topicTitle: string) {
    setPendingTopic(topicId);
    setPracticeError('');
    try { await onPractice(courseId, topicId, topicTitle); }
    catch (failure) { setPracticeError(failure instanceof Error ? failure.message : 'Targeted practice could not be started.'); }
    finally { setPendingTopic(''); }
  }
  async function addRevisionTask(courseId: string, courseCode: string, unitTitle: string, examinationTitle: string) {
    setPlannerMessage('');
    try {
      const dueDate = new Date();
      dueDate.setDate(dueDate.getDate() + 1);
      await api.addStudyTask({
        courseId,
        courseCode,
        title: `Review ${unitTitle} · ${examinationTitle}`,
        dueDate: dueDate.toISOString().slice(0, 10),
        dueTime: '18:00',
        type: 'review',
        priority: 'medium',
      });
      setPlannerMessage(`Added a revision task for ${unitTitle}.`);
    } catch (failure) {
      setPlannerMessage(failure instanceof Error ? failure.message : 'The revision task could not be added.');
    }
  }

  const authorizedCourseIds = new Set(courses.map(course => course.id));
  const authorizedResults = (results || []).filter(result => authorizedCourseIds.has(result.courseId));
  const examSummary = buildAcademicExamSummary(authorizedResults, courses);
  const filteredResults = authorizedResults.filter(result => (
    filter === 'overview'
    || (filter === 'mse1' && getMseNumber(result) === 1)
    || (filter === 'mse2' && getMseNumber(result) === 2)
  ));
  const unitPerformance = buildUnitExamPerformance(authorizedResults);
  const subjectSummaries = courses.map(course => {
    const exams = filteredResults
      .filter(result => result.courseId === course.id)
      .sort((left, right) => (getMseNumber(left) || 3) - (getMseNumber(right) || 3));
    const metric = examSummary.subjects.find(subject => subject.courseId === course.id);
    return {
      course,
      exams,
      mse1: metric?.mse1 ?? null,
      mse2: metric?.mse2 ?? null,
      improvement: metric?.improvement ?? null,
      unitCount: unitsByCourse[course.id]?.length ?? null,
    };
  }).filter(subject => subject.exams.length > 0);

  return <section className="space-y-4" aria-label="Published examination reports">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h2 className="text-lg font-semibold">MSE performance</h2>
        <p className="mt-1 text-xs text-slate-600">Published results and confirmed curriculum mappings only.</p>
      </div>
      {showFilters && <div className="flex flex-wrap gap-2" role="group" aria-label="Examination report filter">
        {([
          ['overview', 'Overview'],
          ['mse1', 'MSE-1'],
          ['mse2', 'MSE-2'],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${filter === value ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'}`}
            onClick={() => setInternalFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>}
    </div>
    {error && <p role="alert">{error}</p>}
    {practiceError && <p role="alert">{practiceError}</p>}
    {plannerMessage && <p role="status">{plannerMessage}</p>}
    {!error && !results && <p role="status">Loading results…</p>}
    {results?.length === 0 && <p>No official examination results have been published for you.</p>}
    {results && !subjectSummaries.length && <p>No published results match this filter.</p>}
    <div className="space-y-3">
      {subjectSummaries.map(({ course, exams, mse1, mse2, improvement, unitCount }) => (
        <details key={course.id} className="rounded-xl border border-slate-200 bg-white">
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 p-4">
            <span className="min-w-[12rem]">
              <strong className="block text-sm text-slate-900">{course.title}</strong>
              <span className="text-xs text-slate-500">{course.code}</span>
            </span>
            <span className="flex flex-wrap gap-3 text-xs">
              {filter !== 'mse2' && <span><strong>MSE-1</strong> {mse1 ? `${mse1.earnedMarks}/${mse1.maximumMarks} · ${mse1.percentage.toFixed(1)}%` : '—'}</span>}
              {filter !== 'mse1' && <span><strong>MSE-2</strong> {mse2 ? `${mse2.earnedMarks}/${mse2.maximumMarks} · ${mse2.percentage.toFixed(1)}%` : '—'}</span>}
            </span>
            {improvement !== null && <span className="text-xs font-semibold text-slate-700">
              Improvement {`${improvement >= 0 ? '+' : ''}${improvement.toFixed(1)} pp`}
            </span>}
          </summary>
          <div className="space-y-4 border-t border-slate-100 p-4">
            {exams.map(result => {
              const units = unitPerformance.filter(unit => unit.resultId === result.id);
              const mappedUnitCount = new Set(units.map(unit => unit.unitId)).size;
              return (
                <article key={result.id} className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-800">{result.examinationTitle}</h3>
                    <p className="text-xs text-slate-600">
                      {result.marks}/{result.maximumMarks} · {result.percentage ?? (result.maximumMarks > 0
                        ? (result.marks / result.maximumMarks * 100).toFixed(1)
                        : '—')}%
                    </p>
                  </div>
                  {units.length > 0 ? (
                    <section aria-label={`Unit performance for ${result.examinationTitle}`} className="space-y-2">
                      <div className="flex flex-wrap justify-between gap-2 text-xs">
                        <h4 className="font-semibold">Verified unit performance</h4>
                        <span className="text-slate-500">
                          {unitCount === null ? `${mappedUnitCount} mapped unit${mappedUnitCount === 1 ? '' : 's'}` : `${mappedUnitCount} of ${unitCount} curriculum units mapped`}
                        </span>
                      </div>
                      {units.map(unit => (
                        <div key={unit.unitId} className="grid gap-1 sm:grid-cols-[minmax(10rem,1fr)_2fr_auto] sm:items-center">
                          <span className="text-xs text-slate-700">{unit.unitTitle}</span>
                          <div className="h-2 overflow-hidden rounded bg-slate-100" title={`${unit.earnedMarks}/${unit.maximumMarks} marks`}>
                            <div className="h-full rounded bg-indigo-600" style={{ width: `${Math.min(100, unit.percentage)}%` }} />
                          </div>
                          <span className="text-right text-xs tabular-nums">{unit.earnedMarks}/{unit.maximumMarks} · {unit.percentage.toFixed(1)}%</span>
                          <button
                            type="button"
                            className="text-left text-xs font-semibold text-indigo-700 underline sm:col-span-3"
                            onClick={() => onTutor(result.courseId, unit.unitTitle)}
                          >
                            Review {unit.unitTitle} with Tutor
                          </button>
                          <button
                            type="button"
                            className="text-left text-xs font-semibold text-indigo-700 underline sm:col-span-3"
                            onClick={() => void addRevisionTask(result.courseId, course.code, unit.unitTitle, result.examinationTitle)}
                          >
                            Add {unit.unitTitle} revision to Study Planner
                          </button>
                        </div>
                      ))}
                    </section>
                  ) : (
                    <p className="text-xs text-slate-500">No verified unit mapping is available for this examination; aggregate marks are not treated as unit evidence.</p>
                  )}
                  {result.outcomeResults?.length ? (
                    <section aria-label={`Course outcome evidence for ${result.examinationTitle}`}>
                      <h4 className="mb-2 text-xs font-semibold">Course outcome attainment</h4>
                      <div className="flex flex-wrap gap-2">
                        {result.outcomeResults.map(outcome => (
                          <span key={outcome.courseOutcomeId} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-700" title={`${outcome.marks}/${outcome.maximumMarks} marks`}>
                            {outcome.courseOutcomeCode}: {outcome.marks}/{outcome.maximumMarks} · {outcome.percentage ?? '—'}%
                          </span>
                        ))}
                      </div>
                    </section>
                  ) : null}
                  {result.topicResults?.length ? (
                    <section aria-label={`Verified topic actions for ${result.examinationTitle}`} className="space-y-2">
                      <h4 className="text-xs font-semibold">Topic evidence and practice</h4>
                      {result.topicResults.map(topic => (
                        <div key={topic.topicId} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span>{topic.topicTitle} · {topic.marks}/{topic.maximumMarks} · {topic.percentage ?? '—'}%</span>
                          <span className="flex gap-3">
                            <button type="button" className="font-semibold text-indigo-700 underline" onClick={() => onTutor(result.courseId, topic.topicTitle)}>Tutor</button>
                            <button type="button" className="font-semibold text-indigo-700 underline" disabled={pendingTopic === topic.topicId}
                              onClick={() => void startPractice(result.courseId, topic.topicId, topic.topicTitle)}>
                              {pendingTopic === topic.topicId ? 'Generating…' : 'Practice'}
                            </button>
                          </span>
                        </div>
                      ))}
                    </section>
                  ) : null}
                  {result.questionResults.length > 0 && (
                    <details className="rounded-lg border border-slate-100">
                      <summary className="cursor-pointer px-3 py-2 text-xs font-semibold">Question-wise marks ({result.questionResults.length})</summary>
                      <div className="overflow-x-auto">
                        <table className="min-w-full text-left text-xs">
                          <thead><tr className="border-b text-slate-500">
                            <th className="px-3 py-2">Question</th><th className="px-3 py-2">Unit</th>
                            <th className="px-3 py-2">CO</th><th className="px-3 py-2">Marks</th>
                          </tr></thead>
                          <tbody>{result.questionResults.map(question => (
                            <tr key={question.questionNumber} className="border-b last:border-0">
                              <td className="px-3 py-2">Q{question.questionNumber}</td>
                              <td className="px-3 py-2">{question.courseUnitTitle || '—'}</td>
                              <td className="px-3 py-2">{question.courseOutcomeCode || '—'}</td>
                              <td className="px-3 py-2 tabular-nums">{question.marks}/{question.maximumMarks}</td>
                            </tr>
                          ))}</tbody>
                        </table>
                      </div>
                    </details>
                  )}
                </article>
              );
            })}
          </div>
        </details>
      ))}
    </div>
  </section>;
}
