// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { api } from '../../services/api';
import { FacultyOfficialExams, StudentOfficialExams } from './OfficialExams';
import { Course } from '../../types';

const course: Course = {
  id: '00000000-0000-4000-8000-000000000001',
  code: 'SYN-101',
  title: 'Synthetic Course',
  description: '',
  instructor: 'Synthetic Faculty',
  credits: 3,
  progress: 0,
  topicsCount: 0,
  materialsCount: 0,
};

const draft = {
  examination: {
    id: '00000000-0000-4000-8000-000000000002',
    title: 'Synthetic Midterm',
    status: 'draft',
    maximumMarks: 10,
  },
  questions: [],
  marks: [],
  auditHistory: [],
};

describe('official examination workflow', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('creates a draft, previews CSV marks, saves them for review, then publishes', async () => {
    const listExams = vi.spyOn(api, 'listOfficialExams')
      .mockResolvedValueOnce([])
      .mockResolvedValue([{ id: draft.examination.id, title: draft.examination.title, status: 'draft', maximumMarks: 10 }]);
    vi.spyOn(api, 'getCourseAcademicFoundation').mockResolvedValue({
      units: [],
      outcomes: [],
      schedules: [],
      announcements: [],
      assignments: [],
    });
    const createExam = vi.spyOn(api, 'createOfficialExam').mockResolvedValue({ id: draft.examination.id });
    vi.spyOn(api, 'getOfficialExam')
      .mockResolvedValueOnce(draft)
      .mockResolvedValue({ ...draft, marks: [{ studentId: 'student-1', rollNumber: 'SYN-001', marks: 8 }] });
    const importMarks = vi.spyOn(api, 'importOfficialExamMarks').mockResolvedValue({
      rows: [{ rollNumber: 'SYN-001', marks: 8 }],
      savedCount: 1,
    });
    const publishExam = vi.spyOn(api, 'publishOfficialExam').mockResolvedValue({ id: draft.examination.id, status: 'published', studentCount: 1 });

    render(<FacultyOfficialExams courses={[course]} />);
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Synthetic Midterm' } });
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'Internal' } });
    fireEvent.change(screen.getByLabelText('Maximum marks'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create examination' }));

    await waitFor(() => expect(createExam).toHaveBeenCalledOnce());
    expect(await screen.findByText('Synthetic Midterm · draft')).toBeTruthy();
    expect(listExams).toHaveBeenCalledTimes(2);

    const csv = 'roll_number,total_marks\nSYN-001,8';
    const file = Object.assign(new File([csv], 'marks.csv', { type: 'text/csv' }), {
      text: async () => csv,
    });
    fireEvent.change(screen.getByLabelText('Marks CSV or Excel'), { target: { files: [file] } });
    const previewButton = screen.getByRole('button', { name: 'Preview marks' }) as HTMLButtonElement;
    await waitFor(() => expect(previewButton.disabled).toBe(false));
    fireEvent.click(previewButton);
    expect(await screen.findByText('SYN-001 · 8/10')).toBeTruthy();
    expect(importMarks).toHaveBeenCalledWith(draft.examination.id, expect.objectContaining({ preview: true }));

    fireEvent.click(screen.getByRole('button', { name: 'Save reviewed marks' }));
    await waitFor(() => expect(importMarks).toHaveBeenCalledWith(draft.examination.id, expect.objectContaining({ preview: false })));
    fireEvent.click(await screen.findByRole('button', { name: 'Publish results' }));
    await waitFor(() => expect(publishExam).toHaveBeenCalledWith(draft.examination.id));
  });

  it('offers Tutor review only for verified topic-level examination evidence', async () => {
    const getResults = vi.spyOn(api, 'getOfficialExamResults').mockResolvedValue([{
      id: 'result-1',
      courseId: course.id,
      courseTitle: course.title,
      examinationTitle: 'Synthetic Midterm',
      examinationType: 'Internal',
      marks: 4,
      maximumMarks: 10,
      percentage: 40,
      questionResults: [{
        questionNumber: 1,
        marks: 1,
        maximumMarks: 5,
        courseUnitTitle: 'Verified unit',
        topicId: 'topic-routing',
        topicTitle: 'Routing protocols',
        courseOutcomeCode: 'CO1',
      }],
      topicResults: [{
        topicId: 'topic-routing',
        topicTitle: 'Routing protocols',
        marks: 1,
        maximumMarks: 5,
        percentage: 20,
      }],
    }]);
    const onTutor = vi.fn();
    const onPractice = vi.fn().mockResolvedValue(undefined);
    render(<StudentOfficialExams onTutor={onTutor} onPractice={onPractice} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Practice topic in Tutor' }));
    expect(onTutor).toHaveBeenCalledWith(course.id, 'Routing protocols');
    fireEvent.click(screen.getByRole('button', { name: 'Start practice for Routing protocols' }));
    await waitFor(() => expect(onPractice).toHaveBeenCalledWith(course.id, 'topic-routing', 'Routing protocols'));
    expect(getResults).toHaveBeenCalledOnce();
  });

  it('does not infer exact weak topics from total or unit-only marks', async () => {
    vi.spyOn(api, 'getOfficialExamResults').mockResolvedValue([{
      id: 'result-total-only',
      courseId: course.id,
      courseTitle: course.title,
      examinationTitle: 'Synthetic Final',
      examinationType: 'Final',
      marks: 4,
      maximumMarks: 10,
      percentage: 40,
      questionResults: [],
      topicResults: [],
      topicEvidenceAvailable: false,
    }]);
    const onTutor = vi.fn();
    render(<StudentOfficialExams onTutor={onTutor} onPractice={vi.fn().mockResolvedValue(undefined)} />);

    expect(await screen.findByText(/Exact topic performance is unavailable/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Practice topic in Tutor' })).toBeNull();
    expect(onTutor).not.toHaveBeenCalled();
  });
});
