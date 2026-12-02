// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LineChart, MasteryDonut, PerformanceBars } from './LearningCharts';

afterEach(cleanup);

it('pages 1,000 assignment points and opens a focused point with the keyboard', () => {
  const select = vi.fn();
  const points = Array.from({ length: 1000 }, (_, i) => ({
    number: i + 1, label: 'Practice', value: 60, detail: `Assignment ${i + 1} · 60% accuracy`, select,
  }));
  render(<LineChart title="Assignment performance" points={points} />);
  expect(screen.getAllByRole('button', { name: /^Assignment/ })).toHaveLength(30);
  fireEvent.click(screen.getByRole('button', { name: 'Next points' }));
  const point = screen.getByRole('button', { name: 'Assignment 31 · 60% accuracy' });
  fireEvent.focus(point);
  expect(screen.getByRole('status').textContent).toContain('Assignment 31');
  fireEvent.keyDown(point, { key: 'Enter' });
  expect(select).toHaveBeenCalledOnce();
});

it('filters mastery through the donut legend and retains honest empty bars', () => {
  const change = vi.fn();
  render(<><MasteryDonut counts={{ MASTERED: 1, NOT_STARTED: 3 }} onSelect={change} />
    <PerformanceBars title="Subject-wise performance" items={[]} /></>);
  fireEvent.click(screen.getByRole('button', { name: /not started · 3/ }));
  expect(change).toHaveBeenCalledWith('NOT_STARTED');
  expect(screen.getByText('No eligible observations.')).toBeTruthy();
});
