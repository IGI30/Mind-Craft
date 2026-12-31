import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Profile from '../pages/Profile';
import { userService } from '../services/userService';
import * as authContext from '../context/AuthContext';
import * as appContext from '../context/AppContext';
import * as userProfileHooks from '../hooks/useUserProfile';
import * as gamificationHooks from '../hooks/useGamification';
import * as peerMatchesHooks from '../hooks/usePeerMatches';

vi.mock('../context/AuthContext', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../context/AppContext', () => ({
  useAppContext: vi.fn(),
}));

vi.mock('../services/userService', () => ({
  userService: {
    updateProfile: vi.fn(),
    followUser: vi.fn(),
    deleteProfile: vi.fn(),
  },
}));

vi.mock('../services/chatService', () => ({
  chatService: {
    getOrCreateThread: vi.fn(),
  },
}));

vi.mock('../hooks/useUserProfile', () => ({
  useFullProfile: vi.fn(),
}));

vi.mock('../hooks/useGamification', () => ({
  useBadges: vi.fn(),
}));

vi.mock('../hooks/usePeerMatches', () => ({
  useFollowing: vi.fn(),
}));

vi.mock('../components/ConsistencyGraph', () => ({
  default: () => <div data-testid="consistency-graph" />,
}));

vi.mock('../components/MindTokenInfoModal', () => ({
  default: () => null,
}));

const createDeferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const renderProfile = (uid = 'user-1') => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

  const utils = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/profile/${uid}`]}>
        <Routes>
          <Route path="/profile/:uid" element={<Profile />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  return { ...utils, queryClient, invalidateSpy };
};

const baseProfileResponse = (userOverrides = {}) => ({
  data: {
    user: {
      uid: 'user-1',
      name: 'Original Name',
      gender: 'Other',
      department: 'CSE',
      college: 'Test Institute',
      collegeLocation: 'Bengaluru',
      year: '3',
      photoUrl: 'https://example.com/original-avatar.png',
      teaches: ['React'],
      learns: ['Rust'],
      mind_tokens: 100,
      ...userOverrides,
    },
    profileComplete: true,
    tokenBalance: 100,
    streak: { currentStreak: 2, longestStreak: 5, activeDates: [] },
    skillGraph: { teaches: ['React'], learns: ['Rust'] },
    reviews: [],
    stats: { completedSessionsCount: 4, totalStudyHours: 6, averageRating: 4.5 },
  },
});

describe('Profile photo removal and edit save error handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(console, 'error').mockImplementation(() => {});

    authContext.useAuth.mockReturnValue({
      currentUser: { uid: 'user-1', id: 'user-1', name: 'Original Name' },
      userProfile: null,
      logout: vi.fn(),
    });

    appContext.useAppContext.mockReturnValue({ isDark: false });

    userProfileHooks.useFullProfile.mockReturnValue({
      data: baseProfileResponse(),
      isLoading: false,
    });

    gamificationHooks.useBadges.mockReturnValue({
      data: { badges: [], earnedCount: 0 },
    });

    peerMatchesHooks.useFollowing.mockReturnValue({
      data: { data: [] },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('resets uploadingPhoto to false after removing profile picture succeeds', async () => {
    userService.updateProfile.mockResolvedValue({ success: true });
    renderProfile();

    fireEvent.click(screen.getAllByTitle('Edit Profile')[0]);
    const removeBtn = screen.getByRole('button', { name: /Remove Profile Picture/i });
    fireEvent.click(removeBtn);

    await waitFor(() => {
      expect(userService.updateProfile).toHaveBeenCalledWith('user-1', { photoUrl: '' });
    });

    await waitFor(() => {
      const changePhotoBtn = screen.getByRole('button', { name: 'Change Profile Picture' });
      expect(changePhotoBtn).toBeEnabled();
    });
    expect(screen.queryByRole('button', { name: 'Uploading photo...' })).not.toBeInTheDocument();
  });

  it('rolls back optimistic overrides, keeps modal open, and displays an inline error when save fails', async () => {
    const deferred = createDeferred();
    userService.updateProfile.mockReturnValue(deferred.promise);
    const eventSpy = vi.fn();
    window.addEventListener('profile-updated', eventSpy);

    try {
      renderProfile();

      fireEvent.click(screen.getAllByTitle('Edit Profile')[0]);
      const nameInput = screen.getByDisplayValue('Original Name');
      fireEvent.change(nameInput, { target: { value: 'Failed Update Name' } });
      fireEvent.click(screen.getByRole('button', { name: /Save Changes/i }));

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Failed Update Name');
      });
      expect(eventSpy).not.toHaveBeenCalled();

      deferred.reject({ response: { data: { error: 'Server rejected profile update' } } });

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent('Server rejected profile update');
      });

      expect(screen.getByRole('heading', { name: 'Edit Profile' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Original Name');
      expect(screen.getByRole('button', { name: /Save Changes/i })).toBeEnabled();
      expect(eventSpy).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('profile-updated', eventSpy);
    }
  });

  it('dispatches profile-updated only after updateProfile resolves on edit save', async () => {
    const deferred = createDeferred();
    userService.updateProfile.mockReturnValue(deferred.promise);
    const eventSpy = vi.fn();
    window.addEventListener('profile-updated', eventSpy);

    try {
      renderProfile();

      fireEvent.click(screen.getAllByTitle('Edit Profile')[0]);
      const nameInput = screen.getByDisplayValue('Original Name');
      fireEvent.change(nameInput, { target: { value: 'Saved New Name' } });
      fireEvent.click(screen.getByRole('button', { name: /Save Changes/i }));

      await waitFor(() => {
        expect(userService.updateProfile).toHaveBeenCalledWith(
          'user-1',
          expect.objectContaining({ name: 'Saved New Name' }),
        );
      });
      expect(eventSpy).not.toHaveBeenCalled();

      deferred.resolve({ success: true });

      await waitFor(() => {
        expect(eventSpy).toHaveBeenCalledTimes(1);
      });
      expect(eventSpy.mock.calls[0][0].detail).toEqual(
        expect.objectContaining({ name: 'Saved New Name' }),
      );
      await waitFor(() => {
        expect(screen.queryByRole('heading', { name: 'Edit Profile' })).not.toBeInTheDocument();
      });
    } finally {
      window.removeEventListener('profile-updated', eventSpy);
    }
  });

  it('rolls back optimistic photo override and does not dispatch profile-updated when upload fails', async () => {
    const deferred = createDeferred();
    userService.updateProfile.mockReturnValue(deferred.promise);
    const eventSpy = vi.fn();
    window.addEventListener('profile-updated', eventSpy);

    const originalFileReader = globalThis.FileReader;
    const originalImage = globalThis.Image;
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    });
    const toDataUrlSpy = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp;base64,NEWPHOTO');

    class MockFileReader {
      readAsDataURL() {
        this.onload?.({ target: { result: 'data:image/png;base64,RAW' } });
      }
    }

    class MockImage {
      width = 100;
      height = 100;
      set src(_value) {
        this.onload?.();
      }
    }

    globalThis.FileReader = MockFileReader;
    globalThis.Image = MockImage;

    try {
      const { container } = renderProfile();
      fireEvent.click(screen.getAllByTitle('Edit Profile')[0]);

      const fileInput = container.querySelector('input[type="file"]');
      const file = new File(['avatar'], 'avatar.png', { type: 'image/png' });
      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => {
        expect(userService.updateProfile).toHaveBeenCalledWith('user-1', {
          photoUrl: 'data:image/webp;base64,NEWPHOTO',
        });
      });

      const avatarImgs = screen.getAllByAltText('Original Name');
      expect(avatarImgs[0]).toHaveAttribute('src', 'data:image/webp;base64,NEWPHOTO');
      expect(eventSpy).not.toHaveBeenCalled();

      deferred.reject(new Error('Upload failed'));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Change Profile Picture' })).toBeEnabled();
      });

      expect(screen.getAllByAltText('Original Name')[0]).toHaveAttribute(
        'src',
        'https://example.com/original-avatar.png',
      );
      expect(eventSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.FileReader = originalFileReader;
      globalThis.Image = originalImage;
      getContextSpy.mockRestore();
      toDataUrlSpy.mockRestore();
      window.removeEventListener('profile-updated', eventSpy);
    }
  });

  it('preserves concurrent saved profile edits when an in-flight photo upload fails', async () => {
    const uploadDeferred = createDeferred();
    const saveDeferred = createDeferred();
    userService.updateProfile.mockImplementation((_uid, payload) => {
      if ('photoUrl' in payload) return uploadDeferred.promise;
      return saveDeferred.promise;
    });

    const originalFileReader = globalThis.FileReader;
    const originalImage = globalThis.Image;
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    });
    const toDataUrlSpy = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp;base64,NEWPHOTO');

    class MockFileReader {
      readAsDataURL() {
        this.onload?.({ target: { result: 'data:image/png;base64,RAW' } });
      }
    }

    class MockImage {
      width = 100;
      height = 100;
      set src(_value) {
        this.onload?.();
      }
    }

    globalThis.FileReader = MockFileReader;
    globalThis.Image = MockImage;

    try {
      const { container } = renderProfile();
      fireEvent.click(screen.getAllByTitle('Edit Profile')[0]);

      const fileInput = container.querySelector('input[type="file"]');
      const file = new File(['avatar'], 'avatar.png', { type: 'image/png' });
      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => {
        expect(userService.updateProfile).toHaveBeenCalledWith('user-1', {
          photoUrl: 'data:image/webp;base64,NEWPHOTO',
        });
      });

      const nameInput = screen.getByDisplayValue('Original Name');
      fireEvent.change(nameInput, { target: { value: 'Concurrent Saved Name' } });
      fireEvent.click(screen.getByRole('button', { name: /Save Changes/i }));

      await waitFor(() => {
        expect(userService.updateProfile).toHaveBeenCalledWith(
          'user-1',
          expect.objectContaining({ name: 'Concurrent Saved Name' }),
        );
      });

      saveDeferred.resolve({ success: true });
      await waitFor(() => {
        expect(screen.queryByRole('heading', { name: 'Edit Profile' })).not.toBeInTheDocument();
      });
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Concurrent Saved Name');

      uploadDeferred.reject(new Error('Upload failed'));

      await waitFor(() => {
        expect(screen.getByAltText('Concurrent Saved Name')).toHaveAttribute(
          'src',
          'https://example.com/original-avatar.png',
        );
      });
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Concurrent Saved Name');
    } finally {
      globalThis.FileReader = originalFileReader;
      globalThis.Image = originalImage;
      getContextSpy.mockRestore();
      toDataUrlSpy.mockRestore();
    }
  });

  it('preserves concurrent photo removal when an in-flight profile edit save fails', async () => {
    const saveDeferred = createDeferred();
    userService.updateProfile.mockImplementation((_uid, payload) => {
      if ('photoUrl' in payload) return Promise.resolve({ success: true });
      return saveDeferred.promise;
    });

    renderProfile();
    fireEvent.click(screen.getAllByTitle('Edit Profile')[0]);

    const nameInput = screen.getByDisplayValue('Original Name');
    fireEvent.change(nameInput, { target: { value: 'Failed Concurrent Name' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Failed Concurrent Name');
    });

    fireEvent.click(screen.getByRole('button', { name: /Remove Profile Picture/i }));

    await waitFor(() => {
      expect(userService.updateProfile).toHaveBeenCalledWith('user-1', { photoUrl: '' });
    });
    await waitFor(() => {
      expect(screen.getAllByAltText('Failed Concurrent Name')[0].getAttribute('src')).not.toBe(
        'https://example.com/original-avatar.png',
      );
    });

    saveDeferred.reject({ response: { data: { error: 'Save failed' } } });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Save failed');
    });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Original Name');
    expect(screen.getAllByAltText('Original Name')[0].getAttribute('src')).not.toBe(
      'https://example.com/original-avatar.png',
    );
  });
});
