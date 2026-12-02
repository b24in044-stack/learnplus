import { useEffect, useRef, useState } from 'react';
import { api } from '../../services/api';
import type { AssignmentLaunch } from '../../types/learningAnalysis';
import type {
  AssignmentAnswers, AssignmentDetail, AssignmentDifficulty, AssignmentSubject, AssignmentSummary, NewAssignmentRequest,
} from '../../types/assignments';

const difficulties: AssignmentDifficulty[] = ['Easy', 'Medium', 'Hard', 'Mixed'];
const card = 'rounded-xl border border-slate-200 bg-white p-5 space-y-4';
const button = 'rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50';
const secondary = 'rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium disabled:opacity-50';
const control = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const errorText = (error: unknown) => error instanceof Error ? error.message : 'The assignment request failed. Please try again.';
const dateText = (value: string | null) => value ? new Date(value).toLocaleString() : '—';

export function AssignmentWorkspace({ onLearning, launch }: { onLearning: (courseId: string) => void; launch?: AssignmentLaunch }) {
  const [catalog, setCatalog] = useState<AssignmentSubject[] | null>(null);
  const [history, setHistory] = useState<AssignmentSummary[]>([]);
  const [courseId, setCourseId] = useState(launch?.courseId ?? '');
  const [topicIds, setTopicIds] = useState<string[]>(launch?.topicId ? [launch.topicId] : []);
  const [difficulty, setDifficulty] = useState<AssignmentDifficulty>(launch?.difficulty ?? 'Medium');
  const [questionCount, setQuestionCount] = useState(5);
  const [selected, setSelected] = useState<AssignmentDetail | null>(null);
  const [responses, setResponses] = useState<AssignmentAnswers>({});
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ackError, setAckError] = useState('');
  const [ackRetry, setAckRetry] = useState(0);
  const [reload, setReload] = useState(0);
  const generation = useRef<{ signature: string; requestId: string } | null>(null);
  const subject = catalog?.find((item) => item.courseId === courseId);

  useEffect(() => {
    if (!launch?.assignmentId) return;
    let active = true;
    api.getSecureAssignment(launch.assignmentId).then((attempt) => {
      if (!active) return;
      setSelected(attempt);
      setResponses(attempt.responses);
    }).catch((failure) => { if (active) setError(errorText(failure)); });
    return () => { active = false; };
  }, [launch?.assignmentId]);

  useEffect(() => {
    let active = true;
    Promise.all([api.getAssignmentCatalog(), api.getAssignmentHistory()]).then(([subjects, attempts]) => {
      if (!active) return;
      setCatalog(subjects);
      setHistory(attempts);
    }).catch((failure) => {
      if (active) setError(errorText(failure));
    });
    return () => { active = false; };
  }, [reload]);

  const pendingDisplay = selected?.status === 'RESULTS_PUBLISHED' && selected.result && !selected.displayedAt
    ? selected.id : null;
  useEffect(() => {
    if (!pendingDisplay) return;
    let active = true;
    let afterPaint = 0;
    const firstFrame = requestAnimationFrame(() => {
      afterPaint = requestAnimationFrame(() => {
        api.acknowledgeAssignmentResult(pendingDisplay).then((attempt) => {
          if (!active) return;
          setSelected((current) => current?.id === attempt.id ? attempt : current);
          setHistory((current) => current.map((item) => item.id === attempt.id ? attempt : item));
          setAckError('');
        }).catch((failure) => {
          if (active) setAckError(errorText(failure));
        });
      });
    });
    return () => {
      active = false;
      cancelAnimationFrame(firstFrame);
      cancelAnimationFrame(afterPaint);
    };
  }, [pendingDisplay, ackRetry]);

  const execute = async (operation: () => Promise<AssignmentDetail>) => {
    setBusy(true);
    setError('');
    setAckError('');
    try {
      const attempt = await operation();
      setSelected(attempt);
      setResponses(attempt.responses);
      setConfirming(false);
      setHistory((rows) => [attempt, ...rows.filter((row) => row.id !== attempt.id)].sort((a, b) => b.number - a.number));
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };

  const generate = () => {
    const selection = { courseId, topicIds: [...topicIds].sort(), difficulty, questionCount };
    const signature = JSON.stringify(selection);
    if (generation.current?.signature !== signature) {
      generation.current = { signature, requestId: crypto.randomUUID() };
    }
    const input: NewAssignmentRequest = { ...selection, requestId: generation.current.requestId };
    void execute(async () => {
      const attempt = await api.generateSecureAssignment(input);
      generation.current = null;
      return attempt;
    });
  };

  const topicTitle = (id: string | null) => selected?.topics.find((item) => item.id === id)?.title || 'General';
  const editing = selected && ['GENERATED', 'IN_PROGRESS'].includes(selected.status);
  const result = selected?.status === 'RESULTS_PUBLISHED' ? selected.result : null;

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 md:p-8">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Assignment Generation Agent</h1>
        <p className="mt-1 text-sm text-slate-600">Generate AI practice for an enrolled subject. Practice marks are separate from institutional grades.</p>
      </div>
      {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">{error}</div>}
      {busy && <p className="text-sm text-slate-600" role="status">Working on your assignment…</p>}
      {catalog === null && (error
        ? <button className={secondary} onClick={() => { setError(''); setReload((value) => value + 1); }}>Retry</button>
        : <p role="status" className="text-sm text-slate-600">Loading enrolled subjects and assignments…</p>)}
      {catalog && <form className={card} onSubmit={(event) => { event.preventDefault(); generate(); }}>
        <h2 className="font-semibold text-slate-900">New assignment</h2>
        {catalog.length === 0 && <p className="text-sm text-slate-600">No enrolled courses have an assigned subject.</p>}
        <div className="flex flex-wrap gap-4">
          <label className="grid gap-1 text-sm">Subject
            <select className={control} value={courseId} disabled={busy} onChange={(event) => { setCourseId(event.target.value); setTopicIds([]); }}>
              <option value="">Select a subject</option>
              {catalog.map((item) => <option key={item.courseId} value={item.courseId}>{item.subject} · {item.courseTitle}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">Difficulty
            <select className={control} value={difficulty} disabled={busy} onChange={(event) => setDifficulty(event.target.value as AssignmentDifficulty)}>
              {difficulties.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">Question count
            <input className={control} type="number" min={1} max={10} value={questionCount || ''} required disabled={busy}
              onChange={(event) => setQuestionCount(Number(event.target.value))} />
          </label>
        </div>
        {!!subject?.topics.length && <fieldset disabled={busy}>
          <legend className="mb-2 text-sm font-medium">Topics (optional)</legend>
          <div className="flex flex-wrap gap-3">
            {subject.topics.map((topic) => <label className="flex gap-2 text-sm" key={topic.id}>
              <input type="checkbox" checked={topicIds.includes(topic.id)} disabled={topicIds.length >= 10 && !topicIds.includes(topic.id)}
                onChange={(event) => setTopicIds((current) => event.target.checked
                  ? [...current, topic.id] : current.filter((key) => key !== topic.id))} />
              {topic.title}
            </label>)}
          </div>
        </fieldset>}
        <button className={button} type="submit" disabled={busy || !subject || !Number.isInteger(questionCount) || questionCount < 1 || questionCount > 10}>
          Generate Assignment
        </button>
      </form>}

      {selected && <section className={card} aria-label={'Assignment ' + selected.number}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-slate-900">Assignment {selected.number} · {selected.subject}</h2>
            <p className="text-sm text-slate-600">{selected.difficulty} · {selected.questionCount} questions · {selected.topics.map((topic) => topic.title).join(', ') || 'General'}</p>
          </div>
          <button className={secondary} disabled={busy} onClick={() => void execute(() => api.getSecureAssignment(selected.id))}>Reload saved assignment</button>
        </div>
        {editing && <>
          {selected.questions.map((question, index) => <fieldset key={question.id} className="rounded-lg border border-slate-200 p-4" disabled={busy || confirming}>
            <legend className="px-1 text-sm font-medium">{index + 1}. {question.question}</legend>
            <div className="space-y-2">
              {question.options.map((option) => <label className="flex gap-2 text-sm" key={option.id}>
                <input type="radio" name={question.id} checked={responses[question.id] === option.id}
                  onChange={() => setResponses((current) => ({ ...current, [question.id]: option.id }))} />
                {option.text}
              </label>)}
              {responses[question.id] && <button className="text-sm text-indigo-700" onClick={() => setResponses((current) => {
                const next = { ...current };
                delete next[question.id];
                return next;
              })}>Clear answer</button>}
            </div>
          </fieldset>)}
          {confirming ? <div className="space-y-2">
            <p className="text-sm">Submit these answers for grading? Unanswered questions receive zero marks, and submitted answers are locked.</p>
            <div className="flex gap-2">
              <button className={button} disabled={busy} onClick={() => void execute(() => api.saveSecureAssignment(selected.id, responses, selected.revision, true))}>Confirm submission</button>
              <button className={secondary} disabled={busy} onClick={() => setConfirming(false)}>Keep editing</button>
            </div>
          </div> : <div className="flex gap-2">
            <button className={secondary} disabled={busy} onClick={() => void execute(() => api.saveSecureAssignment(selected.id, responses, selected.revision))}>Save draft</button>
            <button className={button} disabled={busy} onClick={() => setConfirming(true)}>Submit assignment</button>
          </div>}
        </>}
        {['SUBMITTED', 'GRADED'].includes(selected.status) && <>
          <p className="text-sm text-slate-600">Your answers are saved. Published results are pending.</p>
          <button className={button} disabled={busy} onClick={() => void execute(() => api.retryAssignmentPublication(selected.id))}>Retry result publication</button>
        </>}
        {result && <section className="space-y-4" aria-label="Published results">
          <h3 className="font-semibold">Published results</h3>
          <p className="text-sm">Submitted {dateText(selected.submittedAt)} · {result.obtainedMarks}/{result.maximumMarks} marks · {result.accuracy}% accuracy</p>
          <p className="text-sm">{result.correct} correct · {result.incorrect} incorrect · {result.unanswered} unanswered</p>
          <ul aria-label="Topic-wise performance" className="space-y-1 text-sm">
            {result.topics.map((topic) => <li key={topic.id ?? 'general'}>{topicTitle(topic.id)} · {topic.correct}/{topic.questions} correct · {topic.obtained}/{topic.maximum} marks</li>)}
          </ul>
          {result.questions.map((question, index) => <article key={question.id} className="space-y-2 rounded-lg border border-slate-200 p-4 text-sm">
            <h4 className="font-semibold">{index + 1}. {question.question}</h4>
            <p>{topicTitle(question.topicId)} · {question.difficulty} · {question.selectedOptionId ? question.correct ? 'Correct' : 'Incorrect' : 'Unanswered'} · {question.obtainedMarks}/{question.maximumMarks} marks</p>
            <ul className="space-y-1">{question.options.map((option) => <li key={option.id}>{option.id}. {option.text}
              {option.id === question.selectedOptionId && ' · Your answer'}
              {option.id === question.correctOptionId && ' · Correct answer'}
            </li>)}</ul>
            <p>{question.explanation}</p>
          </article>)}
          {ackError && <p role="alert" className="text-sm text-red-800">{ackError} <button className="underline" onClick={() => setAckRetry((value) => value + 1)}>Retry acknowledgement</button></p>}
          <button className={button} disabled={!selected.displayedAt} onClick={() => onLearning(selected.courseId)}>Open Learning Agent</button>
        </section>}
      </section>}

      {catalog && <section className={card} aria-label="Assignment history">
        <h2 className="font-semibold text-slate-900">Assignment history</h2>
        {history.length === 0 && <p className="text-sm text-slate-600">No assignments yet.</p>}
        {history.map((attempt) => <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-2 text-sm" key={attempt.id}>
          <div>
            <p className="font-medium">Assignment {attempt.number} · {attempt.subject}</p>
            <p className="text-slate-600">{attempt.topics.map((topic) => topic.title).join(', ') || 'General'} · {attempt.difficulty} · {attempt.questionCount} questions</p>
            <p className="text-slate-600">{attempt.status.replaceAll('_', ' ')} · Analysis {attempt.analysisStatus.replaceAll('_', ' ')}
              {attempt.publishedAt && ' · ' + dateText(attempt.publishedAt) + ' · ' + attempt.obtainedMarks + '/' + attempt.maximumMarks + ' · ' + attempt.accuracy + '%'}</p>
          </div>
          <button className={secondary} disabled={busy} onClick={() => void execute(() => api.getSecureAssignment(attempt.id))}>
            {attempt.status === 'RESULTS_PUBLISHED' ? 'View result' : 'Resume'}
          </button>
        </div>)}
      </section>}
    </div>
  );
}
