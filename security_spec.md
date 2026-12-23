# HAXCHAT Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **PII Isolation**: User email addresses and notification preferences live strictly under `/users/{uid}/private/info` and are readable/writable only by `request.auth.uid == uid`. Public profiles under `/users/{uid}` and `/usernames/{usernameLowercase}` never store email addresses.
2. **Unique Usernames**: Case-insensitive username reservations live at `/usernames/{usernameLowercase}` and can only be created if the document does not already exist and `uid == request.auth.uid`.
3. **Email Verification Gate**: Protected social writes (messages, stories, calls, communities, reports) require `request.auth.token.email_verified == true`.
4. **Conversation Master Gate**: Direct conversations hold exactly 2 distinct UIDs (`participants.size() == 2`). Messages, typing indicators, and receipt states are strictly gated on membership in the parent conversation.
5. **Immutable Identity & Timestamps**: `uid`, `senderId`, `ownerUid`, `callerUid`, `authorUid`, and `createdAt` cannot be modified after creation. Server timestamps (`request.time`) are enforced on create/update.
6. **Community RBAC**: Only `owner`, `admin`, or `moderator` members can create channels or post inside `announcement` channels. Ordinary members cannot escalate their own role.
7. **Terminal Call State**: Once a call reaches `ended`, `rejected`, or `missed`, further status transitions are blocked.
8. **Protected Reports**: Reports under `/reports/{reportId}` are create-only for verified users with `status: "open"`; client reads/lists/updates/deletes are denied.

## 2. The "Dirty Dozen" Attack Payloads (All Must Yield PERMISSION_DENIED)
1. **Unauthenticated read of private profile**: `GET /users/alice/private/info` without auth.
2. **Cross-user PII peek**: Bob requests `GET /users/alice/private/info`.
3. **Username hijack**: Bob attempts `CREATE /usernames/alice` with `{ uid: "bob" }` while `/usernames/alice` exists.
4. **Unverified email spam**: Authenticated user with `email_verified: false` attempts `CREATE /conversations/a_b/messages/m1`.
5. **Shadow field privilege injection**: User creates `/users/bob` with extra ghost field `isAdmin: true`.
6. **Impersonated message sender**: Alice sends message to `alice_bob` with `senderId: "bob"`.
7. **Eavesdropping non-participant**: Eve attempts `LIST /conversations/alice_bob/messages`.
8. **Self-assigned community admin**: Member updates `/communities/c1/members/bob` changing `role: "member"` to `role: "owner"`.
9. **Announcement channel bypass**: Regular `member` posts to an `announcement` channel.
10. **Oversized ID poisoning**: Client creates `/stories/` with a 1500-char document ID.
11. **Terminal call resurrection**: Caller updates a call with `status: "ended"` back to `status: "accepted"`.
12. **Report snooping**: Authenticated user attempts `LIST /reports`.
