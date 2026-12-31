import { createContext, useContext, useEffect, useMemo, useCallback, useRef, useState } from 'react';
import { useAuth as useClerkAuth, useClerk, useUser } from '@clerk/react';
import api, { setClerkTokenProvider } from '../config/api';
import { queryClient, seedUserProfileCache } from '../config/queryClient';
import { queryKeys } from '../hooks/queryKeys';
import { clearCache } from '../utils/cache';
import { getIstDateKey, msUntilNextIstMidnight } from '../utils/istDate';

const AuthContext = createContext({});

// This context intentionally exports its hook alongside the provider for the app's legacy API.
// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext);

export const AuthProvider = ({ children }) => {
  const { isLoaded: isAuthLoaded, isSignedIn, getToken, signOut } = useClerkAuth();
  const { user, isLoaded: isUserLoaded } = useUser();
  const clerk = useClerk();

  const isLoaded = isAuthLoaded && isUserLoaded;

  const [userProfile, setUserProfile] = useState(null);
  const [isCheckingProfile, setIsCheckingProfile] = useState(false);
  const [isRegistered, setIsRegistered] = useState(false);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [profileError, setProfileError] = useState(null);
  const [istDayKey, setIstDayKey] = useState(() => getIstDateKey());
  const profileRequestIdRef = useRef(0);

  const acceptRegisteredProfile = useCallback((profile) => {
    if (!profile) return false;
    setUserProfile(profile);
    setIsRegistered(true);
    setNeedsOnboarding(false);
    setProfileError(null);
    seedUserProfileCache(profile);
    return true;
  }, []);

  useEffect(() => {
    if (isAuthLoaded) {
      setClerkTokenProvider(getToken);
    }
  }, [getToken, isAuthLoaded]);

  const refreshProfile = useCallback(async () => {
    const requestId = ++profileRequestIdRef.current;

    if (!isSignedIn) {
      setUserProfile(null);
      setIsRegistered(false);
      setNeedsOnboarding(false);
      setProfileError(null);
      setIsCheckingProfile(false);
      return { success: false, registered: false, needsOnboarding: false, user: null };
    }

    setIsCheckingProfile(true);
    setProfileError(null);
    try {
      const res = await api.get('/auth/me');
      if (requestId !== profileRequestIdRef.current) {
        return { success: false, registered: false, needsOnboarding: false, user: null };
      }

      const data = res.data;
      if (data?.registered && data?.user) {
        acceptRegisteredProfile(data.user);
        return { success: true, registered: true, needsOnboarding: false, user: data.user };
      }

      if (data?.registered === false) {
        setUserProfile(null);
        setIsRegistered(false);
        setNeedsOnboarding(true);
        setProfileError(null);
        return {
          success: true,
          registered: false,
          needsOnboarding: true,
          user: null,
          message: data?.message || 'Profile not completed',
        };
      }

      const message = data?.message || 'Unable to verify profile status. Please try again.';
      setUserProfile(null);
      setIsRegistered(false);
      setNeedsOnboarding(false);
      setProfileError(message);
      return {
        success: false,
        registered: false,
        needsOnboarding: false,
        user: null,
        error: message,
      };
    } catch (err) {
      if (requestId !== profileRequestIdRef.current) {
        return { success: false, registered: false, needsOnboarding: false, user: null };
      }

      console.error('Failed to verify profile status:', err);
      const status = err?.response?.status;
      const message =
        err?.response?.data?.error ||
        err?.response?.data?.message ||
        err?.message ||
        'Profile status check failed';

      if (status === 404) {
        setUserProfile(null);
        setIsRegistered(false);
        setNeedsOnboarding(true);
        setProfileError(null);
        return {
          success: false,
          registered: false,
          needsOnboarding: true,
          user: null,
          error: message,
        };
      }

      setUserProfile(null);
      setIsRegistered(false);
      setNeedsOnboarding(false);
      setProfileError(message);
      return {
        success: false,
        registered: false,
        needsOnboarding: false,
        user: null,
        error: message,
      };
    } finally {
      if (requestId === profileRequestIdRef.current) {
        setIsCheckingProfile(false);
      }
    }
  }, [acceptRegisteredProfile, isSignedIn]);

  useEffect(() => {
    if (!isLoaded) return;
    let isCancelled = false;

    if (isSignedIn) {
      queueMicrotask(() => {
        if (!isCancelled) {
          refreshProfile();
        }
      });
    } else {
      profileRequestIdRef.current += 1;
      queueMicrotask(() => {
        if (!isCancelled) {
          setUserProfile(null);
          setIsRegistered(false);
          setNeedsOnboarding(false);
          setProfileError(null);
          setIsCheckingProfile(false);
        }
      });
    }

    return () => {
      isCancelled = true;
    };
  }, [isLoaded, isSignedIn, refreshProfile]);

  const currentUser = useMemo(() => {
    if (!user) return null;
    const base = {
      ...user,
      uid: user.id,
      id: user.id,
      email: user.primaryEmailAddress?.emailAddress || '',
      name: user.fullName || user.username || '',
      photoURL: user.imageUrl,
    };

    if (userProfile) {
      return {
        ...base,
        ...userProfile,
        uid: userProfile.uid || userProfile.id || user.id,
        id: userProfile.id || userProfile.uid || user.id,
        photoURL: userProfile.photoUrl || base.photoURL,
        email: userProfile.email || base.email,
        name: userProfile.name || base.name,
      };
    }

    return base;
  }, [user, userProfile]);

  useEffect(() => {
    const syncIstDay = () => {
      const nextKey = getIstDateKey();
      setIstDayKey((prev) => (prev === nextKey ? prev : nextKey));
    };

    const delayMs = msUntilNextIstMidnight() + 500;
    const timerId = window.setTimeout(syncIstDay, delayMs);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncIstDay();
      }
    };

    window.addEventListener('focus', syncIstDay);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearTimeout(timerId);
      window.removeEventListener('focus', syncIstDay);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [istDayKey]);

  useEffect(() => {
    if (!isSignedIn || !isRegistered || needsOnboarding) return;
    const uid = currentUser?.uid || currentUser?.id;
    if (!uid) return;

    const todayStr = getIstDateKey();
    const storageKey = `mindcraft_checkin_${uid}_${todayStr}`;

    if (localStorage.getItem(storageKey)) return;

    let isMounted = true;
    api.post('/streak/checkin')
      .then((res) => {
        if (!isMounted) return;
        localStorage.setItem(storageKey, 'true');
        const checkInData = res.data?.data;
        const isNewCheckIn = checkInData?.alreadyCheckedIn === false;

        queryClient.invalidateQueries({ queryKey: queryKeys.streak(uid) });
        if (isNewCheckIn) {
          queryClient.invalidateQueries({ queryKey: queryKeys.badges(uid) });
          queryClient.invalidateQueries({ queryKey: queryKeys.tokens(uid) });
          queryClient.invalidateQueries({ queryKey: queryKeys.profile(uid) });
        }

        const updatedStreak = checkInData?.currentStreak;
        if (typeof updatedStreak === 'number') {
          setUserProfile((prev) => (prev ? { ...prev, currentStreak: updatedStreak } : prev));
        }
      })
      .catch((err) => {
        console.warn('Auto streak check-in skipped/failed:', err?.message);
      });

    return () => {
      isMounted = false;
    };
  }, [isSignedIn, isRegistered, needsOnboarding, currentUser?.uid, currentUser?.id, istDayKey]);

  // Safe fallback auth methods delegating to Clerk's modal or navigation API
  const loginWithGoogle = useCallback(async () => {
    if (clerk?.openSignIn) {
      clerk.openSignIn({});
      return null;
    }
    if (clerk?.redirectToSignIn) {
      await clerk.redirectToSignIn({ redirectUrl: '/' });
      return null;
    }
    return null;
  }, [clerk]);

  const loginWithEmail = useCallback(async () => {
    if (clerk?.openSignIn) {
      clerk.openSignIn({});
      return null;
    }
    if (clerk?.redirectToSignIn) {
      await clerk.redirectToSignIn({ redirectUrl: '/' });
      return null;
    }
    return null;
  }, [clerk]);

  const registerWithEmail = useCallback(async () => {
    if (clerk?.openSignUp) {
      clerk.openSignUp({});
      return null;
    }
    if (clerk?.redirectToSignUp) {
      await clerk.redirectToSignUp({ redirectUrl: '/signup' });
      return null;
    }
    return null;
  }, [clerk]);

  const logout = useCallback(async () => {
    const logoutRequestId = ++profileRequestIdRef.current;
    try {
      await signOut();
      clearCache();
      queryClient.clear();
      if (logoutRequestId === profileRequestIdRef.current) {
        setUserProfile(null);
        setIsRegistered(false);
        setNeedsOnboarding(false);
        setProfileError(null);
        setIsCheckingProfile(false);
      }
    } catch (err) {
      console.error('Failed to sign out:', err);
      if (logoutRequestId === profileRequestIdRef.current) {
        setIsCheckingProfile(false);
        setProfileError((prev) => prev || err?.message || 'Failed to sign out. Please try again.');
      }
    }
  }, [signOut]);

  const isProfileCheckPending =
    isLoaded && Boolean(isSignedIn) && !isRegistered && !needsOnboarding && !profileError;
  const effectiveIsCheckingProfile = isCheckingProfile || isProfileCheckPending;

  const value = useMemo(() => ({
    currentUser,
    userProfile,
    isLoaded,
    isSignedIn: Boolean(isSignedIn),
    isCheckingProfile: effectiveIsCheckingProfile,
    isRegistered,
    needsOnboarding,
    profileError,
    refreshProfile,
    acceptRegisteredProfile,
    clerk,
    getToken,
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    logout,
  }), [
    currentUser,
    userProfile,
    isLoaded,
    isSignedIn,
    effectiveIsCheckingProfile,
    isRegistered,
    needsOnboarding,
    profileError,
    refreshProfile,
    acceptRegisteredProfile,
    clerk,
    getToken,
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    logout,
  ]);

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};
