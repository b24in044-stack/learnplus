// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InstructorWorkspace } from './InstructorWorkspace';
import { Course } from '../../types';

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    getAgentStatus: vi.fn(),
    getDocuments: vi.fn(),
    getCourseAcademicFoundation: vi.fn(),
    getFacultyCourseRoster: vi.fn(),
    uploadCourseMaterial: vi.fn(),
    processDocument: vi.fn(),
  },
}));

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ role: 'instructor', user: { id: 'faculty-id' } }),
}));

vi.mock('../../services/api', () => ({ api: apiMock }));

const course: Course = {
  id: 'course-id',
  code: 'SYN-101',
  title: 'Synthetic Data Structures',
  description: '',
  instructor: 'Synthetic Faculty',
  credits: 3,
  progress: 0,
  topicsCount: 0,
  materialsCount: 0,
};

describe('faculty service status', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.getDocuments.mockResolvedValue([]);
    apiMock.getCourseAcademicFoundation.mockResolvedValue({ assignments: [] });
    apiMock.getFacultyCourseRoster.mockResolvedValue([]);
    apiMock.uploadCourseMaterial.mockResolvedValue({ documentId: 'document-id' });
    apiMock.processDocument.mockResolvedValue({ documentId: 'document-id', chunksCount: 2, status: 'ready' });
  });

  it('loads live agent and retrieval status when the status tab opens', async () => {
    apiMock.getAgentStatus.mockResolvedValue({
      agents: [{ agent_id: 'tutor', status: 'available' }],
      rag_available: true,
    });
    render(<InstructorWorkspace courses={[course]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Service Status' }));

    await waitFor(() => expect(apiMock.getAgentStatus).toHaveBeenCalledOnce());
    expect(await screen.findByText('tutor')).toBeTruthy();
    expect(screen.getByText('available')).toBeTruthy();
    expect(screen.getByText('Document retrieval is available.')).toBeTruthy();
    expect(screen.queryByText('AI and retrieval services are not configured')).toBeNull();
  });

  it('surfaces service status errors rather than displaying a success-shaped fallback', async () => {
    apiMock.getAgentStatus.mockRejectedValue(new Error('service is unavailable'));
    render(<InstructorWorkspace courses={[course]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Service Status' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Agent status could not be verified: service is unavailable'
    );
  });

  it('uploads faculty course material and indexes its authorized document for Tutor retrieval', async () => {
    const file = new File(['Synthetic syllabus text'], 'syllabus.txt', { type: 'text/plain' });
    render(<InstructorWorkspace courses={[course]} />);
    fireEvent.click(screen.getByRole('button', { name: /Course Documents/ }));
    fireEvent.change(screen.getByLabelText('Document title'), { target: { value: 'Synthetic syllabus' } });
    fireEvent.change(screen.getByLabelText(/course document/i), { target: { files: [file] } });

    fireEvent.click(screen.getByRole('button', { name: 'Upload and index' }));

    await waitFor(() => expect(apiMock.uploadCourseMaterial).toHaveBeenCalledWith(
      'course-id',
      file,
      { title: 'Synthetic syllabus', category: 'syllabus' },
    ));
    await waitFor(() => expect(apiMock.processDocument).toHaveBeenCalledWith('document-id', 'course-id'));
    expect(apiMock.getDocuments).toHaveBeenCalledWith('course-id');
  });

  it('keeps processing failures visible after a successful faculty upload', async () => {
    apiMock.processDocument.mockRejectedValue(new Error('Embedding service unavailable.'));
    apiMock.getDocuments.mockResolvedValue([{
      id: 'document-id',
      courseId: 'course-id',
      title: 'Synthetic syllabus',
      fileType: 'text',
      fileSize: '0.0 MB',
      status: 'FAILED',
      uploadedAt: new Date().toISOString(),
      vectorStatus: 'Document processing failed.',
    }]);
    const file = new File(['Synthetic syllabus text'], 'syllabus.txt', { type: 'text/plain' });
    render(<InstructorWorkspace courses={[course]} />);
    fireEvent.click(screen.getByRole('button', { name: /Course Documents/ }));
    fireEvent.change(screen.getByLabelText('Document title'), { target: { value: 'Synthetic syllabus' } });
    fireEvent.change(screen.getByLabelText(/course document/i), { target: { files: [file] } });

    fireEvent.click(screen.getByRole('button', { name: 'Upload and index' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'The material was uploaded, but Tutor indexing failed: Embedding service unavailable.'
    );
    expect(await screen.findByText('Failed')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry indexing' })).toBeTruthy();
  });
});
