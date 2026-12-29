import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { getChatSessionBanners } from '../utils/chatSessions';
import Chat from '../pages/Chat';
import { NotificationProvider } from '../context/NotificationContext';
import * as authContext from '../context/AuthContext';
import * as appContext from '../context/AppContext';
import { chatService } from '../services/chatService';
import { sessionService } from '../services/sessionService';

const mockSocketHandlers = {};
const mockSocketInstance = {
  connected: true,
  auth: {},
  on: vi.fn((event, handler) => {
    mockSocketHandlers[event] = handler;
  }),
  emit: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
};

vi.mock('socket.io-client', () => ({
  io: vi.fn((_url, opts) => {
    mockSocketInstance.auth = opts?.auth;
    return mockSocketInstance;
  }),
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../context/AppContext', () => ({
  useAppContext: vi.fn(),
}));

vi.mock('../services/chatService', () => ({
  chatService: {
    getHistory: vi.fn(),
    getThreadDetail: vi.fn(),
    getThreads: vi.fn(),
    sendMessage: vi.fn(),
    markRead: vi.fn(),
    editMessage: vi.fn(),
    deleteMessage: vi.fn(),
  },
}));

vi.mock('../services/sessionService', () => ({
  sessionService: {
    getSessions: vi.fn(),
    book: vi.fn(),
    exportToCalendar: vi.fn(),
    rate: vi.fn(),
  },
}));

vi.mock('../components/RatingModal', () => ({
  default: ({ isOpen, sessionId }) =>
    isOpen ? <div data-testid="rating-modal">{`rating:${sessionId}`}</div> : null,
}));

const CURRENT_USER = {
  uid: 'user_1',
  id: 'user_1',
  name: 'Current User',
};

const PARTNER = {
  uid: 'user_2',
  id: 'uuid-partner',
  name: 'Study Partner',
};

describe('getChatSessionBanners', () => {
  it('classifies the uppercase statuses returned by the session API', () => {
    const { upcomingSessions, pendingSessions, completedUnrated } = getChatSessionBanners([
      { sessionId: 's1', status: 'PENDING', skill: 'Algebra' },
      { sessionId: 's2', status: 'UPCOMING', skill: 'Calculus' },
      { sessionId: 's3', status: 'COMPLETED', skill: 'Geometry', rating: 0 },
    ]);

    expect(upcomingSessions.map((s) => s.sessionId)).toEqual(['s2']);
    expect(pendingSessions.map((s) => s.sessionId)).toEqual(['s1']);
    expect(completedUnrated.map((s) => s.sessionId)).toEqual(['s3']);
  });

  it('keeps legacy lowercase statuses and treats ACCEPTED as upcoming', () => {
    const { upcomingSessions, pendingSessions, completedUnrated } = getChatSessionBanners([
      { sessionId: 's1', status: 'upcoming' },
      { sessionId: 's2', status: 'accepted' },
      { sessionId: 's3', status: 'pending' },
      { sessionId: 's4', status: 'completed', rating: null },
    ]);

    expect(upcomingSessions.map((s) => s.sessionId)).toEqual(['s1', 's2']);
    expect(pendingSessions.map((s) => s.sessionId)).toEqual(['s3']);
    expect(completedUnrated.map((s) => s.sessionId)).toEqual(['s4']);
  });

  it('excludes rated, cancelled and statusless sessions', () => {
    const { upcomingSessions, pendingSessions, completedUnrated } = getChatSessionBanners([
      { sessionId: 's1', status: 'COMPLETED', rating: 5 },
      { sessionId: 's2', status: 'CANCELLED' },
      { sessionId: 's3', status: 'REJECTED' },
      { sessionId: 's4' },
    ]);

    expect(upcomingSessions).toEqual([]);
    expect(pendingSessions).toEqual([]);
    expect(completedUnrated).toEqual([]);
  });
});

describe('Chat session banners', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    Object.keys(mockSocketHandlers).forEach((k) => delete mockSocketHandlers[k]);
    mockSocketInstance.connected = true;
    Element.prototype.scrollTo = vi.fn();

    authContext.useAuth.mockReturnValue({
      currentUser: CURRENT_USER,
      getToken: vi.fn().mockResolvedValue('token'),
      isRegistered: true,
      needsOnboarding: false,
    });
    appContext.useAppContext.mockReturnValue({
      globalData: { topMates: [], followedUsers: [] },
    });
    chatService.getThreads.mockResolvedValue({ data: [] });
    chatService.getHistory.mockResolvedValue({ data: [] });
    chatService.getThreadDetail.mockResolvedValue({ data: { partner: PARTNER } });
    chatService.markRead.mockResolvedValue({ success: true });
  });

  function setSessions(sessions) {
    sessionService.getSessions.mockResolvedValue({ data: sessions });
  }

  function renderChat() {
    return render(
      <MemoryRouter initialEntries={['/chat/thread-1']}>
        <NotificationProvider>
          <Routes>
            <Route path="/chat/:matchId" element={<Chat />} />
          </Routes>
        </NotificationProvider>
      </MemoryRouter>,
    );
  }

  it('renders pending, upcoming and unrated completed banners for uppercase statuses', async () => {
    setSessions([
      { sessionId: 's-pending', matchId: 'thread-1', status: 'PENDING', skill: 'Algebra', scheduledAt: '2026-12-20T10:00:00Z' },
      { sessionId: 's-upcoming', matchId: 'thread-1', status: 'UPCOMING', skill: 'Calculus', scheduledAt: '2026-12-21T10:00:00Z' },
      { sessionId: 's-completed', matchId: 'thread-1', status: 'COMPLETED', skill: 'Geometry', rating: 0 },
    ]);

    renderChat();

    expect(await screen.findByText('Pending Approval')).toBeInTheDocument();
    expect(screen.getByText('Upcoming Session')).toBeInTheDocument();
    expect(screen.getByText('Rate Session')).toBeInTheDocument();
    expect(screen.getByText('Algebra')).toBeInTheDocument();
    expect(screen.getByText('Calculus')).toBeInTheDocument();
    expect(screen.getByText('Geometry')).toBeInTheDocument();
  });

  it('opens RatingModal for the clicked unrated completed session', async () => {
    setSessions([
      { sessionId: 's-completed', matchId: 'thread-1', status: 'COMPLETED', skill: 'Geometry', rating: 0 },
    ]);

    renderChat();

    fireEvent.click(await screen.findByRole('button', { name: /Rate Now/ }));
    expect(screen.getByTestId('rating-modal')).toHaveTextContent('rating:s-completed');
  });

  it('renders the Jitsi join link for an accepted Online session with a safe HTTPS meetLink', async () => {
    setSessions([
      {
        sessionId: 's-online',
        matchId: 'thread-1',
        status: 'ACCEPTED',
        mode: 'Online',
        skill: 'Calculus',
        meetLink: 'https://meet.example.com/room-1',
        scheduledAt: '2026-12-21T10:00:00Z',
      },
    ]);

    renderChat();

    const join = await screen.findByRole('link', { name: /Join/ });
    expect(join).toHaveAttribute('href', 'https://meet.example.com/room-1');
    expect(join).toHaveAttribute('target', '_blank');
    expect(join).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('does not render a join link for unsafe URLs or In-Person sessions', async () => {
    setSessions([
      {
        sessionId: 's-unsafe',
        matchId: 'thread-1',
        status: 'UPCOMING',
        mode: 'Online',
        skill: 'Calculus',
        meetLink: 'javascript:alert(1)',
        scheduledAt: '2026-12-21T10:00:00Z',
      },
      {
        sessionId: 's-inperson',
        matchId: 'thread-1',
        status: 'UPCOMING',
        mode: 'In-Person',
        skill: 'Algebra',
        meetLink: 'https://meet.example.com/room-2',
        scheduledAt: '2026-12-22T10:00:00Z',
      },
    ]);

    renderChat();

    await screen.findAllByText('Upcoming Session');
    expect(screen.queryByRole('link', { name: /Join/ })).not.toBeInTheDocument();
  });

  it('shows a location input for In-Person bookings and forwards duration, location, and notes', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    setSessions([]);
    sessionService.book.mockResolvedValue({ success: true });

    renderChat();

    fireEvent.click(await screen.findByRole('button', { name: /Request session/i }));

    expect(screen.queryByLabelText(/Location/i)).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/Data Structures, Calculus/i), {
      target: { value: 'Dynamic Programming' },
    });

    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: '90' } });
    fireEvent.change(selects[1], { target: { value: 'In-Person' } });

    const locationInput = screen.getByLabelText(/Location/i);
    fireEvent.change(locationInput, { target: { value: '  Library Room 4  ' } });
    fireEvent.change(screen.getByPlaceholderText(/Any specific topics to cover/i), {
      target: { value: 'Focus on memoization' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Book Session/i }));

    await screen.findByRole('button', { name: /Request session/i });
    expect(sessionService.book).toHaveBeenCalledWith(
      expect.objectContaining({
        matchId: 'thread-1',
        teacherUid: 'user_2',
        learnerUid: 'user_1',
        skill: 'Dynamic Programming',
        duration: 90,
        mode: 'In-Person',
        location: 'Library Room 4',
        notes: 'Focus on memoization',
      }),
    );

    alertSpy.mockRestore();
  });

  it('clears location when switching booking mode back to Online', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    setSessions([]);
    sessionService.book.mockResolvedValue({ success: true });

    renderChat();

    fireEvent.click(await screen.findByRole('button', { name: /Request session/i }));
    fireEvent.change(screen.getByPlaceholderText(/Data Structures, Calculus/i), {
      target: { value: 'Graphs' },
    });

    const selects = screen.getAllByRole('combobox');
    fireEvent.change(selects[1], { target: { value: 'In-Person' } });
    fireEvent.change(screen.getByLabelText(/Location/i), {
      target: { value: 'Room 101' },
    });

    fireEvent.change(selects[1], { target: { value: 'Online' } });
    expect(screen.queryByLabelText(/Location/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Book Session/i }));

    await screen.findByRole('button', { name: /Request session/i });
    expect(sessionService.book).toHaveBeenCalledWith(
      expect.objectContaining({
        skill: 'Graphs',
        mode: 'Online',
        location: '',
      }),
    );

    alertSpy.mockRestore();
  });
});
