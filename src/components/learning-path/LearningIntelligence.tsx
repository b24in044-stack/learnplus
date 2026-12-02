import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../services/api';
import { LineChart, MasteryDonut, PerformanceBars } from './LearningCharts';
import type { AssignmentSummary } from '../../types/assignments';
import type { AssignmentLaunch, IndividualAnalysis, LearningAnalysis, Performance } from '../../types/learningAnalysis';

const panel = 'rounded-xl border border-slate-200 bg-white p-5 space-y-3';
const control = 'rounded-lg border border-slate-300 px-3 py-2 text-sm';
const action = 'text-sm font-medium text-indigo-700 underline underline-offset-4 disabled:opacity-50';
const label = (value: string) => value.toLowerCase().replaceAll('_', ' ');
const percent = (value: number | null | undefined) => value == null ? 'Unavailable' : `${value}%`;
const date = (value: string | null | undefined) => value ? new Date(value).toLocaleDateString() : 'Unavailable';
const message = (failure: unknown) => failure instanceof Error ? failure.message : 'Could not load learning analysis.';

function Metrics({ data }: { data: Performance }) {
  return <p>{data.correct} correct · {data.incorrect} incorrect · {data.unanswered} unanswered · {data.obtainedMarks}/{data.maximumMarks} marks · {percent(data.accuracy)} accuracy</p>;
}

export function LearningIntelligence({ onAssignment, onTutor }: {
  onAssignment: (launch: AssignmentLaunch) => void;
  onTutor: (courseId: string, topic: string) => void;
}) {
  const [data, setData] = useState<LearningAnalysis>();
  const [error, setError] = useState('');
  const [individual, setIndividual] = useState<IndividualAnalysis>();
  const [selection, setSelection] = useState('');
  const [individualError, setIndividualError] = useState('');
  const [subject, setSubject] = useState('');
  const [historyStatus, setHistoryStatus] = useState('');
  const [classification, setClassification] = useState('');
  const [sufficiency, setSufficiency] = useState('');
  const [retrying, setRetrying] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const pollUntil = useRef(Date.now() + 90_000);
  const [history, setHistory] = useState<{ items: AssignmentSummary[]; nextBefore: number | null }>();
  const [historyError, setHistoryError] = useState('');
  const [cursor, setCursor] = useState<number[]>([]);
  const [topicOrder, setTopicOrder] = useState('weakest');
  const [topicFilter, setTopicFilter] = useState('');
  const [conceptKey, setConceptKey] = useState('');
  const [knowledgeGraph, setKnowledgeGraph] = useState<{
    courseId: string;
    courseTitle: string;
    concepts: Array<{ id: string; title: string; source: string }>;
    relationships: Array<{ from: string; to: string; relation: string; source: string }>;
  }>();
  const [graphError, setGraphError] = useState('');
  const [selectedGraphConcept, setSelectedGraphConcept] = useState('');
  const [graphScale, setGraphScale] = useState(1);

  const reload = useCallback(() => setRefresh((value) => value + 1), []);
  useEffect(() => {
    let current = true;
    api.getLearningAnalysis().then((result) => {
      if (current) { setData(result); setError(''); }
    }).catch((failure) => { if (current) setError(message(failure)); });
    return () => { current = false; };
  }, [refresh]);

  useEffect(() => {
    let current = true;
    const params = new URLSearchParams();
    if (subject) params.set('subject', subject);
    if (historyStatus) params.set('status', historyStatus);
    if (cursor.length) params.set('before', String(cursor[cursor.length - 1]));
    api.getLearningHistory(params).then((page) => {
      if (current) { setHistory(page); setHistoryError(''); }
    }).catch((failure) => { if (current) setHistoryError(message(failure)); });
    return () => { current = false; };
  }, [data?.revision, data?.status, refresh, subject, historyStatus, cursor]);

  const pending = data?.status === 'PENDING' || data?.status === 'PROCESSING' || data?.status === 'STALE' ||
    data?.assignments.some((item) => ['PENDING', 'PROCESSING'].includes(item.analysisStatus));
  useEffect(() => {
    if (!pending || error || Date.now() >= pollUntil.current) return;
    const timer = window.setTimeout(reload, 5000);
    return () => window.clearTimeout(timer);
  }, [data, pending, error, reload]);

  useEffect(() => {
    if (!selection) return;
    let current = true;
    api.getIndividualLearningAnalysis(selection).then((result) => {
      if (current) { setIndividual(result); setIndividualError(''); }
    }).catch((failure) => { if (current) setIndividualError(message(failure)); });
    return () => { current = false; };
  }, [selection, data?.revision]);

  async function retry() {
    setRetrying(true);
    setError('');
    pollUntil.current = Date.now() + 90_000;
    try { await api.retryLearningAnalysis(); reload(); }
    catch (failure) { setError(message(failure)); }
    finally { setRetrying(false); }
  }

  const catalog = data?.catalog ?? [];
  useEffect(() => {
    const courseId = subject
      ? catalog.find((entry) => entry.subjectId === subject)?.courseId
      : catalog[0]?.courseId;
    if (!courseId) {
      setKnowledgeGraph(undefined);
      setGraphError('');
      return;
    }
    let current = true;
    setGraphError('');
    api.getKnowledgeGraph(courseId).then((graph) => {
      if (current) setKnowledgeGraph(graph);
    }).catch((failure) => {
      if (current) {
        setKnowledgeGraph(undefined);
        setGraphError(message(failure));
      }
    });
    return () => { current = false; };
  }, [data?.revision, subject]);
  const subjectName = (id: string) => catalog.find((entry) => entry.subjectId === id)?.subject ?? 'Subject';
  const topicName = (course: string, topic: string | null) =>
    catalog.find((entry) => entry.courseId === course)?.topics.find((entry) => entry.id === topic)?.title ?? topic ?? 'General';
  const assignments = (history?.items ?? []).filter((item) => item.status === 'RESULTS_PUBLISHED');
  const summary = data?.stages?.learning_analytics?.output;
  const model = data?.stages?.student_modeling?.output;
  const tracing = data?.stages?.knowledge_tracing?.output;
  const plans = data?.stages?.recommendation?.output?.recommendations ?? [];
  const explanations = data?.stages?.explainability?.output?.explanations ?? [];
  const bySubject = (item: { subjectId: string }) => !subject || item.subjectId === subject;
  const assessed = tracing?.concepts ?? [];
  const assessedKeys = new Set(assessed.map((item) => JSON.stringify([item.courseId, item.topicId])));
  const unassessed = catalog.flatMap((entry) => entry.topics
    .filter((topic) => !assessedKeys.has(JSON.stringify([entry.courseId, topic.id])))
    .map((topic) => ({
      courseId: entry.courseId, subjectId: entry.subjectId, topicId: topic.id, classification: 'NOT_STARTED',
      estimate: null, previous: null, change: null, evidenceCount: 0, sufficient: false,
      difficultySignal: null, lastAssessmentAt: '',
    })));
  const shownConcepts = [...assessed, ...unassessed].filter((item) => bySubject(item) &&
    (!classification || (item.classification === classification &&
      (classification !== 'NOT_STARTED' || item.evidenceCount === 0))) &&
    (!sufficiency || item.sufficient === (sufficiency === 'sufficient')));
  const selected = individual?.assignment.id === selection ? individual : undefined;
  const scopeKey = (item: { courseId: string; topicId: string }) => JSON.stringify([item.courseId, item.topicId]);
  const topicRows = (model?.topicPerformance ?? []).filter((item) => bySubject(item) && (!topicFilter || scopeKey(item) === topicFilter))
    .sort((a, b) => (topicOrder === 'weakest' ? 1 : -1) * ((a.accuracy ?? 0) - (b.accuracy ?? 0)));
  const distribution: Record<string, number> = {};
  for (const item of [...assessed, ...unassessed].filter(bySubject)) {
    if (item.classification === 'NOT_STARTED' && item.evidenceCount > 0) continue;
    distribution[item.classification] = (distribution[item.classification] ?? 0) + 1;
  }
  const concept = assessed.filter(bySubject).find((item) => scopeKey(item) === conceptKey);
  const numbers = new Map(summary?.history.map((item) => [item.assignmentId, item.assignmentNumber]));
  const selectAssignment = (id: string) => { setIndividualError(''); setSelection(id); };

  return <div className="space-y-4">
    <section className={panel}>
      <h1 className="text-xl font-semibold">Learning Agent</h1>
      <p>Analysis uses eligible AI-generated practice assignments.</p>
      {error && <p role="alert">{message(error)}</p>}
      {!data && !error && <p role="status">Loading learning analysis…</p>}
      {data && <p role="status">Analysis {label(data.status)} · Updated {date(data.updated_at)}</p>}
      {data?.status === 'NOT_ELIGIBLE' && <p>No completed assignments are eligible for analysis yet. Open a published result to acknowledge it.</p>}
      {summary && <p>{summary.performance.completedAssignments} eligible assignments · {summary.performance.questionsAttempted} questions attempted · {percent(summary.performance.accuracy)} accuracy · {percent(summary.scoreDistribution?.mean)} mean assignment score</p>}
      {model && <p>{model.strengths.length} strong topics · {model.weaknesses.length} weak topics</p>}
      <div className="flex gap-4">
        <button className={action} onClick={() => { pollUntil.current = Date.now() + 90_000; reload(); }}>Refresh analysis</button>
        {data && (data.status !== 'COMPLETED' || assignments.some((item) => item.analysisStatus === 'FAILED')) &&
          <button className={action} disabled={retrying || data.status === 'PROCESSING'} onClick={() => void retry()}>{retrying ? 'Retrying…' : 'Retry analysis'}</button>}
      </div>
    </section>

    {data && <section className={panel}>
      <h2 className="font-semibold">Completed assignment history</h2>
      <div className="flex flex-wrap gap-3">
        <select className={control} aria-label="Subject filter" value={subject} onChange={(event) => { setSubject(event.target.value); setCursor([]); setHistory(undefined); setTopicFilter(''); setConceptKey(''); }}>
          <option value="">All subjects</option>
          {Array.from(new Map(catalog.map((entry) => [entry.subjectId, entry.subject]))).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select className={control} aria-label="Assignment status filter" value={historyStatus} onChange={(event) => { setHistoryStatus(event.target.value); setCursor([]); setHistory(undefined); }}>
          <option value="">All evidence statuses</option>
          {['NOT_ELIGIBLE', 'PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'].map((item) => <option key={item} value={item}>{label(item)}</option>)}
        </select>
      </div>
      {historyError && <p role="alert">{historyError}</p>}
      {!history && !historyError && <p role="status">Loading assignment history…</p>}
      {history && !assignments.length && <p>No completed assignments match these filters.</p>}
      {assignments.filter((item) => bySubject(item) && (!historyStatus || historyStatus === item.analysisStatus)).map((item) =>
        <article key={item.id} className="space-y-1 border-t border-slate-200 pt-2">
          <h3 className="font-medium">Assignment {item.number} · {item.subject}</h3>
          <p>{item.topics.map((topic) => topic.title).join(', ') || 'General'} · {item.difficulty} · {date(item.publishedAt)} · {item.obtainedMarks}/{item.maximumMarks} marks · {percent(item.accuracy)} accuracy · Evidence {label(item.analysisStatus)}</p>
          <div className="flex gap-4">
            <button className={action} disabled={item.analysisStatus !== 'COMPLETED'} onClick={() => selectAssignment(item.id)}>View Analysis</button>
            <button className={action} onClick={() => onAssignment({ assignmentId: item.id })}>View Results</button>
          </div>
        </article>)}
      <nav aria-label="Assignment history pages" className="flex gap-4">
        {cursor.length > 0 && <button className={action} onClick={() => { setHistory(undefined); setCursor(cursor.slice(0, -1)); }}>Previous page</button>}
        {history?.nextBefore != null && <button className={action} onClick={() => { setCursor([...cursor, history.nextBefore!]); setHistory(undefined); }}>Next page</button>}
      </nav>
    </section>}

    {selection && <section className={panel}>
      <h2 className="font-semibold">Individual assignment analysis</h2>
      {individualError && <p role="alert">{individualError}</p>}
      {!selected && !individualError && <p role="status">Loading assignment analysis…</p>}
      {selected && <>
        <p>Assignment {selected.assignment.number} · {selected.assignment.subject} · {selected.assignment.difficulty} · {date(selected.assignment.publishedAt)}</p>
        <Metrics data={selected.performance} />
        <PerformanceBars title="Individual assignment topic performance" items={selected.topicPerformance.map((item) => {
          const name = topicName(item.courseId, item.topicId);
          const difficulties = [...new Set(selected.assignment.questions.filter((q) => q.topicId === item.topicId).map((q) => q.difficulty))];
          return { key: item.topicId, name, value: item.accuracy, detail:
            `${name} · ${item.correct} correct · ${item.incorrect} incorrect · ${item.unanswered} unanswered · ${item.obtainedMarks}/${item.maximumMarks} marks · ${difficulties.join(', ')}` };
        })} />
        {selected.assignment.result?.questions.map((question) => <details key={question.id} className="border-t border-slate-200 py-2">
          <summary>{question.question} · {question.selectedOptionId == null ? 'Unanswered' : question.correct ? 'Correct' : 'Incorrect'}</summary>
          <p>Selected {question.selectedOptionId ?? 'none'}. Correct option {question.correctOptionId}. Marks {question.obtainedMarks}/{question.maximumMarks}.</p>
          <p>{question.explanation}</p>
        </details>)}
        {selected.recommendations.map((item) => <p key={item.id}>{topicName(item.courseId, item.topicId)} · {item.objective}</p>)}
        <p>{selected.evidenceRefs.length} supporting question records from this assignment.</p>
      </>}
    </section>}

    {(knowledgeGraph || graphError) && <section className={panel}>
      <h2 className="font-semibold">Knowledge Graph</h2>
      {graphError && <p role="alert">{graphError}</p>}
      {knowledgeGraph && <>
        <p>{knowledgeGraph.courseTitle || 'Course'} · {knowledgeGraph.concepts.length} concepts · {knowledgeGraph.relationships.length} verified prerequisites</p>
        <div className="flex gap-2">
          <button className={action} onClick={() => setGraphScale((value) => Math.min(1.6, value + 0.1))}>Zoom in</button>
          <button className={action} onClick={() => setGraphScale((value) => Math.max(0.6, value - 0.1))}>Zoom out</button>
          <button className={action} onClick={() => setGraphScale(1)}>Reset view</button>
        </div>
        <div className="overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-4" aria-label="Interactive course knowledge graph">
          <svg viewBox="0 0 820 360" className="h-[360px] min-w-[820px]" style={{ transform: `scale(${graphScale})`, transformOrigin: 'center' }}>
            {knowledgeGraph.relationships.map((edge, index) => {
              const fromIndex = knowledgeGraph.concepts.findIndex((node) => node.id === edge.from);
              const toIndex = knowledgeGraph.concepts.findIndex((node) => node.id === edge.to);
              if (fromIndex < 0 || toIndex < 0) return null;
              const from = { x: 100 + (fromIndex % 4) * 210, y: 70 + Math.floor(fromIndex / 4) * 120 };
              const to = { x: 100 + (toIndex % 4) * 210, y: 70 + Math.floor(toIndex / 4) * 120 };
              return <line key={`${edge.from}:${edge.to}:${index}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="#94a3b8" strokeWidth="2" markerEnd="url(#arrow)" />;
            })}
            <defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#94a3b8" /></marker></defs>
            {knowledgeGraph.concepts.map((node, index) => {
              const x = 100 + (index % 4) * 210;
              const y = 70 + Math.floor(index / 4) * 120;
              const selected = selectedGraphConcept === node.id;
              return <g key={node.id} role="button" tabIndex={0} onClick={() => setSelectedGraphConcept(node.id)} onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') setSelectedGraphConcept(node.id);
              }}>
                <circle cx={x} cy={y} r={selected ? 34 : 30} fill={selected ? '#4338ca' : '#ffffff'} stroke={selected ? '#312e81' : '#64748b'} strokeWidth="2" />
                <text x={x} y={y + 5} textAnchor="middle" fill={selected ? '#ffffff' : '#0f172a'} fontSize="11">{node.title.slice(0, 18)}</text>
              </g>;
            })}
          </svg>
        </div>
        {selectedGraphConcept && (() => {
          const node = knowledgeGraph.concepts.find((item) => item.id === selectedGraphConcept);
          if (!node) return null;
          return <div className="flex flex-wrap gap-3">
            <p><strong>{node.title}</strong> · {node.source}</p>
            <button className={action} onClick={() => onTutor(knowledgeGraph.courseId, node.title)}>Study with Tutor</button>
            <button className={action} onClick={() => onAssignment({ courseId: knowledgeGraph.courseId, topicId: node.id, difficulty: 'Easy' })}>Targeted practice</button>
          </div>;
        })()}
      </>}
    </section>}

    {summary && <section className={panel}>
      <h2 className="font-semibold">Overall learning analysis</h2>
      <Metrics data={summary.performance} />
      <p>Comparable performance trend is {label(summary.trend.status)}.</p>
      <LineChart key={subject} title="Assignment performance" points={[...summary.history].filter(bySubject).reverse().map((item, i, rows) => {
        const previousAccuracy = rows[i - 1]?.accuracy;
        const change = previousAccuracy == null || item.accuracy == null ? '' : ` · ${(item.accuracy - previousAccuracy).toFixed(2)} points since previous assignment`;
        return { number: item.assignmentNumber, label: subjectName(item.subjectId), value: item.accuracy,
          detail: `Assignment ${item.assignmentNumber} · ${subjectName(item.subjectId)} · ${date(item.completedAt)} · ${item.obtainedMarks}/${item.maximumMarks} marks · ${percent(item.accuracy)} accuracy${change}`,
          select: () => selectAssignment(item.assignmentId) };
      })} />
      <PerformanceBars title="Subject-wise performance" items={(model?.subjectPerformance ?? []).map((item) => ({
        key: item.subjectId, name: subjectName(item.subjectId), value: item.accuracy,
        detail: `${subjectName(item.subjectId)} · ${percent(item.accuracy)} accuracy · ${item.obtainedMarks}/${item.maximumMarks} marks · ${item.completedAssignments} assignments`,
      }))} />
      <div className="flex flex-wrap gap-3">
        <select className={control} aria-label="Topic performance filter" value={topicFilter} onChange={(event) => setTopicFilter(event.target.value)}>
          <option value="">All topics</option>
          {(model?.topicPerformance ?? []).filter(bySubject).map((item) => <option key={scopeKey(item)} value={scopeKey(item)}>{topicName(item.courseId, item.topicId)}</option>)}
        </select>
        <select className={control} aria-label="Sort topic performance" value={topicOrder} onChange={(event) => setTopicOrder(event.target.value)}>
          <option value="weakest">Lowest accuracy first</option><option value="strongest">Highest accuracy first</option>
        </select>
      </div>
      <PerformanceBars title="Topic strengths and weaknesses · observed accuracy" items={topicRows.map((item) => ({
        key: scopeKey(item), name: `${subjectName(item.subjectId)} · ${topicName(item.courseId, item.topicId)} · ${label(item.classification)} · ${item.evidenceCount} questions`,
        value: item.accuracy, color: ({ STRONG: '#16835c', DEVELOPING: '#a16207', WEAK: '#b91c1c' } as Record<string, string>)[item.classification] ?? '#64748b',
        detail: `${percent(item.accuracy)} accuracy from ${item.evidenceCount} questions`,
      }))} />
      {topicRows.filter((item) => item.classification === 'WEAK').map((item) => {
        const title = topicName(item.courseId, item.topicId);
        return <div className="flex flex-wrap gap-3" key={scopeKey(item)}>
          <button className={action} onClick={() => onTutor(item.courseId, title)}>Review {title} with Tutor</button>
          <button className={action} onClick={() => onAssignment({ courseId: item.courseId, topicId: item.topicId, difficulty: 'Easy' })}>Practice {title}</button>
        </div>;
      })}
      {model && <>
        <p>Strong topics · {model.strengths.filter(bySubject).map((item) => topicName(item.courseId, item.topicId)).join(', ') || 'None with sufficient evidence'}</p>
        <p>Weak topics · {model.weaknesses.filter(bySubject).map((item) => topicName(item.courseId, item.topicId)).join(', ') || 'None with sufficient evidence'}</p>
      </>}
    </section>}

    {(tracing || unassessed.length > 0) && <section className={panel}>
      <h2 className="font-semibold">Estimated concept mastery</h2>
      <MasteryDonut counts={distribution} onSelect={setClassification} />
      {tracing && <p>{tracing.limitations}</p>}
      <div className="flex flex-wrap gap-3">
        <select className={control} aria-label="Mastery filter" value={classification} onChange={(event) => setClassification(event.target.value)}>
          <option value="">All mastery levels</option>
          {['NOT_STARTED', 'WEAK', 'DEVELOPING', 'PROFICIENT', 'MASTERED'].map((item) => <option key={item} value={item}>{label(item)}</option>)}
        </select>
        <select className={control} aria-label="Evidence sufficiency filter" value={sufficiency} onChange={(event) => setSufficiency(event.target.value)}>
          <option value="">All evidence levels</option><option value="sufficient">Sufficient</option><option value="insufficient">Insufficient</option>
        </select>
      </div>
      {shownConcepts.map((item) => <article key={`${item.courseId}:${item.topicId}`} className="border-t border-slate-200 py-2">
        <h3 className="font-medium">{subjectName(item.subjectId)} · {topicName(item.courseId, item.topicId)}</h3>
        <p>{percent(item.estimate)} estimated · {item.classification === 'NOT_STARTED' && item.evidenceCount > 0 ? 'No answered evidence' : label(item.classification)} · {item.evidenceCount} questions · {item.sufficient ? 'Sufficient evidence' : 'Insufficient evidence'}</p>
        <p>Previous {percent(item.previous)} · Change {item.change ?? 'Unavailable'} · Assessed {date(item.lastAssessmentAt)} {item.difficultySignal && `· ${label(item.difficultySignal)}`}</p>
      </article>)}
      {!shownConcepts.length && <p>No assessed topics match the selected filters.</p>}
      <select className={control} aria-label="Mastery history concept" value={conceptKey} onChange={(event) => setConceptKey(event.target.value)}>
        <option value="">Select a concept to view its history</option>
        {assessed.filter(bySubject).map((item) => <option key={scopeKey(item)} value={scopeKey(item)}>{subjectName(item.subjectId)} · {topicName(item.courseId, item.topicId)}</option>)}
      </select>
      <LineChart key={conceptKey} title="Mastery improvement history · estimated" previous points={(concept?.history ?? []).flatMap((item) => {
        const number = numbers.get(item.assignmentId);
        return number == null ? [] : [{ number, label: date(item.completedAt), value: item.estimate, previous: item.previous,
          detail: `Assignment ${number} · ${date(item.completedAt)} · previous ${percent(item.previous)} · current ${percent(item.estimate)} · ${item.evidenceRefs.length} questions${item.previous != null && item.estimate != null ? ` · ${(item.estimate - item.previous).toFixed(2)} points` : ''}` }];
      })} />
    </section>}

    {data?.stages?.recommendation?.output && <section className={panel}>
      <h2 className="font-semibold">Today’s learning priorities</h2>
      {!plans.filter(bySubject).length && <p>No topic-specific recommendations are available for this selection.</p>}
      {plans.filter(bySubject).map((item) => {
        const topic = topicName(item.courseId, item.topicId);
        const explanation = explanations.find((entry) => entry.recommendationId === item.id);
        const supporting = [...new Set(item.evidenceRefs.map((entry) => entry.assignmentId))];
        return <article key={item.id} className="space-y-2 border-t border-slate-200 pt-2">
          <h3 className="font-medium">{subjectName(item.subjectId)} · {topic}</h3>
          <p>Priority {item.priority} · {label(item.action)} · {item.suggestedDifficulty} practice · Estimated {item.estimatedMinutes} minutes</p>
          <p>{item.objective}</p>
          <div className="flex flex-wrap gap-4">
            <button className={action} onClick={() => onTutor(item.courseId, topic)}>Learn with Tutor</button>
            <button className={action} onClick={() => onAssignment({ courseId: item.courseId, topicId: item.topicId, difficulty: item.suggestedDifficulty })}>Practice This Topic</button>
            {supporting.slice(0, 3).map((id) => <button key={id} className={action} onClick={() => onAssignment({ assignmentId: id })}>View Supporting Assignment {numbers.get(id) ?? assignments.find((attempt) => attempt.id === id)?.number ?? ''}</button>)}
          </div>
          {explanation && <details><summary className={action}>View Explanation</summary>
            <p>{explanation.reason} {explanation.correct}/{explanation.total} questions correct. Estimated mastery {percent(explanation.estimate)}.</p>
            <p>Agent {explanation.producingAgent}. Method {label(explanation.method)}. {explanation.limitations}</p>
          </details>}
        </article>;
      })}
    </section>}
  </div>;
}
