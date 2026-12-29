import { beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../config/api';
import { sessionService } from '../services/sessionService';

vi.mock('../config/api', () => ({
  default: {
    post: vi.fn(),
    patch: vi.fn(),
    get: vi.fn(),
  },
}));

vi.mock('../config/queryClient', () => ({
  invalidateBadgeRelatedQueries: vi.fn(),
}));

describe('sessionService payload forwarding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('forwards duration, notes, and location when booking a session', async () => {
    api.post.mockResolvedValue({ data: { success: true } });

    const scheduledAt = Date.now() + 60 * 60 * 1000;
    await sessionService.book({
      matchId: 'thread-1',
      teacherUid: 'teacher-1',
      learnerUid: 'learner-1',
      skill: 'Algorithms',
      scheduledAt,
      duration: 90,
      mode: 'In-Person',
      meetLink: '',
      location: 'Main Library Room 204',
      notes: 'Cover dynamic programming',
    });

    expect(api.post).toHaveBeenCalledWith('/session/book', {
      matchId: 'thread-1',
      teacherUid: 'teacher-1',
      learnerUid: 'learner-1',
      skill: 'Algorithms',
      scheduledAt,
      duration: 90,
      mode: 'In-Person',
      meetLink: '',
      location: 'Main Library Room 204',
      notes: 'Cover dynamic programming',
    });
  });

  it('omits duration when undefined or null on book, but forwards explicit 0', async () => {
    api.post.mockResolvedValue({ data: { success: true } });
    const scheduledAt = Date.now() + 60 * 60 * 1000;

    await sessionService.book({
      matchId: 'thread-1',
      teacherUid: 'teacher-1',
      learnerUid: 'learner-1',
      skill: 'Calculus',
      scheduledAt,
      mode: 'Online',
    });

    expect(api.post).toHaveBeenLastCalledWith('/session/book', {
      matchId: 'thread-1',
      teacherUid: 'teacher-1',
      learnerUid: 'learner-1',
      skill: 'Calculus',
      scheduledAt,
      mode: 'Online',
      meetLink: '',
      location: '',
      notes: '',
    });
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('duration');

    await sessionService.book({
      matchId: 'thread-1',
      teacherUid: 'teacher-1',
      learnerUid: 'learner-1',
      skill: 'Calculus',
      scheduledAt,
      duration: 0,
      mode: 'Online',
    });

    expect(api.post.mock.calls[1][1]).toHaveProperty('duration', 0);
  });

  it('forwards duration on reschedule only when defined and non-null', async () => {
    api.patch.mockResolvedValue({ data: { success: true } });
    const scheduledAt = Date.now() + 2 * 60 * 60 * 1000;

    await sessionService.reschedule('session-1', scheduledAt, 120);
    expect(api.patch).toHaveBeenLastCalledWith('/session/session-1/reschedule', {
      scheduledAt,
      duration: 120,
    });

    await sessionService.reschedule('session-1', scheduledAt);
    expect(api.patch).toHaveBeenLastCalledWith('/session/session-1/reschedule', {
      scheduledAt,
    });
    expect(api.patch.mock.calls[1][1]).not.toHaveProperty('duration');

    await sessionService.reschedule('session-1', scheduledAt, null);
    expect(api.patch.mock.calls[2][1]).not.toHaveProperty('duration');
  });
});
