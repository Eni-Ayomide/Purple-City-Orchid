# Purple City Orchid API (v1)

Backend API for the Purple City Orchid campus dating app. This document describes what exists today.

- Base URL (local only for now, nothing is deployed): `http://localhost:5000`
- All app routes live under `/api/v1`
- Requests and responses are JSON. Dates are ISO 8601 strings, ids are strings.
- Health check: `GET /health` (no login needed)

## 1. Authentication

Every `/api/v1` route except `GET /api/v1/` needs a Firebase ID token:

    Authorization: Bearer <firebase-id-token>

On the frontend, sign the user in with the Firebase JS SDK and call `user.getIdToken()` to get the token. Tokens expire, so fetch a fresh one before requests.

New-user flow:

1. User signs in with Firebase.
2. Call `POST /api/v1/auth/sync` once after sign-in. This creates the app account. Until then every other route returns 404 `USER_NOT_PROVISIONED`.
3. `PUT /api/v1/me/profile` to create the profile.
4. Upload photos (see section 4, not usable yet).
5. `GET /api/v1/discovery` to browse, `POST /api/v1/swipes` to like or pass, `GET /api/v1/me/matches` to see matches.

Note: the real Firebase project is not configured on the backend yet, so real sign-in does not work yet. Build against this document and mock data until that is done.

## 2. Conventions

Success responses wrap the payload in `data`:

    { "data": { ... } }

Error responses look like this (branch on `error.code`, it is stable; `message` is for humans):

    {
      "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [ ... ] },
      "requestId": 1
    }

`details` is only present for validation errors, as a list of `{ path, message, code }`.

Errors that can happen on any route:

| Status | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Body or query did not pass validation. Unknown fields are rejected too. |
| 400 | `INVALID_JSON` | Body was not valid JSON. |
| 401 | `UNAUTHENTICATED` | Missing, malformed, invalid or expired token. |
| 404 | `USER_NOT_PROVISIONED` | Signed in with Firebase but `POST /auth/sync` was not called yet. |
| 413 | `PAYLOAD_TOO_LARGE` | Body larger than 100 KB. |
| 429 | (none) | Rate limit: 200 requests per 15 minutes per IP. Body is not in the standard error format. |
| 500 | `INTERNAL_SERVER_ERROR` | Unexpected server error. |
| 503 | `AUTH_PROVIDER_UNAVAILABLE` | Firebase verification is unavailable or not configured. |

CORS: the browser origin of the frontend must be listed in the backend's `FRONTEND_ORIGINS` setting (exact origin, for example `http://localhost:5173`, no trailing slash). Otherwise browser requests are blocked. Allowed methods: GET, POST, PUT, PATCH, DELETE, OPTIONS. Allowed headers: `Content-Type`, `Authorization`.

## 3. Account and profile

### POST /api/v1/auth/sync
Creates or updates the app account from the Firebase identity. No body.
200: `{ "data": { "user": { "id", "email", "emailVerified", "createdAt", "updatedAt" } } }`

### GET /api/v1/me
Current account. 200: same shape as above. 404 `USER_NOT_PROVISIONED`.

### GET /api/v1/me/profile
The caller's own profile. 200:

    { "data": { "profile": {
      "id", "userId", "displayName", "dateOfBirth", "bio", "gender",
      "university", "interests", "createdAt", "updatedAt"
    } } }

`dateOfBirth` is only ever returned to its owner. 404 `PROFILE_NOT_FOUND` if no profile yet.

### PUT /api/v1/me/profile
Creates the profile, or updates it if it exists.

| Field | Rules |
|---|---|
| `displayName` | required, 1 to 50 characters (trimmed). Real name or nickname, not unique. |
| `dateOfBirth` | required, `YYYY-MM-DD`, a real date, year 1900 or later, user must be at least 18. |
| `bio` | optional, up to 500 characters, or `null` to clear. |
| `gender` | optional, up to 30 characters, or `null` to clear. |
| `university` | optional, up to 150 characters, or `null` to clear. |
| `interests` | optional, array of up to 10 strings, each 1 to 30 characters. |

Optional fields that are left out stay unchanged on update. Unknown fields are rejected. 200: `{ "data": { "profile": { ... } } }`. Errors: 400 `VALIDATION_ERROR`.

## 4. Photos

Limits: JPEG, PNG or WebP, up to 5 MB each, up to 6 photos per profile. Position 0 is the main photo.

IMPORTANT: photo storage (Cloudflare R2) is not set up yet. `POST /me/photos/upload-url` currently always returns 503 `STORAGE_NOT_CONFIGURED`, and photo records have no image URL yet. Upload details will be added when storage is configured.

Intended flow: request an upload URL, upload the file directly to that URL, then confirm.

### GET /api/v1/me/photos
200: `{ "data": { "photos": [ { "id", "userId", "storageKey", "contentType", "sizeBytes", "position", "createdAt" } ] } }` ordered by position.

### POST /api/v1/me/photos/upload-url
Body: `{ "contentType": "image/jpeg", "sizeBytes": 123456 }`
200: `{ "data": { "upload": { "storageKey", "uploadUrl", "expiresInSeconds" } } }`
Errors: 400 `UNSUPPORTED_PHOTO_TYPE`, 400 `PHOTO_TOO_LARGE`, 409 `PHOTO_LIMIT_REACHED`, 503 `STORAGE_NOT_CONFIGURED`.

### POST /api/v1/me/photos
Confirms an uploaded file and adds it to the profile. Body: `{ "storageKey": "..." }` (the key from the upload-url response).
201: `{ "data": { "photo": { ... } } }`
Errors: 400 `INVALID_PHOTO_KEY`, 400 `PHOTO_NOT_UPLOADED`, 400 `INVALID_PHOTO_FILE`, 409 `PHOTO_ALREADY_CONFIRMED`, 409 `PHOTO_LIMIT_REACHED`.

### PUT /api/v1/me/photos/order
Body: `{ "photoIds": ["id1", "id2"] }`. Must list every one of the caller's photos exactly once (1 to 6 ids). The first becomes the main photo.
200: `{ "data": { "photos": [ ... ] } }`. Error: 400 `INVALID_PHOTO_ORDER`.

### DELETE /api/v1/me/photos/:photoId
204 with no body. Remaining photos move up to fill the gap. Error: 404 `PHOTO_NOT_FOUND`.

## 5. Discovery, swipes and matches

### GET /api/v1/discovery
Browse other people. Requires the caller to have a profile (403 `PROFILE_REQUIRED` otherwise). Excludes the caller and everyone they already swiped on. Newest profiles first.

Query parameters (all optional, unknown ones are rejected):

| Param | Rules |
|---|---|
| `limit` | whole number 1 to 50, default 20 |
| `cursor` | the `nextCursor` value from the previous page |
| `university` | exact match, case-insensitive |

200:

    { "data": {
      "profiles": [ {
        "userId", "displayName", "age", "bio", "gender",
        "university", "interests", "photos": [ { "id", "position" } ]
      } ],
      "nextCursor": "..." or null
    } }

`nextCursor` is `null` on the last page. Date of birth is never returned, only `age`. `userId` is what you send as `targetUserId` when swiping. Photos currently carry only `id` and `position`, no image URL yet.

### POST /api/v1/swipes
Body: `{ "targetUserId": "...", "action": "LIKE" }` where `action` is exactly `LIKE` or `PASS` (uppercase).
201: `{ "data": { "swipe": { "action", "matched": true/false, "match": null or { "id", "otherUserId", "createdAt" } } } }`

`matched` is true when the other person had already liked the caller. A swipe is final: swiping the same person again is an error.
Errors: 400 `CANNOT_SWIPE_SELF`, 403 `PROFILE_REQUIRED`, 404 `USER_NOT_FOUND` (no such user or no profile), 409 `ALREADY_SWIPED`.

### GET /api/v1/me/matches
200: `{ "data": { "matches": [ { "id", "otherUserId", "createdAt" } ] } }` newest first.

### GET /api/v1/users/:userId/profile
View another person's public profile, for example the `otherUserId` from a match. Requires the caller to have a profile (403 `PROFILE_REQUIRED` otherwise). Any signed-in user with a profile can view any other user's profile by id, the same visibility as discovery.

200:

    { "data": { "profile": {
      "userId", "displayName", "age", "bio", "gender",
      "university", "interests", "photos": [ { "id", "position" } ]
    } } }

Same fields as one entry in the discovery feed. Date of birth is never returned, only `age`. Photos carry only `id` and `position` for now, no image URL.
Errors: 400 `VALIDATION_ERROR` (empty or over-long id), 403 `PROFILE_REQUIRED`, 404 `USER_NOT_FOUND` (no such user, or that user has no profile yet).

## 6. Not built yet

- Real photo upload and image URLs (needs Cloudflare R2).
- Messaging, notifications, blocking and reporting.
- Real Firebase sign-in on the backend, and any deployed base URL.