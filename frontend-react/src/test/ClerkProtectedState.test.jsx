import { useSyncExternalStore } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignedIn } from '@clerk/react';
import { Outlet, useLocation } from 'react-router-dom';
import App, { INTRO_SEEN_KEY } from '../App';
import { AuthProvider, useAuth } from '../context/AuthContext';
import api from '../config/api';
import { queryClient } from '../config/queryClient';

const mockClerkState = vi.hoisted(() => {
  const listeners = new Set();
  const state = {
    isLoaded: true,
    isSignedIn: true,
    getToken: vi.fn(async () => 'mock-token'),
    signOut: vi.fn(async () => {}),
    user: {
      id: 'clerk_user_1',
      fullName: 'Alice Example',
      primaryEmailAddress: { emailAddress: 'alice@example.com' },
      imageUrl: '',
    },
    openSignIn: vi.fn(),
    openSignUp: vi.fn(),
    redirectToSignIn: vi.fn(),
    redirectToSignUp: vi.fn(),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setSignedIn(value) {
      state.isSignedIn = value;
      listeners.forEach((listener) => listener());
    },
  };
  return state;
});

vi.mock('@clerk/react', () => ({
  SignedIn: ({ children }) => <>{children}</>,
  AuthenticateWithRedirectCallback: () => <div>SSO Callback</div>,
  useAuth: () => {
    const isSignedIn = useSyncExternalStore(
      mockClerkState.subscribe,
      () => mockClerkState.isSignedIn,
    );
    return {
      isLoaded: mockClerkState.isLoaded,
      isSignedIn,
      getToken: mockClerkState.getToken,
      signOut: mockClerkState.signOut,
    };
  },
  useUser: () => {
    const isSignedIn = useSyncExternalStore(
      mockClerkState.subscribe,
      () => mockClerkState.isSignedIn,
    );
    return {
      isLoaded: mockClerkState.isLoaded,
      user: isSignedIn ? mockClerkState.user : null,
    };
  },
  useClerk: () => ({
    openSignIn: mockClerkState.openSignIn,
    openSignUp: mockClerkState.openSignUp,
    redirectToSignIn: mockClerkState.redirectToSignIn,
    redirectToSignUp: mockClerkState.redirectToSignUp,
  }),
}));

vi.mock('../config/api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
  },
  setClerkTokenProvider: vi.fn(),
}));

vi.mock('../components/Layout', () => ({
  default: () => (
    <div>
      <span>Protected layout</span>
      <Outlet />
    </div>
  ),
}));

vi.mock('../components/Onboarding', () => ({
  default: () => null,
}));

vi.mock('../components/ThemeToggle', () => ({
  StarsBackground: () => null,
}));

vi.mock('../context/NotificationContext', () => ({
  NotificationProvider: ({ children }) => <>{children}</>,
}));

vi.mock('../pages/Home', () => ({
  default: () => <div>Home page</div>,
}));

vi.mock('../pages/SignUp', () => ({
  default: function MockSignUp() {
    const location = useLocation();
    return <div>{`Signup page ${location.search}`}</div>;
  },
}));

vi.mock('../pages/Login', () => ({
  default: () => <div>Login page</div>,
}));

const registeredUser = {
  id: 'db-user-1',
  uid: 'clerk_user_1',
  clerkUserId: 'clerk_user_1',
  name: 'Alice Example',
  email: 'alice@example.com',
  profileComplete: true,
  currentStreak: 4,
};

const AuthProbe = () => {
  const { isRegistered, needsOnboarding, profileError, isCheckingProfile } = useAuth();
  return (
    <div
      data-testid="auth-probe"
      data-registered={String(isRegistered)}
      data-onboarding={String(needsOnboarding)}
      data-checking={String(isCheckingProfile)}
      data-error={profileError || ''}
    />
  );
};

const renderAppAt = (path) => {
  window.history.pushState({}, '', path);
  return render(
    <AuthProvider>
      <AuthProbe />
      <App />
    </AuthProvider>,
  );
};

describe('Clerk signed-in state', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    localStorage.clear();
    localStorage.setItem(INTRO_SEEN_KEY, 'true');
    mockClerkState.isLoaded = true;
    mockClerkState.isSignedIn = true;
    mockClerkState.signOut.mockResolvedValue(undefined);
    api.post.mockResolvedValue({
      data: { success: true, data: { currentStreak: 4, alreadyCheckedIn: true } },
    });
  });

  it('renders authenticated content inside SignedIn', () => {
    render(
      <SignedIn>
        <span>Authenticated dashboard</span>
      </SignedIn>,
    );
    expect(screen.getByText('Authenticated dashboard')).toBeInTheDocument();
  });

  it('shows a retryable error state instead of redirecting to /signup on /auth/me 500 error', async () => {
    const user = userEvent.setup();
    api.get.mockRejectedValueOnce({
      response: { status: 500, data: { error: 'Server temporarily unavailable' } },
      message: 'Request failed with status code 500',
    });

    renderAppAt('/');

    const alert = await screen.findByRole('alert');
    expect(alert).toBeInTheDocument();
    expect(screen.queryByText(/Signup page/)).not.toBeInTheDocument();
    expect(window.location.pathname + window.location.search).toBe('/');
    expect(screen.getByTestId('auth-probe')).toHaveAttribute('data-onboarding', 'false');
    expect(screen.getByTestId('auth-probe')).toHaveAttribute('data-registered', 'false');
    expect(screen.getByTestId('auth-probe')).toHaveAttribute(
      'data-error',
      'Server temporarily unavailable',
    );

    api.get.mockResolvedValueOnce({
      data: { success: true, registered: true, needsOnboarding: false, user: registeredUser },
    });

    await user.click(screen.getByRole('button', { name: /retry/i }));

    expect(await screen.findByText('Home page')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('auth-probe')).toHaveAttribute('data-registered', 'true');
    expect(screen.getByTestId('auth-probe')).toHaveAttribute('data-error', '');
  });

  it('shows a retryable error state instead of redirecting to /signup on /auth/me network error', async () => {
    api.get.mockRejectedValueOnce(new Error('Network Error'));

    renderAppAt('/');

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(/Signup page/)).not.toBeInTheDocument();
    expect(window.location.pathname + window.location.search).toBe('/');
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });

  it('shows a retryable error state instead of redirecting to /signup on /auth/me timeout', async () => {
    const timeoutErr = Object.assign(new Error('timeout of 60000ms exceeded'), {
      code: 'ECONNABORTED',
    });
    api.get.mockRejectedValueOnce(timeoutErr);

    renderAppAt('/');

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(/Signup page/)).not.toBeInTheDocument();
    expect(window.location.pathname + window.location.search).toBe('/');
  });

  it('does not redirect to /signup when /auth/me returns an unexpected 200 payload without registered: false', async () => {
    api.get.mockResolvedValueOnce({ data: {} });

    renderAppAt('/');

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(/Signup page/)).not.toBeInTheDocument();
    expect(screen.getByTestId('auth-probe')).toHaveAttribute('data-onboarding', 'false');
  });

  it('does not redirect signed-in users on /login to /signup when /auth/me returns 503', async () => {
    api.get.mockRejectedValueOnce({
      response: { status: 503, data: { error: 'Service Unavailable' } },
      message: 'Request failed with status code 503',
    });

    renderAppAt('/login');

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(/Signup page/)).not.toBeInTheDocument();
    expect(window.location.pathname + window.location.search).toBe('/login');
  });

  it('redirects genuinely unregistered users (200 registered: false) to /signup?reason=no_profile', async () => {
    api.get.mockResolvedValueOnce({
      data: { success: true, registered: false, needsOnboarding: true, user: null },
    });

    renderAppAt('/');

    expect(await screen.findByText('Signup page ?reason=no_profile')).toBeInTheDocument();
    expect(screen.getByTestId('auth-probe')).toHaveAttribute('data-onboarding', 'true');
  });

  it('redirects users to /signup?reason=no_profile when /auth/me returns 404', async () => {
    api.get.mockRejectedValueOnce({
      response: { status: 404, data: { error: 'User not found' } },
      message: 'Request failed with status code 404',
    });

    renderAppAt('/');

    expect(await screen.findByText('Signup page ?reason=no_profile')).toBeInTheDocument();
    expect(screen.getByTestId('auth-probe')).toHaveAttribute('data-onboarding', 'true');
  });

  it('clears profileError and redirects to /login when signing out from the error screen', async () => {
    const user = userEvent.setup();
    api.get.mockRejectedValueOnce({
      response: { status: 500, data: { error: 'Temporary failure' } },
      message: 'Request failed with status code 500',
    });
    mockClerkState.signOut.mockImplementationOnce(async () => {
      mockClerkState.setSignedIn(false);
    });

    renderAppAt('/');

    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: /sign out/i }));

    expect(await screen.findByText('Login page')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/login');
    expect(mockClerkState.signOut).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('auth-probe')).toHaveAttribute('data-error', '');
  });

  it('keeps the user on a recoverable error screen instead of a spinner when signOut rejects', async () => {
    const user = userEvent.setup();
    api.get.mockRejectedValueOnce({
      response: { status: 500, data: { error: 'Temporary failure' } },
      message: 'Request failed with status code 500',
    });
    mockClerkState.signOut.mockRejectedValueOnce(new Error('Sign out failed'));

    renderAppAt('/');

    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: /sign out/i }));

    await waitFor(() => {
      expect(mockClerkState.signOut).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign out/i })).toBeInTheDocument();
    expect(screen.queryByText('Loading...')).not.toBeInTheDocument();
    expect(screen.getByTestId('auth-probe')).toHaveAttribute('data-checking', 'false');
    expect(screen.getByTestId('auth-probe')).toHaveAttribute('data-error', 'Temporary failure');

    api.get.mockResolvedValueOnce({
      data: { success: true, registered: true, needsOnboarding: false, user: registeredUser },
    });
    await user.click(screen.getByRole('button', { name: /retry/i }));
    expect(await screen.findByText('Home page')).toBeInTheDocument();
  });

  it('only invalidates streak when auto check-in reports alreadyCheckedIn: true', async () => {
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    api.get.mockResolvedValueOnce({
      data: { success: true, registered: true, needsOnboarding: false, user: registeredUser },
    });
    api.post.mockResolvedValueOnce({
      data: { success: true, data: { currentStreak: 4, alreadyCheckedIn: true } },
    });

    renderAppAt('/');

    expect(await screen.findByText('Home page')).toBeInTheDocument();
    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/streak/checkin');
      expect(invalidateSpy).toHaveBeenCalled();
    });

    const invalidatedRoots = invalidateSpy.mock.calls.map(([arg]) => arg?.queryKey?.[0]);
    expect(invalidatedRoots).toEqual(['streak']);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['streak', 'clerk_user_1'] });
    expect(invalidatedRoots).not.toContain('profile');
    expect(invalidatedRoots).not.toContain('badges');
    expect(invalidatedRoots).not.toContain('tokens');
    expect(invalidatedRoots).not.toContain('dashboard');
  });

  it('invalidates streak, badges, tokens, and profile (but not dashboard) when alreadyCheckedIn is false', async () => {
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    api.get.mockResolvedValueOnce({
      data: { success: true, registered: true, needsOnboarding: false, user: registeredUser },
    });
    api.post.mockResolvedValueOnce({
      data: { success: true, data: { currentStreak: 5, alreadyCheckedIn: false } },
    });

    renderAppAt('/');

    expect(await screen.findByText('Home page')).toBeInTheDocument();
    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/streak/checkin');
      expect(invalidateSpy).toHaveBeenCalled();
    });

    const invalidatedKeys = invalidateSpy.mock.calls.map(([arg]) => arg?.queryKey);
    expect(invalidatedKeys).toContainEqual(['streak', 'clerk_user_1']);
    expect(invalidatedKeys).toContainEqual(['badges', 'clerk_user_1']);
    expect(invalidatedKeys).toContainEqual(['tokens', 'clerk_user_1']);
    expect(invalidatedKeys).toContainEqual(['profile', 'clerk_user_1']);
    expect(invalidatedKeys.map((key) => key?.[0])).not.toContain('dashboard');
  });
});
