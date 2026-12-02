import { useCallback, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  increment,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import type {
  FriendEntry,
  FriendshipDoc,
  PongThemeId,
  RoomPrivacy,
  UserProfile,
} from '../types/tmovies';

export function sanitizeUsername(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 20);
}

export function extractFirestoreErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    try {
      const parsed = JSON.parse(err.message) as { error?: string; operationType?: string; path?: string };
      if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
        return parsed.error;
      }
    } catch {
      // Not JSON-encoded FirestoreErrorInfo; use raw message
    }
    return err.message || 'Unexpected Firestore error.';
  }
  return typeof err === 'string' && err.trim() ? err : 'Unexpected Firestore error.';
}

export function useTmoviesAuthAndFriends() {
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [friends, setFriends] = useState<FriendEntry[]>([]);
  const [authError, setAuthError] = useState<string | null>(null);

  // Listen to Firebase Auth
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
      if (!user) {
        setProfile(null);
        setProfileLoaded(true);
        setFriends([]);
      } else {
        setProfileLoaded(false);
      }
    });
    return unsub;
  }, []);

  // Listen to authenticated user's profile doc
  useEffect(() => {
    if (!authReady || !authUser) return;
    const path = `users/${authUser.uid}`;
    const unsub = onSnapshot(
      doc(db, 'users', authUser.uid),
      (snap) => {
        if (snap.exists()) {
          setProfile(snap.data() as UserProfile);
        } else {
          setProfile(null);
        }
        setProfileLoaded(true);
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, path);
      }
    );
    return unsub;
  }, [authReady, authUser]);

  // Listen to permanent friendships and pending requests (both uid1 and uid2 sides)
  useEffect(() => {
    if (!authReady || !authUser || !profile) {
      setFriends([]);
      return;
    }

    const uid = authUser.uid;
    const side1Map = new Map<string, FriendshipDoc>();
    const side2Map = new Map<string, FriendshipDoc>();

    const rebuildFriends = async () => {
      const merged = new Map<string, FriendshipDoc>();
      side1Map.forEach((v, k) => merged.set(k, v));
      side2Map.forEach((v, k) => merged.set(k, v));

      const entries: FriendEntry[] = [];
      for (const f of merged.values()) {
        const friendUid = f.uid1 === uid ? f.uid2 : f.uid1;
        try {
          const snap = await getDoc(doc(db, 'users', friendUid));
          if (snap.exists()) {
            entries.push({
              friendshipId: f.id,
              status: f.status,
              isIncomingRequest: f.status === 'pending' && f.requesterUid !== uid,
              profile: snap.data() as UserProfile,
            });
          }
        } catch (err) {
          console.error(`Failed to load friend profile users/${friendUid}:`, err);
        }
      }

      entries.sort((a, b) => {
        if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
        return a.profile.displayName.localeCompare(b.profile.displayName);
      });
      setFriends(entries);
    };

    const q1 = query(collection(db, 'friendships'), where('uid1', '==', uid));
    const q2 = query(collection(db, 'friendships'), where('uid2', '==', uid));

    const unsub1 = onSnapshot(
      q1,
      (snap) => {
        side1Map.clear();
        snap.docs.forEach((d) => {
          side1Map.set(d.id, { ...(d.data() as Omit<FriendshipDoc, 'id'>), id: d.id });
        });
        void rebuildFriends();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'friendships');
      }
    );

    const unsub2 = onSnapshot(
      q2,
      (snap) => {
        side2Map.clear();
        snap.docs.forEach((d) => {
          side2Map.set(d.id, { ...(d.data() as Omit<FriendshipDoc, 'id'>), id: d.id });
        });
        void rebuildFriends();
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'friendships');
      }
    );

    return () => {
      unsub1();
      unsub2();
    };
  }, [authReady, authUser, profile]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setAuthError(msg);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
  }, []);

  const completeOnboarding = useCallback(
    async (input: {
      displayName: string;
      username: string;
      photoUrl: string;
      avatarColor: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!authUser) return { ok: false, error: 'Not signed in.' };
      const cleanHandle = sanitizeUsername(input.username);
      const cleanDisplay = input.displayName.trim().slice(0, 40);

      if (cleanHandle.length < 3) {
        return { ok: false, error: 'Username must be at least 3 letters, numbers, or underscores.' };
      }
      if (!cleanDisplay) {
        return { ok: false, error: 'Display name is required.' };
      }

      try {
        const usernameRef = doc(db, 'usernames', cleanHandle);
        const existingClaim = await getDoc(usernameRef);
        if (existingClaim.exists() && existingClaim.data()?.uid !== authUser.uid) {
          return { ok: false, error: `@${cleanHandle} is already taken.` };
        }

        const batch = writeBatch(db);
        batch.set(usernameRef, {
          uid: authUser.uid,
          username: cleanHandle,
          createdAt: serverTimestamp(),
        });

        batch.set(doc(db, 'users', authUser.uid), {
          uid: authUser.uid,
          username: cleanHandle,
          displayName: cleanDisplay,
          photoUrl: input.photoUrl.slice(0, 240000),
          avatarColor: input.avatarColor,
          roomPrivacy: 'ask',
          pingPongWins: 0,
          pingPongLosses: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await batch.commit();
        return { ok: true };
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${authUser.uid}`);
      }
    },
    [authUser]
  );

  const updateProfile = useCallback(
    async (patch: {
      displayName?: string;
      username?: string;
      photoUrl?: string;
      avatarColor?: string;
      roomPrivacy?: RoomPrivacy;
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!authUser || !profile) return { ok: false, error: 'Profile not loaded.' };

      const nextDisplay = (patch.displayName ?? profile.displayName).trim().slice(0, 40);
      const nextHandle = sanitizeUsername(patch.username ?? profile.username);
      const nextPhoto = (patch.photoUrl ?? profile.photoUrl).slice(0, 240000);
      const nextColor = patch.avatarColor ?? profile.avatarColor;
      const nextPrivacy = patch.roomPrivacy ?? profile.roomPrivacy;

      if (nextHandle.length < 3) {
        return { ok: false, error: 'Username must be at least 3 characters.' };
      }
      if (!nextDisplay) {
        return { ok: false, error: 'Display name cannot be empty.' };
      }

      try {
        const batch = writeBatch(db);
        if (nextHandle !== profile.username) {
          const newClaimRef = doc(db, 'usernames', nextHandle);
          const snap = await getDoc(newClaimRef);
          if (snap.exists() && snap.data()?.uid !== authUser.uid) {
            return { ok: false, error: `@${nextHandle} is already taken.` };
          }
          batch.delete(doc(db, 'usernames', profile.username));
          batch.set(newClaimRef, {
            uid: authUser.uid,
            username: nextHandle,
            createdAt: serverTimestamp(),
          });
        }

        batch.update(doc(db, 'users', authUser.uid), {
          displayName: nextDisplay,
          username: nextHandle,
          photoUrl: nextPhoto,
          avatarColor: nextColor,
          roomPrivacy: nextPrivacy,
          updatedAt: serverTimestamp(),
        });

        await batch.commit();
        return { ok: true };
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${authUser.uid}`);
      }
    },
    [authUser, profile]
  );

  const searchByUsername = useCallback(
    async (rawQuery: string): Promise<{ user: UserProfile | null; error?: string }> => {
      if (!authUser) return { user: null, error: 'Sign in required.' };
      const clean = sanitizeUsername(rawQuery);
      if (clean.length < 3) {
        return { user: null, error: 'Enter at least 3 characters of their @username.' };
      }
      try {
        const claimSnap = await getDoc(doc(db, 'usernames', clean));
        if (!claimSnap.exists()) {
          return { user: null, error: `User @${clean} not found` };
        }
        const targetUid = claimSnap.data()?.uid as string;
        if (targetUid === authUser.uid) {
          return { user: null, error: 'That is your own @username.' };
        }
        const userSnap = await getDoc(doc(db, 'users', targetUid));
        if (!userSnap.exists()) {
          return { user: null, error: `User @${clean} not found` };
        }
        return { user: userSnap.data() as UserProfile };
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `usernames/${clean}`);
      }
    },
    [authUser]
  );

  const sendFriendRequest = useCallback(
    async (targetUid: string): Promise<{ ok: boolean; error?: string }> => {
      if (!authUser) return { ok: false, error: 'Sign in required.' };
      if (targetUid === authUser.uid) return { ok: false, error: 'Cannot add yourself.' };
      const [uid1, uid2] =
        authUser.uid < targetUid ? [authUser.uid, targetUid] : [targetUid, authUser.uid];
      const pairId = `${uid1}_${uid2}`;
      const ref = doc(db, 'friendships', pairId);

      try {
        const existing = await getDoc(ref);
        if (existing.exists()) {
          const st = existing.data()?.status;
          return {
            ok: false,
            error:
              st === 'accepted'
                ? 'Already friends!'
                : 'Friend request already pending.',
          };
        }

        await setDoc(ref, {
          uid1,
          uid2,
          requesterUid: authUser.uid,
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return { ok: true };
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `friendships/${pairId}`);
      }
    },
    [authUser]
  );

  const acceptFriendRequest = useCallback(async (pairId: string) => {
    try {
      await updateDoc(doc(db, 'friendships', pairId), {
        status: 'accepted',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `friendships/${pairId}`);
    }
  }, []);

  const declineOrRemoveFriend = useCallback(async (pairId: string) => {
    try {
      await deleteDoc(doc(db, 'friendships', pairId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `friendships/${pairId}`);
    }
  }, []);

  const recordPingPongResult = useCallback(
    async (input: {
      matchId: string;
      player1Uid: string;
      player2Uid: string;
      winnerUid: string;
      player1Score: number;
      player2Score: number;
      theme: PongThemeId;
      isPracticeBot: boolean;
    }) => {
      if (!authUser) return;
      const didIWin = input.winnerUid === authUser.uid;
      try {
        await updateDoc(doc(db, 'users', authUser.uid), {
          ...(didIWin ? { pingPongWins: increment(1) } : { pingPongLosses: increment(1) }),
          updatedAt: serverTimestamp(),
        });

        // Record immutable match document for 1v1 human matches (only player1 writes to avoid duplicate docs)
        if (!input.isPracticeBot && input.player1Uid === authUser.uid) {
          const safeId = input.matchId.replace(/[^a-zA-Z0-9_-]/g, '_');
          await setDoc(doc(db, 'pingPongMatches', safeId), {
            player1Uid: input.player1Uid,
            player2Uid: input.player2Uid,
            winnerUid: input.winnerUid,
            player1Score: input.player1Score,
            player2Score: input.player2Score,
            theme: input.theme,
            createdAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${authUser.uid}`);
      }
    },
    [authUser]
  );

  return {
    authReady,
    authUser,
    profile,
    profileLoaded,
    friends,
    authError,
    signInWithGoogle,
    signOutUser,
    completeOnboarding,
    updateProfile,
    searchByUsername,
    sendFriendRequest,
    acceptFriendRequest,
    declineOrRemoveFriend,
    recordPingPongResult,
  };
}
