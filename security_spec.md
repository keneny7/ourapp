# Tmovies Firestore Security Specification

## 1. Data Invariants
1. A `UserProfile` at `/users/{userId}` can only be created or modified by the authenticated owner (`request.auth.uid == userId`), contains zero PII (no emails/phones), and enforces `pingPongWins >= 0`, `pingPongLosses >= 0`, and bounded `photoUrl` length.
2. A `UsernameClaim` at `/usernames/{username}` must match `^[a-z0-9_]{3,20}$`, can only be created once for an unclaimed username by the matching `uid == request.auth.uid`, and cannot be hijacked.
3. A `Friendship` at `/friendships/{pairId}` uses deterministic sorted pair key `uid1 + '_' + uid2` (`uid1 < uid2`), can only be read/listed by `uid1` or `uid2`, can only be created in `pending` state by `requesterUid == request.auth.uid`, and can only be accepted (`pending` -> `accepted`) by the non-requester participant.
4. A `PingPongMatch` at `/pingPongMatches/{matchId}` is immutable after creation (`update` and `delete` denied), can only be created by one of the two players (`player1Uid` or `player2Uid`), and requires `winnerUid` to be one of the two players.
5. A `TheaterRoom` at `/rooms/{roomCode}` restricts playback/search/browser updates to either room host or any member when `controlMode == 'shared'`, enforces `updatedBy == request.auth.uid` and `updatedAt == request.time`, and restricts screen-share takeover to room members starting/stopping their own stream.
6. A `WebRTCSignal` at `/rooms/{roomCode}/signals/{signalId}` and its `/candidates/{candidateId}` subcollection can only be created/read/updated by the two peers (`sharerUid`, `viewerUid`) who belong to the parent room.
7. A `VideoCall` participant (`peer_{uid}`) or signal (`call_{callerUid}_{calleeUid}`) document at `/rooms/{roomCode}/videoCall/{docId}` and its `/candidates/{candidateId}` subcollection restricts writes to verified room members and strictly confines signaling updates/deletes to the two participating peers (`callerUid`, `calleeUid`).

## 2. Adversarial Payloads (Dirty Dozen)
1. **Unauthenticated profile read**: Unauthenticated `get /users/abc` -> `PERMISSION_DENIED`.
2. **Profile spoofing**: User A creates `/users/userB` with `uid: "userB"` -> `PERMISSION_DENIED`.
3. **Shadow field on profile**: User A updates `/users/userA` adding `isAdmin: true` -> `PERMISSION_DENIED`.
4. **Username hijacking**: User A tries to overwrite `/usernames/taken_handle` owned by User B -> `PERMISSION_DENIED`.
5. **Invalid handle format**: User A creates `/usernames/Bad Handle!` -> `PERMISSION_DENIED`.
6. **Client timestamp forgery**: User A sets `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> `PERMISSION_DENIED`.
7. **Self-accepting own friend request**: Requester creates `/friendships/a_b` with `status: "accepted"` -> `PERMISSION_DENIED`.
8. **Requester force-accepting**: Requester updates `/friendships/a_b` to `status: "accepted"` -> `PERMISSION_DENIED`.
9. **Third-party friendship snoop**: User C reads or lists `/friendships/a_b` -> `PERMISSION_DENIED`.
10. **Immutable field tampering**: User A updates `uid1` or `createdAt` on `/friendships/a_b` -> `PERMISSION_DENIED`.
11. **Fake match winner**: User C creates `/pingPongMatches/m1` between A and B -> `PERMISSION_DENIED`.
12. **Match tampering**: Player 1 updates `player1Score` on an existing `/pingPongMatches/m1` -> `PERMISSION_DENIED`.
13. **WebRTC signal hijack**: Non-participant User C reads or overwrites SDP answer on `/rooms/TM1234/signals/a_b_1` -> `PERMISSION_DENIED`.
14. **Video call spoofing**: User C tries to create `/rooms/TM1234/videoCall/peer_userA` or overwrite `/rooms/TM1234/videoCall/call_userA_userB` -> `PERMISSION_DENIED`.
