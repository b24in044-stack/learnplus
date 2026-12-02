// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AssignmentWorkspace } from './AssignmentWorkspace';
import type { AssignmentDetail } from '../../types/assignments';

const backend = vi.hoisted(() => ({
  getAssignmentCatalog: vi.fn(), getAssignmentHistory: vi.fn(), getSecureAssignment: vi.fn(),
  generateSecureAssignment: vi.fn(), saveSecureAssignment: vi.fn(), retryAssignmentPublication: vi.fn(),
  acknowledgeAssignmentResult: vi.fn(),
}));
vi.mock('../../services/api', () => ({ api: backend }));

const question = {
  id: 'question-1', question: 'What repeats?', subjectId: 'subject-1', topicId: 'loops',
  difficulty: 'Easy' as const, maximumMarks: 1, evidenceRefs: [],
  options: [
    { id: 'A' as const, text: 'Loop' }, { id: 'B' as const, text: 'Return' },
    { id: 'C' as const, text: 'Break' }, { id: 'D' as const, text: 'Import' },
  ],
};
const topics = [{ id: 'loops', title: 'Loops', description: '' }];
const attempt: AssignmentDetail = {
  id: 'attempt-1', number: 1, courseId: 'course-1', subjectId: 'subject-1', subject: 'Computing',
  topics, difficulty: 'Easy', questionCount: 1, revision: 0,
  status: 'GENERATED', analysisStatus: 'NOT_ELIGIBLE', createdAt: '2026-11-26T12:00:00Z',
  submittedAt: null, gradedAt: null, publishedAt: null, displayedAt: null,
  obtainedMarks: null, maximumMarks: null, accuracy: null,
  questions: [question], responses: {}, result: null,
};
const published: AssignmentDetail = {
  ...attempt, status: 'RESULTS_PUBLISHED', submittedAt: '2026-11-26T12:01:00Z',
  publishedAt: '2026-11-26T12:01:00Z', obtainedMarks: 1, maximumMarks: 1, accuracy: 100,
  result: {
    correct: 1, incorrect: 0, unanswered: 0, obtainedMarks: 1, maximumMarks: 1, accuracy: 100,
    topics: [{ id: 'loops', questions: 1, correct: 1, obtained: 1, maximum: 1 }],
    questions: [{ ...question, selectedOptionId: 'A', correctOptionId: 'A', correct: true,
      obtainedMarks: 1, explanation: 'A loop repeats a block.' }],
  },
};

beforeEach(() => {
  vi.resetAllMocks();
  backend.getAssignmentCatalog.mockResolvedValue([
    { courseId: 'course-1', subjectId: 'subject-1', subject: 'Computing', courseTitle: 'Computer Science', topics },
  ]);
  backend.getAssignmentHistory.mockResolvedValue([attempt]);
});
afterEach(cleanup);

describe('Assignment Generation workspace', () => {
  it('resumes a saved draft and acknowledges only the rendered published result', async () => {
    const onLearning = vi.fn();
    backend.getSecureAssignment.mockResolvedValue({ ...attempt, status: 'IN_PROGRESS', revision: 2, responses: { 'question-1': 'A' } });
    backend.saveSecureAssignment.mockResolvedValue(published);
    backend.acknowledgeAssignmentResult.mockImplementation(async () => {
      expect(screen.getByRole('region', { name: 'Published results' })).toBeTruthy();
      return { ...published, analysisStatus: 'PENDING', displayedAt: '2026-11-26T12:02:00Z' };
    });
    render(<AssignmentWorkspace onLearning={onLearning} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Resume' }));
    const answer = await screen.findByRole<HTMLInputElement>('radio', { name: 'Loop' });
    expect(answer.checked).toBe(true);
    expect(screen.queryByText('A loop repeats a block.')).toBeNull();
    expect(backend.acknowledgeAssignmentResult).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Submit assignment' }));
    expect(backend.saveSecureAssignment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm submission' }));
    expect(backend.saveSecureAssignment).toHaveBeenCalledWith('attempt-1', { 'question-1': 'A' }, 2, true);
    await screen.findByText('A loop repeats a block.');
    await waitFor(() => expect(backend.acknowledgeAssignmentResult).toHaveBeenCalledWith('attempt-1'));
    const link = screen.getByRole<HTMLButtonElement>('button', { name: 'Open Learning Agent' });
    await waitFor(() => expect(link.disabled).toBe(false));
    fireEvent.click(link);
    expect(onLearning).toHaveBeenCalledWith('course-1');
  });

  it('never acknowledges a submitted assignment while publication is pending', async () => {
    backend.getSecureAssignment.mockResolvedValue({ ...attempt, status: 'SUBMITTED' });
    render(<AssignmentWorkspace onLearning={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Resume' }));
    expect(await screen.findByRole('button', { name: 'Retry result publication' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Published results' })).toBeNull();
    expect(backend.acknowledgeAssignmentResult).not.toHaveBeenCalled();
  });
});
