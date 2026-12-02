import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import type { Course } from '../../types';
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
      <fieldset disabled={busy} className="space-y-4">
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
          <label className="block">Correction reason <input value={reason} maxLength={1000} onChange={event => setReason(event.target.value)} /></label>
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
}: {
  onTutor: (courseId: string, topic: string) => void;
  onPractice: (courseId: string, topicId: string, topicTitle: string) => Promise<void>;
}) {
  const [results, setResults] = useState<Awaited<ReturnType<typeof api.getOfficialExamResults>>>();
  const [error, setError] = useState('');
  const [practiceError, setPracticeError] = useState('');
  const [pendingTopic, setPendingTopic] = useState('');
  useEffect(() => {
    let active = true;
    api.getOfficialExamResults().then(rows => {
      if (active) setResults(rows);
    }).catch((failure: Error) => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, []);
  async function startPractice(courseId: string, topicId: string, topicTitle: string) {
    setPendingTopic(topicId);
    setPracticeError('');
    try { await onPractice(courseId, topicId, topicTitle); }
    catch (failure) { setPracticeError(failure instanceof Error ? failure.message : 'Targeted practice could not be started.'); }
    finally { setPendingTopic(''); }
  }
  const subjectSummaries = results ? Array.from(results.reduce((groups, result) => {
    const group = groups.get(result.courseId) || {
      courseId: result.courseId,
      courseTitle: result.courseTitle,
      marks: 0,
      maximumMarks: 0,
      exams: [],
    };
    group.marks += result.marks;
    group.maximumMarks += result.maximumMarks;
    group.exams.push(result);
    groups.set(result.courseId, group);
    return groups;
  }, new Map<string, {
    courseId: string; courseTitle: string; marks: number; maximumMarks: number;
    exams: NonNullable<typeof results>;
  }>()).values()).map(summary => ({
    ...summary,
    percentage: summary.maximumMarks
      ? Number(((summary.marks / summary.maximumMarks) * 100).toFixed(2))
      : null,
    trend: [...summary.exams]
      .sort((left, right) => Date.parse(left.publishedAt || '') - Date.parse(right.publishedAt || ''))
      .map(result => result.percentage ?? (result.maximumMarks
        ? Number(((result.marks / result.maximumMarks) * 100).toFixed(2))
        : null))
      .filter((percentage): percentage is number => percentage !== null),
  })) : [];
  return <Card className="p-5 space-y-3">
    <h2 className="text-lg font-semibold">Official examination results</h2>
    {error && <p role="alert">{error}</p>}
    {practiceError && <p role="alert">{practiceError}</p>}
    {!error && !results && <p role="status">Loading results…</p>}
    {results?.length === 0 && <p>No official examination results have been published for you.</p>}
    {subjectSummaries.length > 0 && <section aria-label="Subject performance">
      <h3 className="font-semibold">Subject performance and examination trend</h3>
      <ul>{subjectSummaries.map(subject => <li key={subject.courseId}>
        {subject.courseTitle}: {subject.marks}/{subject.maximumMarks}
        {subject.percentage !== null && ` (${subject.percentage}%)`}
        {subject.trend.length > 1 && ` · published exam trend: ${subject.trend.map(value => `${value}%`).join(' → ')}`}
      </li>)}</ul>
    </section>}
    {results?.map(result => <article key={result.id} className="border-t pt-2">
      <h3 className="font-semibold">{result.courseTitle} · {result.examinationTitle}</h3>
      <p>{result.examinationType} · Official result: {result.marks}/{result.maximumMarks}
        {result.percentage !== null && result.percentage !== undefined && ` (${result.percentage}%)`}</p>
      {result.topicResults?.length ? <section aria-label="Verified topic performance">
        <h4 className="font-medium">Verified topic performance</h4>
        <ul>{result.topicResults.map(topic => <li key={topic.topicId}>
          {topic.topicTitle} · {topic.marks}/{topic.maximumMarks} ({topic.percentage ?? '—'}%)
          {topic.marks < topic.maximumMarks && (
            <button className="ml-2 underline" onClick={() => onTutor(result.courseId, topic.topicTitle)}>
              Practice topic in Tutor
            </button>
          )}
          <button className="ml-2 underline" disabled={pendingTopic === topic.topicId}
            onClick={() => void startPractice(result.courseId, topic.topicId, topic.topicTitle)}>
            {pendingTopic === topic.topicId ? 'Generating practice...' : `Start practice for ${topic.topicTitle}`}
          </button>
        </li>)}</ul>
      </section> : <p>Exact topic performance is unavailable without question-wise marks and confirmed topic mappings.</p>}
      {result.outcomeResults?.length ? <p>
        Course outcome evidence: {result.outcomeResults.map(outcome =>
          `${outcome.courseOutcomeCode} ${outcome.marks}/${outcome.maximumMarks}`).join(' · ')}
      </p> : null}
      {result.questionResults.length > 0 && <ul>
        {result.questionResults.map(question => <li key={question.questionNumber}>
          Q{question.questionNumber} · {question.courseUnitTitle} {question.courseOutcomeCode} · {question.marks}/{question.maximumMarks}
        </li>)}
      </ul>}
    </article>)}
  </Card>;
}
