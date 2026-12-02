// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LearningIntelligence } from './LearningIntelligence';

const api = vi.hoisted(() => ({
  getLearningAnalysis: vi.fn(),
  getLearningHistory: vi.fn(),
  getIndividualLearningAnalysis: vi.fn(),
  retryLearningAnalysis: vi.fn(),
}));
vi.mock('../../services/api', () => ({ api }));
beforeEach(() => { api.getLearningHistory.mockResolvedValue({ items: [], nextBefore: null }); });
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it('renders an honest empty state without starting a job', async () => {
  api.getLearningAnalysis.mockResolvedValue({ status: 'NOT_ELIGIBLE', catalog: [], assignments: [] });
  render(<LearningIntelligence onAssignment={vi.fn()} onTutor={vi.fn()} />);
  expect(screen.getByText('Loading learning analysis…')).toBeTruthy();
  expect(await screen.findByText(/No completed assignments are eligible/)).toBeTruthy();
  expect(api.retryLearningAnalysis).not.toHaveBeenCalled();
});

it('preserves published result navigation when analysis fails and supports explicit retry', async () => {
  const onAssignment = vi.fn();
  const assignments = [{
      id: 'attempt', number: 2, subject: 'Computing', topics: [], status: 'RESULTS_PUBLISHED',
      analysisStatus: 'FAILED', obtainedMarks: 1, maximumMarks: 2, accuracy: 50, difficulty: 'Medium',
    }];
  api.getLearningAnalysis.mockResolvedValue({ status: 'FAILED', catalog: [], assignments });
  api.getLearningHistory.mockResolvedValue({ items: assignments, nextBefore: null });
  api.retryLearningAnalysis.mockResolvedValue({ status: 'COMPLETED' });
  render(<LearningIntelligence onAssignment={onAssignment} onTutor={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'View Results' }));
  expect(onAssignment).toHaveBeenCalledWith({ assignmentId: 'attempt' });
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'View Analysis' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Retry analysis' }));
  expect(api.retryLearningAnalysis).toHaveBeenCalledOnce();
});

it('passes authorized practice and tutor context to their workspaces', async () => {
  const onAssignment = vi.fn();
  const onTutor = vi.fn();
  api.getLearningAnalysis.mockResolvedValue({
    status: 'COMPLETED', assignments: [],
    catalog: [{ courseId: 'course', subjectId: 'subject', subject: 'Computing', topics: [{ id: 'loops', title: 'Loops' }] }],
    stages: { recommendation: { status: 'COMPLETED', output: { recommendations: [{
      id: 'plan', courseId: 'course', subjectId: 'subject', topicId: 'loops', priority: 1, action: 'REVIEW',
      suggestedDifficulty: 'Easy', objective: 'Review loops', estimatedMinutes: 15, evidenceRefs: [],
    }] } } },
  });
  render(<LearningIntelligence onAssignment={onAssignment} onTutor={onTutor} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Practice This Topic' }));
  expect(onAssignment).toHaveBeenCalledWith({ courseId: 'course', topicId: 'loops', difficulty: 'Easy' });
  fireEvent.click(screen.getByRole('button', { name: 'Learn with Tutor' }));
  expect(onTutor).toHaveBeenCalledWith('course', 'Loops');
  expect(api.retryLearningAnalysis).not.toHaveBeenCalled();
});
