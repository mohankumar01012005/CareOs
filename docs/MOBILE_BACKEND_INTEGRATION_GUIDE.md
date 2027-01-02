# CareOS Backend Discovery & Mobile Integration Guide

> **Target Audience:** React Native + Expo + TypeScript Mobile Engineering Team  
> **Repository Context:** CareOS Web & Backend Monorepo (`mohankumar01012005/CareOs`)  
> **Backend Stack:** Node.js (CommonJS), Express 5.2.1, MongoDB with Mongoose 9.10.0, AWS SDK v3  
> **Status:** Production-Ready API Contract & Discovery Report  

---

## Table of Contents
1. [Repository and Architecture Overview](#1-repository-and-architecture-overview)
2. [Local Development, Environment & Startup](#2-local-development-environment--startup)
3. [Authentication and Authorization Architecture](#3-authentication-and-authorization-architecture)
4. [Complete API Endpoint Inventory](#4-complete-api-endpoint-inventory)
5. [Data Models, Schemas & Domain Business Rules](#5-data-models-schemas--domain-business-rules)
6. [Mobile Networking Requirements & Device Connectivity](#6-mobile-networking-requirements--device-connectivity)
7. [End-to-End Request & Response Flow Examples](#7-end-to-end-request--response-flow-examples)
8. [Feature Readiness & Known Limitations](#8-feature-readiness--known-limitations)
9. [Testing Verification & Integration Roadmap](#9-testing-verification--integration-roadmap)

---

## 1. Repository and Architecture Overview

### 1.1 Directory Structure
The CareOS repository contains both the backend server and the web frontend:

```
CareOs/
├── server/                    # Node.js + Express 5 Backend API
│   ├── src/
│   │   ├── constants/         # Domain enums, roles, baselines, permissions (roles.js)
│   │   ├── controllers/       # HTTP route controllers (business orchestration)
│   │   ├── middleware/        # JWT auth, circle RBAC, express-validator, error handler
│   │   ├── models/            # 14 Mongoose data schemas
│   │   ├── routes/            # Route module declarations
│   │   ├── utils/             # JWT tokens, S3 integration, vital deviation logic
│   │   └── validators/        # express-validator schemas for all endpoints
│   ├── server.js              # Application entry point, Express configuration, DB connection
│   ├── package.json           # Backend dependencies and lifecycle scripts
│   ├── .env.example           # Backend environment configuration template
│   └── test-*.js              # 10 standalone end-to-end test suites
├── client/                    # React 19 + Vite 8 Web Application
│   ├── src/
│   │   ├── api/               # API clients (client.js fetch wrapper & domain APIs)
│   │   ├── components/        # UI components & application layout
│   │   ├── context/           # React Context (AuthContext, CareCircleContext)
│   │   ├── pages/             # Route views (auth, dashboard, tasks, meds, notes, docs, circle)
│   │   └── App.jsx            # Router setup and route guards
│   ├── vite.config.js         # Dev proxy: /api -> http://127.0.0.1:5000
│   ├── package.json           # Frontend dependencies
│   └── .env.example           # Frontend environment configuration template
└── docs/                      # Technical and architectural documentation
```

### 1.2 Technology Stack and Verified Versions
| Component | Technology | Version | Purpose / Verified Configuration |
|---|---|---|---|
| **Runtime** | Node.js | `>=18.0.0` (Native `fetch` supported) | CommonJS module system (`"type": "commonjs"` in `server/package.json`) |
| **Framework** | Express | `^5.2.1` | Core HTTP routing and middleware pipeline |
| **Database ODM** | Mongoose | `^9.10.0` | Strict schema validation, compound indexes, transactions |
| **Authentication** | `jsonwebtoken` / `bcryptjs` | `^9.0.3` / `^3.0.3` | HMAC SHA-256 JWT tokens, 12 salt rounds bcrypt hashing |
| **Input Validation** | `express-validator` | `^7.3.2` | Route-level schema enforcement and sanitization |
| **Cloud Storage** | `@aws-sdk/client-s3` | `^3.1139.0` | S3 document vault storage, encrypted at rest (SSE-S3, or SSE-KMS if `KMS_KEY_ID` is set) |
| **Presigned URLs** | `@aws-sdk/s3-request-presigner`| `^3.1139.0` | Time-limited GET download URLs |
| **Multipart Parsing** | `multer` | `^2.4.0` | In-memory binary buffer streaming to S3 (no temp disk writes) |
| **Web Frontend** | React / Vite | `^19.2.8` / `^8.3.0` | SPA frontend consuming the backend via `/api` proxy |

### 1.3 Web Frontend Communication Pattern
The web application uses a centralized API client in [`client/src/api/client.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/client/src/api/client.js):
- Base URL is resolved via `import.meta.env.VITE_API_URL || ''`. In local development, it is empty and Vite proxies `/api` requests to `http://127.0.0.1:5000`.
- Requests include `Authorization: Bearer <accessToken>` when a token exists in `localStorage`.
- When an API call fails with status `401 Unauthorized` (and is not a login or refresh request), `client.js` queues incoming requests, issues a `POST /api/auth/refresh` request with `{ refreshToken }`, stores the new token pair, and retries the queued requests.
- If token refresh fails, it broadcasts a `careos:auth_expired` event, removes stored tokens, and redirects the user to login.

### 1.4 Backend Initialization and Route Registration
The entry point is [`server/server.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/server.js):
1. **Middlewares**:
   - `cors`: Configured with `origin: process.env.CLIENT_URL || "http://localhost:5173"` and `credentials: true`.
   - `express.json({ limit: "10mb" })`: Parses JSON request payloads up to 10MB.
   - `express.urlencoded({ extended: true, limit: "10mb" })`: Parses URL-encoded data.
   - `cookieParser()`: Reads cookie headers (reserved for browser sessions; mobile consumes JSON tokens directly).
2. **Top-Level Route Mounting**:
   - `app.use("/api/auth", authRoutes)`
   - `app.use("/api/care-circles", careCircleRoutes)`
   - `app.use("/api/invitations", invitationRoutes)`
3. **Nested Sub-Module Mounting**:
   Inside [`server/src/routes/careCircle.routes.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/routes/careCircle.routes.js), sub-routes are scoped by circle ID:
   - `/api/care-circles/:circleId/tasks` -> `careTaskRoutes`
   - `/api/care-circles/:circleId/medications` -> `medicationRoutes`
   - `/api/care-circles/:circleId/notes` -> `careNoteRoutes`
   - `/api/care-circles/:circleId/documents` -> `careDocumentRoutes`
   - `/api/care-circles/:circleId/health` -> `healthTrackerRoutes`
4. **Error Handling**:
   - `notFoundHandler`: Catches unhandled routes and returns `404 NOT_FOUND`.
   - `errorHandler`: Normalizes MongoDB duplicate key errors (409), Mongoose validation errors (400), malformed JSON (400), CastErrors (400), and unhandled server errors (500).

### 1.5 Real-Time & WebSockets Verification
- **Inspection Result:** There is **NO Socket.IO**, **NO WebSocket**, and **NO Server-Sent Events (SSE)** library installed or initialized in the repository.
- Grep queries across all JavaScript files found zero instances of `socket.io`, `ws`, or `websocket`.
- All updates, alerts, and state changes are currently **pull-based / request-driven REST calls**.
- The mobile application must rely on periodic polling, focus-based refetching, or user-triggered refreshes until a notification/WebSocket service is built.

---

## 2. Local Development, Environment & Startup

### 2.1 Verified Startup Commands

#### Backend (Server)
```bash
# 1. Navigate to server directory
cd server

# 2. Install dependencies
npm install

# 3. Create .env from template (configure MONGO_URI, JWT secrets)
cp .env.example .env

# 4. Start backend in development mode (hot reload via nodemon)
npm run dev

# Alternative: Start in standard production mode
npm start
```

#### Web Frontend (Client)
```bash
# 1. Navigate to client directory
cd client

# 2. Install dependencies
npm install

# 3. Start local Vite development server (port 5173)
npm run dev

# 4. Run frontend linter
npm run lint

# 5. Build production bundle
npm run build
```

#### Running Backend Automated Tests
The repository contains 10 comprehensive test suites covering all backend modules:
```bash
cd server

# Run standard auth test script configured in package.json
npm test

# Run individual domain test suites directly with Node:
node test-auth.js                  # Authentication & token rotation
node test-care-circle.js           # Circle creation, recipient, member access
node test-invitations.js           # Invitations, SHA-256 tokens, acceptance
node test-care-tasks.js            # Task creation, workload, completion timeline
node test-medications.js           # Meds, daily schedule, dose logging, stock
node test-care-notes.js            # Shift handovers, pinning, vitals snapshot
node test-care-documents.js        # Vault link mode, privacy levels, audit log
node test-care-documents-s3.js     # Multipart upload (mock S3), presigned URLs
node test-health-tracker.js        # Vitals, symptoms, baseline thresholds, brief
node test-rbac.js                  # 6-role permission matrix & security boundaries
```

### 2.2 Ports and Environment Variables

#### Actual Local Ports
- **Backend Listener:** `5000` (configurable via `PORT` in `.env`)
- **Web Frontend:** `5173` (configured in `client/vite.config.js`)
- **Vite Proxy:** Forwards all `http://localhost:5173/api/*` requests to `http://127.0.0.1:5000/api/*`

#### Backend Environment Variables (`server/.env`)
| Variable | Default / Verified Value | Description / Mobile Impact |
|---|---|---|
| `PORT` | `5000` | Port on which the Express HTTP server listens |
| `NODE_ENV` | `development` | Set to `production` in staging/live environments |
| `MONGO_URI` | *Required* | MongoDB connection string (e.g. Atlas or local `mongodb://localhost:27017/careos`) |
| `JWT_ACCESS_SECRET` | *Required* | High-entropy secret for signing short-lived access JWTs |
| `JWT_REFRESH_SECRET`| *Required* | Independent secret for signing long-lived refresh JWTs |
| `ACCESS_TOKEN_EXPIRES_IN` | `15m` | Lifetime of access tokens (`15m` by default) |
| `REFRESH_TOKEN_EXPIRES_IN`| `7d` | Lifetime of refresh tokens (`7d` by default) |
| `CLIENT_URL` | `http://localhost:5173` | Allowed origin for web browser CORS |
| `INVITATION_EXPIRES_IN_HOURS` | `48` | Lifetime of single-use invitation tokens |
| `WEB_APP_URL` | (blank) | Web address for invite links in emails (`<url>/invite/<token>`); blank = invites are not emailed |
| `AWS_REGION` | `ap-south-1` | AWS S3 region for document storage |
| `S3_DOCUMENT_BUCKET` | *Needed for uploads* | Name of private S3 bucket for documents. Blank → uploads return 503 `STORAGE_NOT_CONFIGURED` |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | *Needed on Vercel* | Keys of an IAM user limited to that bucket. Check the setup with `node scripts/check-s3.js` |
| `KMS_KEY_ID` | *Optional* | KMS key ID/ARN. Empty → SSE-S3 (AES-256) encryption |
| `MAX_DOCUMENT_FILE_SIZE_MB` | `15` | Maximum upload size in MB (defaults to 15MB) |
| `PRESIGNED_URL_EXPIRES_SECONDS` | `300` | Standard download link expiry (5 minutes) |
| `EMERGENCY_PRESIGNED_URL_EXPIRES_SECONDS` | `900` | Emergency document download link expiry (15 minutes) |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | (blank) | Audio and video calls (4.9.11). Blank = calls are off and hidden. Check with `node scripts/check-calls.js` |
| `USE_MOCK_S3` | `false` | When `true`, S3 uploads and presigned URLs run in local simulation mode |

#### Frontend Environment Variables (`client/.env`)
| Variable | Default Value | Description |
|---|---|---|
| `VITE_API_URL` | *(empty)* | Optional absolute URL. When blank, Vite dev proxy routes `/api` to port 5000 |

### 2.3 Health Check and Server Verification
To confirm that the backend is running and connected to MongoDB:

- **Root Ping:**
  ```http
  GET http://localhost:5000/
  ```
  Response (200 OK):
  ```json
  {
    "success": true,
    "message": "CareOS Backend API is running.",
    "version": "1.0.0"
  }
  ```

- **Database Health Check:**
  ```http
  GET http://localhost:5000/api/health
  ```
  Response (200 OK):
  ```json
  {
    "success": true,
    "status": "healthy",
    "database": "connected",
    "timestamp": "2026-10-16T10:30:00.000Z"
  }
  ```
  *(If MongoDB is down or unreachable, `database` returns `"disconnected"`).*

---

## 3. Authentication and Authorization Architecture

### 3.1 Authentication Mechanism
CareOS implements standard stateless JSON Web Tokens (JWT) with database-backed refresh token rotation:
1. **Access Token:**
   - Short-lived (15 minutes).
   - Signed using `JWT_ACCESS_SECRET`.
   - Payload contains:
     ```json
     {
       "sub": "670f2a1b9c3d4e0012ab34cd",
       "email": "user@example.com",
       "jti": "550e8400-e29b-41d4-a716-446655440000",
       "type": "access",
       "iat": 1729074600,
       "exp": 1729075500
     }
     ```
   - **Important:** Sensitive user data and care circle roles are **omitted** from the token payload to keep tokens compact and prevent stale role claims.
2. **Refresh Token:**
   - Long-lived (7 days).
   - Signed using `JWT_REFRESH_SECRET`.
   - Payload contains `sub`, `jti` nonce, and `type: "refresh"`.
   - Stored in the `RefreshToken` collection in MongoDB with a TTL index on `expiresAt`.

### 3.2 Token Header Format
Every protected endpoint requires the access token in the standard HTTP `Authorization` header:
```http
Authorization: Bearer <access_token>
```
If missing or malformed, the server returns `401 Unauthorized` (`code: "AUTH_TOKEN_MISSING"`).

### 3.3 Token Refresh & Rotation Flow
Mobile apps must implement refresh token rotation:
1. Client sends `POST /api/auth/refresh` with body:
   ```json
   { "refreshToken": "<existing_refresh_token>" }
   ```
2. The server verifies the token signature, checks that it exists in the database, has not expired, and has `revoked: false`.
3. The server generates a **brand-new access token and refresh token pair**.
4. The used refresh token is marked as `revoked: true, revokedAt: Date.now(), replacedByToken: <new_refresh_token>`.
5. **Replay Detection:** If a token that has already been revoked is submitted to `/api/auth/refresh`, the server detects token theft/reuse, revokes **all** active sessions for that user (`code: "TOKEN_REUSE_DETECTED"`), and rejects the request with a `401 Unauthorized`.
6. **Lost-reply grace window:** If the *same* rotated token is sent again within `REFRESH_REUSE_GRACE_SECONDS` (default 120 s) and its replacement has **not been used yet**, the server returns that same replacement (200) instead of reuse detection. This covers a phone whose refresh reply was lost on a weak network. Two simultaneous refreshes with one token also both get the same new token. Once the replacement has been used, or after the window, step 5 applies. Logged-out tokens never get the grace.

### 3.4 Decoupled RBAC and Circle Scoping
CareOS enforces a decoupled identity model:
- `User` represents login identity (name, email, password, profile photo).
- `CareCircleMember` defines the user's role and status inside a specific `CareCircle`.
- A single user can belong to multiple circles with completely different roles (e.g. `MAIN_CARETAKER` in Circle A, `FAMILY_MEMBER` in Circle B, `PAID_DOCTOR` in Circle C).

#### The Six CareOS Roles
| Role Constant | Display Name | Permissions & Scope |
|---|---|---|
| `MAIN_CARETAKER` | Main Caretaker | Full circle admin. Creates circle, invites members, manages meds, tasks, notes, documents, baselines, revokes access. |
| `SUB_CARETAKER` | Sub Caretaker | Circle co-admin. Manages meds, tasks, notes, documents, baselines. Cannot invite or remove members. |
| `FAMILY_MEMBER` | Family Member | Relative/contributor. Can view dashboard, log notes, complete assigned tasks, record doses, view family documents. |
| `CARE_RECEIVER` | Care Receiver | The patient, on their own phone. Can add, change, stop and refill medicines (main and sub caretakers then get a `MEDICINE_CHANGED` notification), plan visits, add readings, notes, tasks and documents, and edit their own details. Cannot manage members, set normal ranges (`/health/baseline`), pin notes, or delete what others wrote. Gets `VISIT_SOON` and `VISIT_REPLY`, but no missed-dose, stock or health alerts. |
| `PAID_DOCTOR` | Paid Doctor | Clinical clinician. Can manage prescriptions, adjust clinical baselines, review doctor's brief, view clinical documents. |
| `PAID_CARETAKER`| Paid Caretaker | Shift nurse/attendant. Can log shift notes, acknowledge handovers, record vital signs, mark tasks completed, log administered doses. |

#### Route Authorization Middleware
Protected routes execute a layered authorization pipeline:
1. `authenticate`: Verifies JWT access token, checks `user.accountStatus === 'active'`, and attaches `req.user` and `req.userId`.
2. `circleIdParamValidationRules`: Validates that `:circleId` is a 24-character hexadecimal MongoDB ObjectId.
3. `verifyCircleMembership`: Verifies that `CareCircle` exists, is not archived, and that `req.userId` has an active `CareCircleMember` record in that circle. Attaches `req.careCircle`, `req.circleMembership`, and `req.userCircleRole`.
4. `requireCircleRole(...roles)`: Verifies that `req.userCircleRole` is in the allowed whitelist (e.g. `MEDICATION_MANAGER_ROLES`, `BASELINE_MANAGER_ROLES`). Returns `403 Forbidden` if unauthorized.

### 3.5 Mobile Token Lifecycle & Error Recovery Rules
The mobile app must implement the following behavior in its networking client (e.g., Axios interceptor or fetch wrapper):
1. **Storage:** Store `accessToken` and `refreshToken` in **`expo-secure-store`** (encrypted keychain / keystore), never in unencrypted AsyncStorage.
2. **On 401 Response:**
   - Inspect `response.data.code`.
   - If `AUTH_TOKEN_EXPIRED`, pause pending network calls.
   - Send `POST /api/auth/refresh` with the stored `refreshToken`.
   - If successful, save the new `accessToken` and `refreshToken`, then replay the failed request.
   - If refresh fails or returns `401` / `TOKEN_REUSE_DETECTED` / `REFRESH_TOKEN_EXPIRED`, immediately wipe stored tokens from `expo-secure-store`, reset local state, and navigate the user to the Login screen.
3. **On 403 Response (`code: "FORBIDDEN"` or `"DOCUMENT_ACCESS_RESTRICTED"`):**
   - Do **not** trigger token refresh.
   - Display a user-facing banner or modal indicating insufficient permissions for the user's role in the active circle.

---

### Validation errors

Every `400` from request validation now has a stable code and the first bad field:
`{ success: false, message: "Validation failed", code: "VALIDATION_ERROR", field: "careRecipient.emergencyContact.phone", errors: [{ field, message }] }`.
Apps should show a translated message based on `code` / `field`, never `message`.

## 4. Complete API Endpoint Inventory

The backend implements **70 distinct endpoints**. Below is the complete catalog grouped by module.

### 4.1 System & Health Checks
| Method | URL Path | Auth | Roles | Request Body / Params | Success Response (200/201) | Error Codes | Mobile Suitability |
|---|---|---|---|---|---|---|---|
| `GET` | `/` | Public | None | None | `{ success: true, message, version }` | None | Ready (Connectivity test) |
| `GET` | `/api/health` | Public | None | None | `{ success: true, status: "healthy", database: "connected", timestamp }` | None | Ready (Health monitoring) |

### 4.2 Authentication & User Profile (`/api/auth`)
| Method | URL Path | Auth | Roles | Request Body / Params | Success Response | Error Codes | Mobile Suitability |
|---|---|---|---|---|---|---|---|
| `POST` | `/api/auth/register` | Public | None | Body: `{ name, email, password, phone?, profilePhoto?, termsVersion? }` (`termsVersion` = date of the Terms & Privacy text agreed to, e.g. `2026-12-18`; saved with the time) | 201 Created: `{ success: true, data: { user, tokens: { accessToken, refreshToken, expiresIn } } }` | 400 (validation), 409 (`USER_ALREADY_EXISTS`) | Ready |
| `POST` | `/api/auth/login` | Public | None | Body: `{ email, password }` | 200 OK: `{ success: true, data: { user, tokens: { accessToken, refreshToken, expiresIn } } }` | 400 (validation), 401 (`INVALID_CREDENTIALS`), 403 (`ACCOUNT_INACTIVE`) | Ready |
| `POST` | `/api/auth/refresh` | Public | None | Body: `{ refreshToken }` | 200 OK: `{ success: true, data: { tokens: { accessToken, refreshToken, expiresIn } } }` | 400 (`REFRESH_TOKEN_REQUIRED`), 401 (`REFRESH_TOKEN_INVALID`, `REFRESH_TOKEN_NOT_FOUND`, `TOKEN_REUSE_DETECTED`, `REFRESH_TOKEN_EXPIRED`) | Ready |
| `POST` | `/api/auth/logout` | Optional | Any | Body: `{ refreshToken? }` | 200 OK: `{ success: true, message: "Logged out successfully." }` | 400 (validation) | Ready |
| `POST` | `/api/auth/forgot-password` | Public | None | Body: `{ email }` | 200 OK: `{ success: true, data: { expiresInMinutes, resendAfterSeconds } }`. Same answer whether or not the email has an account. Emails a 6-digit code (15 min; max 1 per minute, 10 per day) | 400 (validation), 503 (`EMAIL_NOT_CONFIGURED`, `EMAIL_SEND_FAILED`) | Ready |
| `POST` | `/api/auth/reset-password` | Public | None | Body: `{ email, code, password }` | 200 OK: same shape as login. Logs out every other device | 400 (validation; `RESET_CODE_INVALID` = wrong, expired, used, or 5 wrong tries) | Ready |
| `GET` | `/api/auth/me` | Bearer | Any active user | Header: `Authorization: Bearer <token>` | 200 OK: `{ success: true, data: { user } }` | 401 (`AUTH_TOKEN_MISSING`, `AUTH_TOKEN_EXPIRED`) | Ready |
| `PATCH` | `/api/auth/me` | Bearer | Any active user | Body: `{ name?, phone?, smsReminders?, weeklyEmail? }` (name 2–100; phone `""` or `null` clears it; `smsReminders: true` needs a verified `loginPhone`, else 409 `PHONE_LOGIN_REQUIRED`; `weeklyEmail: true` needs an email, else 409 `EMAIL_REQUIRED`; other fields ignored) | 200 OK: `{ success: true, data: { user } }` | 400 (`VALIDATION_ERROR` + `field`) | Ready |
| `DELETE` | `/api/auth/me` | Bearer | Any active user | Body: `{ password }` | 200 OK: `{ success: true, data: { deletedFamilies } }`. Families where the user was the only member are deleted with all records and files; in shared families the user leaves and their records stay, author shown as "Deleted user". Logins, push devices, reset codes and their alerts are deleted; name/email/phone wiped (email can register again). | 400 (`PASSWORD_INCORRECT`, field `password`), 409 (`HAND_OVER_FIRST`, `data.circles: [{ id, name, patientName }]` — main caretaker of a family with other members must hand over first), 503 (`ACCOUNT_DELETE_FAILED`) | Ready |
| `POST` | `/api/auth/me/photo` | Bearer | Any active user | `multipart/form-data`, one JPEG in `file` (small, the app crops and shrinks it) | 200 OK: `{ success: true, data: { user } }` with a new `profilePhoto` address | 400 (wrong or too big file) | Ready |
| `DELETE` | `/api/auth/me/photo` | Bearer | Any active user | None | 200 OK: `{ success: true, data: { user } }` | 401 | Ready |
| `GET`, `POST` | `/api/auth/weekly-email/off` | Link in the weekly email | Anyone with the link | Query: `u`, `t` (signed) | Small web page. `GET` only asks, `POST` turns the weekly email off | 400 (wrong link) | Ready |

#### Phone login (SMS code, Indian numbers only)

`phone` may be typed in any usual form (`98765 43210`, `+91…`); it is stored as `+91XXXXXXXXXX`. Off until `MSG91_AUTH_KEY` and `MSG91_OTP_TEMPLATE_ID` are set.

| Method | Path | Auth | Body | Success | Errors |
|---|---|---|---|---|---|
| `GET` | `/api/auth/options` | Public | – | `data: { phoneLogin, googleLogin, facebookLogin, smsReminders, weeklyEmail }`. Hide phone login when false, or when an older server answers 404 | – |
| `POST` | `/api/auth/phone/send-code` | Public | `{ phone }` | `data: { expiresInMinutes, resendAfterSeconds }`. 6 digits, 10 min; max 1 per minute and 6 per day per number, `SMS_DAILY_LIMIT` for the server | 400, 429 (`PHONE_CODE_LIMIT`), 503 (`SMS_NOT_CONFIGURED`, `SMS_SEND_FAILED`) |
| `POST` | `/api/auth/phone/verify` | Public | `{ phone, code }` | Known number: `data: { user, tokens }`. New number: `data: { isNew: true, signupToken, hasEmailAccount }` | 400 (`PHONE_CODE_INVALID`; 5 tries per code), 403 |
| `POST` | `/api/auth/phone/register` | Public | `{ signupToken, name, termsVersion? }` (token works 30 min) | 201 `data: { user, tokens }` | 400, 401 (`PHONE_SIGNUP_EXPIRED`) |
| `POST` | `/api/auth/phone/link` | Bearer | `{ phone, code }` | `data: { user }`: this account can now log in with the number | 400, 409 (`PHONE_IN_USE`) |
| `DELETE` | `/api/auth/phone/link` | Bearer | – | `data: { user }` | 409 (`ONLY_LOGIN_METHOD`) |

`user.loginPhone` is the verified login number (`user.phone` is only contact information). Accounts made with a phone have `email: null` and `hasPassword: false`; they delete their account with `{ code }` instead of `{ password }`.

#### Google login

Off until `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REDIRECT_URI` are set. The phone calls `start`, keeps `secret`, and opens `url` in the browser. Google returns to the server, which opens `returnTo?ticket=…` (or `?error=cancelled|failed`). The phone then calls `exchange`. Ticket + secret work for 15 minutes.

| Method | Path | Auth | Body | Success | Errors |
|---|---|---|---|---|---|
| `POST` | `/api/auth/google/start` | Public | `{ returnTo }`: `careosmobile://google-login`, `<website>/google-login`, or an Expo Go link on a server that is not production | `data: { url, secret }` | 400 (`GOOGLE_RETURN_NOT_ALLOWED`), 503 (`GOOGLE_NOT_CONFIGURED`) |
| `POST` | `/api/auth/google/exchange` | Public | `{ ticket, secret }` | `data: { user, tokens }`, or `{ next: "register", name, email }`, or `{ next: "link", email }` | 400 (`GOOGLE_LOGIN_EXPIRED`), 403, 409 (`GOOGLE_EMAIL_IN_USE`) |
| `POST` | `/api/auth/google/register` | Public | `{ ticket, secret, name, termsVersion? }` | 201 `data: { user, tokens }` | 400 |
| `POST` | `/api/auth/google/link` | Public | `{ ticket, secret, password }`: the email already has an account with this password | `data: { user, tokens }` | 400 (`PASSWORD_INCORRECT`, 5 tries) |

`user.googleLogin` is true once connected. Accounts made with Google have `hasPassword: false` (forgot password sets one); they delete their account with `{ googleTicket, googleSecret }` from a new Google login (400 `GOOGLE_ACCOUNT_WRONG` for another Google account).

#### Facebook login

Off until `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` and `FACEBOOK_REDIRECT_URI` are set (check: `node scripts/check-facebook.js`). The same five addresses and steps as Google, with `facebook` instead of `google`: `/api/auth/facebook/start`, `/callback`, `/exchange`, `/register`, `/link`. `returnTo` is `careosmobile://facebook-login` or `<website>/facebook-login`, and error codes start with `FACEBOOK_`. Differences:

- `email` in `{ next: "register" }` can be `null`: some Facebook accounts have no email, or the person did not share it. The account then has no email, like one made with a phone number.
- `user.facebookLogin` is true once connected. Deleting an account without a password takes `{ facebookTicket, facebookSecret }`.

Google and Facebook both answer 409 `USE_OTHER_LOGIN` with `data: { provider: "Google" | "Facebook" | null }` when the email belongs to an account that was made with the other one and has no password.

### 4.2.1 Notifications (`/api/notifications`)
All need a Bearer token. Entries are kept for 30 days. Types: `TASK_ASSIGNED` (to the assignee), `NOTE_URGENT` and `VITAL_ABNORMAL` (everyone except the patient), `MEMBER_JOINED` (caretakers), `DOSE_MISSED` (everyone except the patient and doctors; `data.time` "HH:MM", `data.medicines`), `STOCK_LOW` (a medicine is finishing or finished) and `VISIT_SOON` (doctor visit today or tomorrow; `data.visitId`, `data.date`, `data.time`, `data.when` `TODAY` / `TOMORROW`; the patient gets it too), `MEDICINE_CHANGED` (caretakers, when the patient adds, changes or stops a medicine; `data.medicineId`, `data.medicines`, `data.change` `ADDED` / `CHANGED` / `STOPPED`; its push has `data.type` `MEDICINE` so older apps open Medicines), `EXPENSE_ADDED` (family and patient, never helpers and doctors; `data.expenseId`, `data.amount` in paise, `data.category`, `data.payerName`; with `data.receiverName` it is money given back and only the two people get it; the push has no amount). The person who did the action is never notified.

`DOSE_MISSED` is made by a private Vercel job every 15 minutes (`server/api/missed-doses.mjs`, `server/src/jobs/missedDoses.js`): a dose 1 to 4 hours late with no dose record, one alert per patient and medicine time. Times are Indian time. Not sent for `weekly` / `every_other_day` / `as_needed` medicines, or when nobody in the circle recorded a dose in the last 7 days.

`STOCK_LOW` and `VISIT_SOON` are made by a private Vercel job at 7:00 and 18:00 Indian time (`server/api/daily-reminders.mjs`). Stock: one message per patient for all medicines with 5 days or less left, and once more when one has finished; buying more starts it again. Visits: the evening before, and in the morning of the day.

| Method | URL Path | Request Body | Success Response |
|---|---|---|---|
| `GET` | `/api/notifications` | Query: `?all=1` also returns types added after the first four (`DOSE_MISSED`); only for clients that ignore types they do not know | `{ success: true, data: { notifications: [{ id, type, careCircle, data, readAt, createdAt }], unreadCount } }` (newest 50; `&limit=` 1–200 for more) |
| `PATCH` | `/api/notifications/read` | `{ ids? }` (no ids = all) | `{ success: true, data: { updated } }` |
| `POST` | `/api/notifications/devices` | `{ token, language: "en" \| "hi" }` (Expo push token; call on every app start) | `{ success: true }` |
| `DELETE` | `/api/notifications/devices` | `{ token }` (on log out) | `{ success: true }` |

Push `data`: `{ id, type, circleId, taskId? }`, Android channel `family` (`dose_missed` for `DOSE_MISSED`, `sos` for `SOS`). Push text never contains readings, note text, task titles or medicine names. A `DOSE_MISSED` push has `data.type` `"MEDICINE"` (opens Medicines, also in older apps). So has a `STOCK_LOW` push, with `data.screen` `"shopping"`. A `VISIT_SOON` push has `data.visitId`.

### 4.3 Care Circles & Onboarding (`/api/care-circles`)
| Method | URL Path | Auth | Roles | Request Body / Params | Success Response | Error Codes | Mobile Suitability |
|---|---|---|---|---|---|---|---|
| `POST` | `/api/care-circles` | Bearer | Authenticated User | Body: `{ name, recipient: { fullName, dateOfBirth?, gender?, bloodGroup?, knownConditions?, allergies?, emergencyContact?, profilePhoto? } }` | 201 Created: `{ success: true, data: { careCircle, careRecipient, membership } }` | 400 (validation), 401 | Ready (Circle onboarding wizard) |
| `GET` | `/api/care-circles` | Bearer | Authenticated User | None | 200 OK: `{ success: true, count, data: [{ id, name, status, role, membershipStatus, joinedAt, careRecipient }] }` | 401 | Ready (Circle list / switcher) |
| `GET` | `/api/care-circles/:circleId` | Bearer | Active Circle Member | Params: `circleId` | 200 OK: `{ success: true, data: { careCircle, currentUserRole, members: [{ id, role, membershipStatus, joinedAt, user }] } }` | 400 (invalid ID), 403 (`FORBIDDEN`), 404 (`CIRCLE_NOT_FOUND`) | Ready |
| `PATCH` | `/api/care-circles/:circleId` | Bearer | `MAIN_CARETAKER`, `SUB_CARETAKER`, `CARE_RECEIVER` | Body (all optional, at least one of `name` / `recipient`): `{ name?, recipient?: { fullName?, dateOfBirth?, gender?, bloodGroup?, knownConditions?, allergies?, emergencyContact?: { name?, relationship?, phone? } } }`. Only sent fields change; `null`/`""` clears an optional field; `emergencyContact` is merged per field (`emergencyContact: null` clears it); lists are trimmed and de-duplicated. | 200 OK: `{ success: true, data: { careCircle, careRecipient } }` | 400 (validation; future DOB rejected), 403 (`FORBIDDEN`), 404 (`CIRCLE_NOT_FOUND`) | Ready (Edit patient / emergency contact) |
| `POST` / `DELETE` | `/api/care-circles/:circleId/patient-photo` | Bearer | `MAIN_CARETAKER`, `CARE_RECEIVER` (the patient) | `POST`: `multipart/form-data`, one JPEG or PNG in `file` (at most 300 KB; the app crops and shrinks it) | 200 OK: `{ success: true, data: { careRecipient } }` with a new `profilePhoto` address (`/api/photos/<token>`, or `null` after `DELETE`). Shown to the whole family in `GET /api/care-circles`. The address cannot be typed in when creating the patient. | 400 (`FILE_REQUIRED`, `UNSUPPORTED_FILE_TYPE`, `FILE_TOO_LARGE`), 403 (`FORBIDDEN`) | Ready (Patient photo) |
| `PATCH` | `/api/care-circles/:circleId/members/:memberId` | Bearer | `MAIN_CARETAKER` | Params: `memberId` (membership `id` from the members list)<br>Body: `{ role }` — one of `SUB_CARETAKER`, `FAMILY_MEMBER`, `CARE_RECEIVER`, `PAID_DOCTOR`, `PAID_CARETAKER` | 200 OK: `{ success: true, data: { member: { id, role, membershipStatus, joinedAt, user } } }` | 400 (validation, `CANNOT_MODIFY_SELF`), 403 (`FORBIDDEN`, `CANNOT_MODIFY_MAIN_CARETAKER`), 404 (`MEMBER_NOT_FOUND`) | Ready (Change member role) |
| `DELETE` | `/api/care-circles/:circleId/members/:memberId` | Bearer | `MAIN_CARETAKER` | Params: `memberId` | 200 OK: `{ success: true, data: { memberId } }`. Soft removal: membership becomes `INACTIVE` (access lost at once; past records keep their author). Re-inviting the same email later reactivates the membership with the new role. | 400 (`CANNOT_MODIFY_SELF`), 403 (`FORBIDDEN`, `CANNOT_MODIFY_MAIN_CARETAKER`), 404 (`MEMBER_NOT_FOUND`) | Ready (Remove member) |
| `POST` | `/api/care-circles/:circleId/members/:memberId/make-main` | Bearer | `MAIN_CARETAKER` | Params: `memberId` | 200 OK: `{ success: true, data: { member, yourRole: "SUB_CARETAKER" } }` — hand over: the member becomes `MAIN_CARETAKER`, the caller `SUB_CARETAKER` (one transaction) | 400 (`CANNOT_MODIFY_SELF`, `CANNOT_BE_MAIN_CARETAKER` for the patient's phone / inactive account), 403, 404 (`MEMBER_NOT_FOUND`) | Ready |

### 4.4 Care Circle Invitations
| Method | URL Path | Auth | Roles | Request Body / Params | Success Response | Error Codes | Mobile Suitability |
|---|---|---|---|---|---|---|---|
| `POST` | `/api/care-circles/:circleId/invitations` | Bearer | `MAIN_CARETAKER` | Params: `circleId`<br>Body: `{ email, role }` or `{ phone, role }` (phone: needs phone login; not emailed, `email` is then `""`) (`role` must be one of: `SUB_CARETAKER`, `FAMILY_MEMBER`, `PAID_DOCTOR`, `PAID_CARETAKER`) | 201 Created: `{ success: true, data: { invitation, token: "<raw_hex>", expiresAt, emailSent, emailStatus } }`. The invite link is also emailed (EN + HI) when `WEB_APP_URL` and SMTP are set; `emailStatus` is `SENT`, `NOT_CONFIGURED`, `LIMIT` (20 emails per circle per day) or `FAILED`. The invite is created either way. | 400 (validation), 403 (`FORBIDDEN`), 409 (`MEMBERSHIP_ALREADY_EXISTS`) | Ready |
| `GET` | `/api/care-circles/:circleId/invitations` | Bearer | `MAIN_CARETAKER` | Params: `circleId` | 200 OK: `{ success: true, count, data: [invitations] }` | 403 (`FORBIDDEN`) | Ready |
| `DELETE`| `/api/care-circles/:circleId/invitations/:invitationId` | Bearer | `MAIN_CARETAKER` | Params: `circleId`, `invitationId` | 200 OK: `{ success: true, message }` | 400 (`INVITATION_ALREADY_USED`), 403 (`FORBIDDEN`), 404 | Ready |
| `GET` | `/api/invitations/:token` | Public | None | Params: `token` (64 hex characters) | 200 OK: `{ success: true, data: { valid: true, circleName, email, phone, role, inviterName, expiresAt } }` | 400 (`INVITATION_ALREADY_USED`, `INVITATION_REVOKED`, `INVITATION_EXPIRED`), 404 | Ready (Deep-link invite preview) |
| `POST` | `/api/invitations/:token/accept` | Bearer | Authenticated User (email must match, or `loginPhone` for a phone invite) | Params: `token` | 200 OK: `{ success: true, data: { membership, role, careCircleId } }` | 400, 403 (`INVITATION_EMAIL_MISMATCH`, `INVITATION_PHONE_MISMATCH`), 409 (`MEMBERSHIP_ALREADY_EXISTS`) | Ready |
| `POST` | `/api/invitations/:token/accept-and-register` | Public | None | Params: `token`<br>Body: `{ name, password, phone?, profilePhoto?, termsVersion? }` | 201 Created: `{ success: true, data: { user, membership, role, careCircleId, tokens } }` | 400 (also `PHONE_LOGIN_REQUIRED` for a phone invite), 409 (`USER_ALREADY_EXISTS`) | Ready (New user invite onboarding) |

### 4.5 Care Tasks Coordination (`/api/care-circles/:circleId/tasks`)
| Method | URL Path | Auth | Roles | Request Body / Params | Success Response | Error Codes | Mobile Suitability |
|---|---|---|---|---|---|---|---|
| `POST` | `/api/care-circles/:circleId/tasks` | Bearer | All Members | Body: `{ title, description?, category?, priority?, dueDate, timeSlot?, exactTime?, assignedTo?, location?, repeat?: { days } }` | 201 Created: `{ success: true, data: { task } }` | 400 (`ASSIGNEE_NOT_MEMBER`, validation), 403 | Ready |
| `GET` | `/api/care-circles/:circleId/tasks` | Bearer | All Members | Query: `tab` (`today`\|`upcoming`\|`completed`), `date`, `assignedTo`, `category`, `priority`, `status`, `timeSlot`, `search`, `page`, `limit` | 200 OK: `{ success: true, count, total, data: { tasks } }` | 400, 403 | Ready (Paginated task list) |
| `GET` | `/api/care-circles/:circleId/tasks/summary/today` | Bearer | All Members | Query: `date?` (YYYY-MM-DD) | 200 OK: `{ success: true, data: { date, summary: { totalCount, completedCount, pendingCount, cancelledCount, completionPercentage }, timeline: { morning, afternoon, evening, night, anytime } } }` | 400, 403 | Ready (Dashboard task card) |
| `GET` | `/api/care-circles/:circleId/tasks/workload` | Bearer | All Members | None | 200 OK: `{ success: true, data: { totalActiveTasks, unassignedCount, workload: [{ userId, name, email, role, totalAssigned, pendingTasks, completedTasks, percentage }] } }` | 403 | Ready (Caregiver telemetry) |
| `GET` | `/api/care-circles/:circleId/tasks/:taskId` | Bearer | All Members | Params: `circleId`, `taskId` | 200 OK: `{ success: true, data: { task } }` | 404 (`TASK_NOT_FOUND`) | Ready |
| `PATCH`| `/api/care-circles/:circleId/tasks/:taskId` | Bearer | All Members | Params: `taskId`<br>Body: any updatable task fields, `scope?`, `repeat?` (see below) | 200 OK: `{ success: true, data: { task } }` | 400 (`ASSIGNEE_NOT_MEMBER`), 404 | Ready |
| `PATCH`| `/api/care-circles/:circleId/tasks/:taskId/status` | Bearer | All Members | Params: `taskId`<br>Body: `{ status, completionNotes? }` (`status`: `PENDING`\|`IN_PROGRESS`\|`COMPLETED`\|`CANCELLED`) | 200 OK: `{ success: true, data: { task } }` | 400, 404 | Ready (Quick completion toggle) |
| `DELETE`| `/api/care-circles/:circleId/tasks/:taskId` | Bearer | Task Creator or `MAIN_CARETAKER` / `SUB_CARETAKER` | Params: `taskId`<br>Query: `scope?` (see below) | 200 OK: `{ success: true, data: { taskId } }` | 403 (`FORBIDDEN`), 404 | Ready |

**Repeating tasks.** `repeat.days` lists weekdays, 0 = Sunday; all seven = every day. `POST` with `repeat` makes one normal task for each such day from `dueDate` on, always for the coming 7 days, and returns the first one. Every task carries `repeat: { id, days, active }` or `null`; while `active` is true, more days follow. `PATCH` without `scope` changes one day. With `scope: "following"` it changes this and all coming open days (`dueDate` and `status` are ignored); `repeat: { days }` sets new days, `repeat: null` stops repeating and keeps this day; on a normal task `repeat: { days }` makes it repeat. When the day of the edited task is not among the new days, the answer holds the next task, with another `id`. `DELETE ?scope=following` removes this and all coming open days. Days that were done always stay.

### 4.6 Medication Schedules & Dose Tracking (`/api/care-circles/:circleId/medications`)
| Method | URL Path | Auth | Roles | Request Body / Params | Success Response | Error Codes | Mobile Suitability |
|---|---|---|---|---|---|---|---|
| `POST` | `/api/care-circles/:circleId/medications` | Bearer | Caretakers, Doctors & the patient (`MAIN_CARETAKER`, `SUB_CARETAKER`, `PAID_DOCTOR`, `CARE_RECEIVER`) | Body: `{ name, dosage, genericName?, form?, formDetails?, frequency?, schedule: [{ slot, time?, doseQuantity? }], instructions?, foodTiming?, prescribedBy?, startDate?, endDate?, stock: { currentQuantity, lowStockThreshold, unit, packageSize, pharmacy }, safetyProtocols? }` | 201 Created: `{ success: true, data: { medication } }` | 400 (validation), 403 (`FORBIDDEN`) | Ready |
| `GET` | `/api/care-circles/:circleId/medications` | Bearer | All Members | Query: `status?`, `search?` | 200 OK: `{ success: true, count, data: { medications } }` | 403 | Ready |
| `GET` | `/api/care-circles/:circleId/medications/schedule/today` | Bearer | All Members | Query: `date?` (YYYY-MM-DD) | 200 OK: `{ success: true, data: { date, summary: { totalScheduledCount, totalCompletedCount, totalSkippedCount, pendingCount, adherenceRate }, timeline: { morning, afternoon, evening, night, as_needed } } }` | 403 | Ready (Today's med routine view) |
| `GET` | `/api/care-circles/:circleId/medications/adherence/stats` | Bearer | All Members | None | 200 OK: `{ success: true, data: { averageAdherenceRate, streakDays, history: [{ date, scheduled, taken, skipped, percentage }] } }` | 403 | Ready (Adherence charts) |
| `GET` | `/api/care-circles/:circleId/medications/doses/history` | Bearer | All Members | Query: `date?`, `status?`, `slot?`, `page?`, `limit?` | 200 OK: `{ success: true, count, total, data: { doses } }` | 403 | Ready (Dose audit log) |
| `PATCH`| `/api/care-circles/:circleId/medications/doses/:doseLogId` | Bearer | All Members | Params: `doseLogId`<br>Body: `{ notes?, skipReason?, status? }`<br>Changing `status` sets `administeredBy` = caller and `administeredAt` = now; → `TAKEN` deducts stock once and clears `skipReason`; `TAKEN` → other status restores stock | 200 OK: `{ success: true, data: { doseLog } }` | 400 (`VALIDATION_ERROR`), 404 (`DOSE_LOG_NOT_FOUND`) | Ready |
| `GET` | `/api/care-circles/:circleId/medications/:medicationId` | Bearer | All Members | Params: `medicationId` | 200 OK: `{ success: true, data: { medication, recentDoses, telemetry: { dailyDoseCount, daysRemaining, isLowStock } } }` | 404 (`MEDICATION_NOT_FOUND`) | Ready |
| `PATCH`| `/api/care-circles/:circleId/medications/:medicationId` | Bearer | Caretakers, Doctors & the patient | Params: `medicationId`<br>Body: updated medication fields | 200 OK: `{ success: true, data: { medication } }` | 400, 403, 404 | Ready |
| `DELETE`| `/api/care-circles/:circleId/medications/:medicationId` | Bearer | Caretakers, Doctors & the patient | Params: `medicationId` | 200 OK: `{ success: true, message: "Medication marked as discontinued successfully." }` | 403, 404 | Ready (Soft delete) |
| `POST` | `/api/care-circles/:circleId/medications/:medicationId/doses` | Bearer | All Members | Params: `medicationId`<br>Body: `{ slot, scheduledDate?, status?, scheduledTime?, administeredAt?, quantityTaken?, notes?, skipReason? }` | 201 Created: `{ success: true, data: { doseLog, stockRemaining } }` | 400, 409 (`DOSE_ALREADY_LOGGED`), 404 | Ready (One-tap dose logger) |
| `GET` | `/api/care-circles/:circleId/medications/:medicationId/doses` | Bearer | All Members | Params: `medicationId`<br>Query: `page?`, `limit?` | 200 OK: `{ success: true, count, total, data: { doses } }` | 404 | Ready |
| `PATCH`| `/api/care-circles/:circleId/medications/:medicationId/refill` | Bearer | Caretakers, Doctors & the patient | Params: `medicationId`<br>Body: `{ quantity, packageSize?, pharmacy? }` | 200 OK: `{ success: true, data: { medicationId, stock } }` | 400, 403, 404 | Ready |
| `POST` / `DELETE` | `/api/care-circles/:circleId/medications/:medicationId/photo` | Bearer | Caretakers, Doctors & the patient | `POST`: `multipart/form-data`, one JPEG in `file` (small, the app shrinks it) | 200 OK: `{ success: true, data: { medication } }` with a new photo address | 400, 403, 404 | Ready |

### 4.7 Care Notes & Shift Handover (`/api/care-circles/:circleId/notes`)
| Method | URL Path | Auth | Roles | Request Body / Params | Success Response | Error Codes | Mobile Suitability |
|---|---|---|---|---|---|---|---|
| `POST` | `/api/care-circles/:circleId/notes` | Bearer | All Members | Body: `{ title?, content, category?, shift?, noteDate?, urgency?, vitalsSnapshot?: { bpSystolic, bpDiastolic, heartRate, bloodSugar, temperature, spO2 }, dietMood?: { appetite, mood, bowelMovement } }` | 201 Created: `{ success: true, data: { note } }` | 400 (validation), 403 | Ready |
| `GET` | `/api/care-circles/:circleId/notes` | Bearer | All Members | Query: `category`, `shift`, `urgency`, `author`, `date`, `isPinned`, `search`, `page`, `limit` | 200 OK: `{ success: true, count, total, data: { notes } }` | 403 | Ready |
| `GET` | `/api/care-circles/:circleId/notes/recent/handover` | Bearer | All Members | None | 200 OK: `{ success: true, data: { note } }` | 403 | Ready (Shift banner) |
| `GET` | `/api/care-circles/:circleId/notes/summary/daily` | Bearer | All Members | Query: `date?` (YYYY-MM-DD) | 200 OK: `{ success: true, data: { date, summary: { totalNotesCount, urgentNotesCount, handoverCount, vitalsLoggedCount, latestVitals } } }` | 403 | Ready |
| `GET` | `/api/care-circles/:circleId/notes/:noteId` | Bearer | All Members | Params: `noteId` | 200 OK: `{ success: true, data: { note } }` | 404 (`NOTE_NOT_FOUND`) | Ready |
| `PATCH`| `/api/care-circles/:circleId/notes/:noteId` | Bearer | Note Author or `MAIN_CARETAKER` / `SUB_CARETAKER` | Params: `noteId`<br>Body: `title`, `content`, `category`, `shift`, `noteDate`, `urgency`, `vitalsSnapshot`, `dietMood` (all optional)<br>A real change sets `editedAt` and `editedBy: { id, name }`; new title, text or urgency clears `acknowledgedBy`; becoming `URGENT` alerts the family | 200 OK: `{ success: true, data: { note } }` | 403 (`FORBIDDEN`), 404 | Ready |
| `PATCH`| `/api/care-circles/:circleId/notes/:noteId/pin` | Bearer | `MAIN_CARETAKER`, `SUB_CARETAKER`, `PAID_DOCTOR` | Params: `noteId`<br>Body: `{ isPinned: boolean }` | 200 OK: `{ success: true, data: { note } }` | 400, 403 (`FORBIDDEN`), 404 | Ready |
| `POST` | `/api/care-circles/:circleId/notes/:noteId/acknowledge` | Bearer | All Members | Params: `noteId` | 200 OK: `{ success: true, data: { note } }` | 404 (`NOTE_NOT_FOUND`) | Ready (Shift acknowledgement) |
| `DELETE`| `/api/care-circles/:circleId/notes/:noteId` | Bearer | Note Author or `MAIN_CARETAKER` / `SUB_CARETAKER` | Params: `noteId` | 200 OK: `{ success: true, data: { noteId } }` | 403 (`FORBIDDEN`), 404 | Ready |
| `POST` | `/api/care-circles/:circleId/notes/:noteId/files` | Bearer | Note Author or `MAIN_CARETAKER` / `SUB_CARETAKER` | `multipart/form-data`: a photo or voice message in `file` | `data: { note }` with `files` | 400, 403, 404, 409 (`TOO_MANY_FILES`) | Ready |
| `GET` | `/api/care-circles/:circleId/notes/:noteId/files/:fileId` | Bearer | All Members | Params | A short-lived link to the file | 404 | Ready |
| `DELETE` | `/api/care-circles/:circleId/notes/:noteId/files/:fileId` | Bearer | Note Author or `MAIN_CARETAKER` / `SUB_CARETAKER` | Params | `data: { note }` | 403, 404 | Ready |

### 4.8 Document Vault (`/api/care-circles/:circleId/documents`)
| Method | URL Path | Auth | Roles / Privacy | Request Body / Params | Success Response | Error Codes | Mobile Suitability |
|---|---|---|---|---|---|---|---|
| `POST` | `/api/care-circles/:circleId/documents/upload` | Bearer | All Members | `multipart/form-data`: `file` (binary), `title`, `description?`, `category?`, `privacyLevel?`, `documentNumber?`, `issuedDate?`, `expiryDate?`, `isEmergencyAccessible?`, `version?` | 201 Created: `{ success: true, data: { document } }` | 400 (`FILE_REQUIRED`, `FILE_TOO_LARGE`, `DANGEROUS_FILE_TYPE`, `CORRUPTED_OR_DISGUISED_FILE`, `INVALID_PRIVACY_COMBINATION`), 403 | Partially Implemented (Requires S3 bucket or `USE_MOCK_S3=true`) |
| `POST` | `/api/care-circles/:circleId/documents` | Bearer | All Members | JSON: `{ title, fileUrl, category?, privacyLevel?, description?, fileName?, fileType?, fileSizeBytes?, documentNumber?, issuedDate?, expiryDate?, isEmergencyAccessible?, tags?, version? }` | 201 Created: `{ success: true, data: { document } }` | 400 (`INVALID_PRIVACY_COMBINATION`), 403 | Ready (External Link / Reference mode) |
| `GET` | `/api/care-circles/:circleId/documents` | Bearer | Role-filtered (Strict PERSONAL check) | Query: `category`, `privacyLevel`, `isEmergency`, `search`, `page`, `limit` | 200 OK: `{ success: true, count, total, data: { documents } }` | 403 | Ready |
| `GET` | `/api/care-circles/:circleId/documents/emergency` | Bearer | All Members (Excludes non-uploader PERSONAL) | None | 200 OK: `{ success: true, count, data: { documents } }` | 403 | Ready (Emergency SOS vault card) |
| `GET` | `/api/care-circles/:circleId/documents/expiring` | Bearer | All Members | Query: `daysAhead?` (default 30) | 200 OK: `{ success: true, data: { expiringCount, expiredCount, expiringDocuments, expiredDocuments } }` | 403 | Ready |
| `GET` | `/api/care-circles/:circleId/documents/:docId` | Bearer | Role permission or Uploader | Params: `docId` | 200 OK: `{ success: true, data: { document } }` *(automatically appends VIEW action to auditLogs)* | 403 (`DOCUMENT_ACCESS_RESTRICTED`), 404 | Ready |
| `GET` | `/api/care-circles/:circleId/documents/:docId/download` | Bearer | Role permission or Uploader | Params: `docId`<br>Query: `inline?` (`true` for in-app preview) | 200 OK: `{ success: true, data: { downloadUrl, fileName, expiresInSeconds, expiresAt, isInline } }` | 403 (`DOCUMENT_ACCESS_RESTRICTED`, `DOCUMENT_QUARANTINED`), 404 | Ready |
| `PATCH`| `/api/care-circles/:circleId/documents/:docId` | Bearer | Uploader or `MAIN_CARETAKER` / `SUB_CARETAKER` (Non-PERSONAL) | Params: `docId`<br>Body: metadata updates | 200 OK: `{ success: true, data: { document } }` | 400, 403 (`DOCUMENT_PERSONAL_EDIT_RESTRICTED`), 404 | Ready |
| `DELETE`| `/api/care-circles/:circleId/documents/:docId` | Bearer | Uploader or `MAIN_CARETAKER` / `SUB_CARETAKER` (Non-PERSONAL) | Params: `docId` | 200 OK: `{ success: true, data: { docId } }` | 403 (`DOCUMENT_PERSONAL_DELETE_RESTRICTED`), 404 | Ready |
| `GET` | `/api/care-circles/:circleId/documents/:docId/audit-logs` | Bearer | Caretakers (`MAIN_CARETAKER`, `SUB_CARETAKER`) or Uploader for PERSONAL | Params: `docId` | 200 OK: `{ success: true, data: { docId, title, auditLogs: [{ user, action, performedAt, details }] } }` | 403, 404 | Ready |

### 4.9 Health & Symptom Tracker (`/api/care-circles/:circleId/health`)
*Note: This entire module is fully functional on the backend with production models, automated deviation detection, and clinical baselines, despite being a placeholder in the web frontend.*

| Method | URL Path | Auth | Roles | Request Body / Params | Success Response | Error Codes | Mobile Suitability |
|---|---|---|---|---|---|---|---|
| `POST` | `/api/care-circles/:circleId/health/vitals` | Bearer | All Members | Body: `{ vitalType, recordedAt?, measurements: { systolic?, diastolic?, pulse?, sugarLevel?, mealContext?, bpm?, spO2?, temperature?, temperatureUnit?, weight?, weightUnit?, respiratoryRate? }, notes?, deviceSource? }` | 201 Created: `{ success: true, data: { reading, alert: { isAbnormal, alertSeverity, reasons } } }` | 400 (validation of measurement ranges), 403 | Ready (Instant vital alert telemetry) |
| `GET` | `/api/care-circles/:circleId/health/vitals` | Bearer | All Members | Query: `vitalType`, `isAbnormal`, `startDate`, `endDate`, `limit`, `page` | 200 OK: `{ success: true, count, total, data: { vitals } }` | 403 | Ready |
| `GET` | `/api/care-circles/:circleId/health/vitals/alerts` | Bearer | All Members | Query: `severity?` (`WARNING`\|`CRITICAL`), `limit?` | 200 OK: `{ success: true, count, data: { alerts } }` | 403 | Ready (Red-flag vital alerts) |
| `GET` | `/api/care-circles/:circleId/health/vitals/trends` | Bearer | All Members | Query: `vitalType` (*required*), `days?` (default 30) | 200 OK: `{ success: true, data: { vitalType, days, count, baseline, stats: { min, max, avg, abnormalCount }, timeSeries: [{ date, values, isAbnormal }] } }` | 400 (`VITAL_TYPE_REQUIRED`), 403 | Ready (Biometric charts) |
| `GET` | `/api/care-circles/:circleId/health/vitals/:vitalId` | Bearer | All Members | Params: `vitalId` | 200 OK: `{ success: true, data: { reading } }` | 404 (`VITAL_NOT_FOUND`) | Ready |
| `PATCH`| `/api/care-circles/:circleId/health/vitals/:vitalId` | Bearer | Author, Caretakers, or `PAID_DOCTOR` | Params: `vitalId`<br>Body: `{ measurements?, notes? }` | 200 OK: `{ success: true, data: { reading } }` | 400, 403, 404 | Ready |
| `DELETE`| `/api/care-circles/:circleId/health/vitals/:vitalId` | Bearer | Author, Caretakers, or `PAID_DOCTOR` | Params: `vitalId` | 200 OK: `{ success: true, data: { vitalId } }` | 403, 404 | Ready |
| `POST` | `/api/care-circles/:circleId/health/symptoms` | Bearer | All Members | Body: `{ symptomCategory, symptomName, severity?, severityScore?, onsetTime?, durationHours?, isOngoing?, bodyLocation?, triggers?, notes? }` | 201 Created: `{ success: true, data: { symptom } }` | 400, 403 | Ready |
| `GET` | `/api/care-circles/:circleId/health/symptoms` | Bearer | All Members | Query: `category`, `severity`, `isOngoing`, `startDate`, `endDate`, `limit`, `page` | 200 OK: `{ success: true, count, total, data: { symptoms } }` | 403 | Ready |
| `GET` | `/api/care-circles/:circleId/health/symptoms/:symptomId`| Bearer | All Members | Params: `symptomId` | 200 OK: `{ success: true, data: { symptom } }` | 404 (`SYMPTOM_NOT_FOUND`) | Ready |
| `PATCH`| `/api/care-circles/:circleId/health/symptoms/:symptomId`| Bearer | Author, Caretakers, or `PAID_DOCTOR` | Params: `symptomId`<br>Body: updatable symptom fields | 200 OK: `{ success: true, data: { symptom } }` | 400, 403, 404 | Ready |
| `DELETE`| `/api/care-circles/:circleId/health/symptoms/:symptomId`| Bearer | Author, Caretakers, or `PAID_DOCTOR` | Params: `symptomId` | 200 OK: `{ success: true, data: { symptomId } }` | 403, 404 | Ready |
| `GET` | `/api/care-circles/:circleId/health/baseline` | Bearer | All Members | None | 200 OK: `{ success: true, isDefault: boolean, baseline: { bpSystolicMin, bpSystolicMax, heartRateMin, heartRateMax, bloodSugarFastingMin, ... criticalOverrides } }` | 403 | Ready |
| `PUT` | `/api/care-circles/:circleId/health/baseline` | Bearer | Caretakers & Doctors (`MAIN_CARETAKER`, `SUB_CARETAKER`, `PAID_DOCTOR`) | Body: `{ bpSystolicMin?, bpSystolicMax?, heartRateMin?, ..., criticalOverrides?: {}, notes? }` | 200 OK: `{ success: true, message: "Clinical baseline updated successfully.", baseline }` | 400 (`VALIDATION_ERROR` + `field` when lowest is not below highest, or outside the danger limits), 403 (`FORBIDDEN`) | Ready |
| `GET` | `/api/care-circles/:circleId/health/doctors-brief` | Bearer | All Members | Query: `days?` (default 30) | 200 OK: `{ success: true, data: { recipient, windowDays, activeMedications, vitalsSummary, abnormalAlerts, ongoingSymptoms, recentSymptoms, adherenceRate, recentNotes, baseline } }` | 403 | Ready (Doctor consultation export) |

---

### 4.9.1 SOS (`/api/care-circles/:circleId/sos`, all members)

| Method | Path | Body | Result |
|---|---|---|---|
| `POST` | `/` | `{ location?: { latitude, longitude, accuracy? } }` | 201 `data: { sos }`; everyone except the patient and the sender gets a push (type `SOS`, channel `sos`, `data.sosId`). While my alert is open, sending again returns it (200) and rings again at most once a minute |
| `GET` | `/` | – | `data: { alerts }`: open alerts of the last 24 hours |
| `GET` | `/:sosId` | – | `data: { sos }` with `sentBy`, `location`, `helpers: [{ user, at }]`, `resolvedAt`, `resolvedBy`. 404 `SOS_NOT_FOUND` |
| `PATCH` | `/:sosId/location` | `{ location }` | Only the sender. Send the alert first and the location when it is found |
| `POST` | `/:sosId/helping` | – | "I am coming" |
| `POST` | `/:sosId/resolve` | – | Any member. The others get `SOS_OVER` |

Alerts and their locations are deleted after 30 days.

### 4.9.5 Doctor visits (`/api/care-circles/:circleId/visits`)

All members can read. `MAIN_CARETAKER`, `SUB_CARETAKER`, `FAMILY_MEMBER` and `CARE_RECEIVER` (the patient) plan and change visits. Helpers and doctors can tick, add questions, write `doctorSaid` and set `status: "DONE"`. A `companion` who is the patient means they go alone.

| Method | Path | Body | Result |
|---|---|---|---|
| `GET` | `/` | – | `data: { visits }` |
| `POST` | `/` | `{ doctorName, date: "YYYY-MM-DD", time?: "HH:MM", place?, phone?, reason?, companion?, carry?: [{ key } or { text }], questions?: [{ text }] }`. Keys: `PRESCRIPTIONS`, `REPORTS`, `MEDICINES`, `READINGS`, `ID_CARD`, `INSURANCE`, `MONEY` | 201 `data: { visit }`. 400 `ASSIGNEE_NOT_MEMBER` when the companion is not in the family |
| `GET` | `/:visitId` | – | `data: { visit }`. 404 `VISIT_NOT_FOUND` |
| `PATCH` | `/:visitId` | The same fields, `status` (`PLANNED`, `DONE`, `CANCELLED`), `doctorSaid`, `editVersion?` | 409 `EDIT_CONFLICT` as in 4.9.2. Send the `_id` of carry and question entries that stay |
| `POST` | `/:visitId/questions` | `{ text }` | Adds one question. 409 `TOO_MANY_QUESTIONS` after 30 |
| `PATCH` | `/:visitId/items/:itemId` | `{ done }` | Ticks one thing to carry or one question |
| `DELETE` | `/:visitId` | – | Caretakers, or the person who added it. Its papers stay in the document vault |

**Visit requests to a doctor in CareOS.** Send `doctor` (user id of an active `PAID_DOCTOR` member; else 400 `DOCTOR_NOT_MEMBER`) when creating or changing a visit. The visit then has `request: { status: PENDING | ACCEPTED | RESCHEDULED | CANCELLED, note, answeredAt, fromDate, fromTime }` and the doctor gets a `VISIT_REQUEST` notification. When the family changes `doctor`, `date` or `time`, or plans a cancelled visit again, `request.status` goes back to `PENDING` and the doctor is asked again; when the family cancels, the doctor gets `VISIT_REQUEST` with `data.answer = CANCELLED`. `doctor: null` removes the link (`request.status` null).
`POST /api/care-circles/:circleId/visits/:visitId/answer` — only the linked doctor. Body `{ answer: ACCEPT | RESCHEDULE | CANCEL, note? (≤ 500), date + time? (RESCHEDULE), editVersion? }`. RESCHEDULE moves the visit (old day/time kept in `request.fromDate/fromTime`; 400 `DATE_IN_PAST`, `SAME_TIME`); CANCEL sets `status: CANCELLED`. 403 for anyone else, 409 `VISIT_NOT_PLANNED` when done or cancelled. Family, caretakers and helpers (not the patient or other doctors) get `VISIT_REPLY` with `data.answer`; the note is never in the push.

A photo of the prescription is a normal document (4.8): send `visitId` with the upload, list them with `?visit=<id>`.

### 4.9.7 Expenses (`/api/care-circles/:circleId/expenses`, main and second caretaker, family, patient)

Helpers and doctors get 403. All amounts are whole **paise** (₹250 = `25000`). `paidBy`, `shares[].user`, `settle[].from/to` are user ids; `people` has their names (`{ id, name, profilePhoto, active, isPatient }`, also people who left).

| Method | Path | Body | Answer |
|---|---|---|---|
| `GET` | `/?month=YYYY-MM` | – | `data: { month, firstMonth, total, byCategory: [{ category, amount }], paidBy: [{ user, amount }], settle: [{ from, to, amount }], expenses, people }`. Totals are of the month, without payments. `settle` (who gives whom how much) is from all months together |
| `POST` | `/` | `{ id?, amount, category, paidBy, splitBetween?: [userId], shares?: [{ user, amount }], date, note? }`. Categories: `MEDICINES`, `TESTS`, `DOCTOR`, `HELPER`, `TRAVEL`, `OTHER` | 201 `data: { expense, people }`. Sharing is optional: `shares` = own parts (70 / 30) in paise, `splitBetween` = equal parts, neither = the payer carries it all and nobody owes anything. Expenses have `shares` (always filled) and `equalParts`. 400 `PERSON_NOT_IN_FAMILY`, `SHARES_DO_NOT_ADD_UP`. The rest of the family and the patient get `EXPENSE_ADDED` |
| `POST` | `/payments` | `{ id?, from, to, amount, date }` | `from` gave money back to `to`. One of the two or a caretaker. Saved as an entry with `kind: "PAYMENT"`. The other one of the two gets `EXPENSE_ADDED` |
| `GET` | `/:expenseId` | – | `data: { expense, people }`. 404 `EXPENSE_NOT_FOUND` |
| `PATCH` | `/:expenseId` | The same fields, `editVersion?` | Caretakers, the payer, or who added it. 409 `EDIT_CONFLICT`. Payments cannot be changed, only deleted |
| `DELETE` | `/:expenseId` | – | The same people |
| `POST` / `DELETE` | `/:expenseId/bill` | multipart `file` (JPEG, PNG) | Photo of the bill, one per expense |
| `GET` | `/:expenseId/bill` | – | `data: { url, expiresAt }`, works for 15 minutes |

### 4.9.8 Daily routine (`/api/care-circles/:circleId/routine`)

One record per patient. Every member reads it; only people **with the patient** mark, change and delete (403 `WITH_PATIENT_ONLY`). The patient always can, doctors never; helpers can from the start, everybody else after a caretaker allowed it. `GET /api/care-circles` (with `memberId`) and the members of `GET /api/care-circles/:id` have `withPatient: { can, mode: ALWAYS\|TODAY\|OFF, until, asked }`.

| Method | Path | Body | Answer |
|---|---|---|---|
| `GET` | `/?date=YYYY-MM-DD` | – | `data: { date, entries, sleepBefore, plan }`. Entries (oldest first): `{ id, kind, what, how, at, date, by: { id, name } }`. `sleepBefore`: the last `SLEEP` entry of an earlier day, or null |
| `POST` | `/` | `{ id?, kind, what?, how?, at?, date }` | 201 `data: { entry }`; 200 with the saved one when somebody already marked this breakfast, lunch or dinner |
| `PATCH` / `DELETE` | `/:entryId` | `{ how?, at? }` | Caretakers or who marked it. 404 `ROUTINE_NOT_FOUND` |
| `POST` | `/ask` | – | "I am with the patient": the caretakers get `WITH_PATIENT_ASK` (at most every 10 minutes). Not for patient and doctor |
| `PUT` | `/with-patient/:memberId` | `{ mode: "ALWAYS" \| "TODAY" \| "OFF" }` | Caretakers, for themselves too; anybody may set `OFF` for themselves. `TODAY` ends at 4 AM Indian time. The person gets `WITH_PATIENT_ANSWER`. 400 `WITH_PATIENT_FIXED` for patient and doctor |
| `PUT` | `/plan` | `{ times: { BREAKFAST, LUNCH, SNACK, DINNER, WALK, SLEEP }, waterEvery, toiletEvery, waterGoal, editVersion? }` | `data: { plan }`. Caretakers, doctor, patient. Times `"HH:MM"` or null, hours 0 = off, `waterGoal` 0 = no number. 409 `EDIT_CONFLICT`. The phones ring by themselves; the server sends nothing |

| `kind` | `what` | `how` (optional) |
|---|---|---|
| `MEAL` | `BREAKFAST`, `LUNCH`, `SNACK`, `DINNER` | `ALL`, `HALF`, `LITTLE` |
| `WATER` (one glass) | – | – |
| `SLEEP` | `START`, `END` | `WELL`, `BADLY` |
| `TOILET` | – | `URINE`, `NORMAL`, `LOOSE`, `HARD` |
| `WALK` | – | `M10`, `M20`, `M30`, `M60` (minutes) |

### 4.9.9 "I am OK today" (`/api/care-circles/:circleId/checkin`)

The patient tells the family with one tap how they are; the family is alerted when nothing came by a set time. Every member reads it. Days and times are Indian ones. Entries are deleted after 30 days. Section `checkin` in `/changes`.

| Method | Path | Body | Answer |
|---|---|---|---|
| `GET` | `/` | – | `data: { today, entries, plan: { on, time, editVersion }, hasPatient }`. Entries of the last 7 days, newest first: `{ id, feeling, at, date }`. `hasPatient`: somebody uses CareOS with the role `CARE_RECEIVER` |
| `POST` | `/` | `{ id?, feeling, at? }` | Only the patient. `feeling`: `OK`, `UNWELL`, `CALL_ME`, `COME`, `NEED_THINGS`. 201 `data: { entry }`; 200 without a new alert for the same `id`, a second `OK` in a row on one day, or the same request within 10 minutes |
| `PUT` | `/plan` | `{ on, time, editVersion? }` | Caretakers and patient. `time` from `"06:00"` to `"19:59"`. 409 `EDIT_CONFLICT` |

- Each new message: push + bell entry `CHECK_IN` (`data.feeling`) to family, caretakers and helpers, not doctors. No push when it reaches the server more than 12 hours late. Everything but `OK` uses the Android channel `check_in`.
- The first message ever turns the plan on (10:00). Families that never used it get no alerts.
- `src/jobs/checkIns.js` (every 15 minutes, with the missed doses): `CHECK_IN_REMINDER` to the patient one hour before the time, `CHECK_IN_MISSED` to family, caretakers and helpers after it, each once a day and only when no message came that day.

### 4.9.10 Emergency QR card (`/api/care-circles/:circleId/emergency-card`)

Every member can `GET` it; only the patient (`CARE_RECEIVER`) can make, renew or turn it off (others get 403). The QR code contains `<WEB_APP_URL>/e/<token>`, a public page of the website.

| Method | Path | Answer |
|---|---|---|
| `GET` | `/` | `data: { card: { url, createdAt, lastOpenedAt } or null, info }`. `info` is exactly what the public page shows; `null` for everybody but the patient while there is no card |
| `POST` | `/` | Makes the card, or returns the one that exists. 503 `WEB_URL_NOT_CONFIGURED` when `WEB_APP_URL` is missing online |
| `POST` | `/new` | New code; the old one stops at once. 404 `CARD_NOT_FOUND` without a card |
| `DELETE` | `/` | Turns it off |

**Public, no login:**

- `GET /api/emergency/:token` → `data: { info: { name, photo, age, gender, bloodGroup, allergies, conditions, contacts[] { name, relationship, role, phone }, medicines[] { name, dosage, frequency, slots }, documents[] { id, title, category, issuedDate } } }`. Contacts: emergency contact, caretakers, family (not helpers and doctors), each number once.
- `GET /api/emergency/:token/documents/:docId` → 302 to the file (link works 15 minutes). Written into the history of the document as `EMERGENCY_ACCESS`.
- Documents: only those marked for emergencies **and** visible to the patient. Never `CARETAKERS_ONLY`, `DOCTOR_AND_CARETAKERS`, `PERSONAL`, infected or deleted ones.
- 404 `CARD_NOT_FOUND`: wrong code, turned off, renewed, or nobody uses CareOS as the patient any more.

### 4.9.6 Chat (`/api/care-circles/:circleId/chat`, all members)

Text messages and files. `:with` is `all` (everyone in the care circle) or the user id of one person (private: only the two of them get it from the API, not the main caretaker either).

| Method | Path | Body / query | Result |
|---|---|---|---|
| `GET` | `/` | – | `data: { chats, unreadCount }`. `chats[]`: `with, name, profilePhoto, role, active, lastMessage, unread`; `all` first (`name: null`), then people, newest chat first. Somebody who left stays with `active: false` when there are messages |
| `GET` | `/:with/messages` | `?before=<message id>` | `data: { messages, hasMore, pinned }`, newest first, 30 at a time; `pinned` (at most 3) only without `before`. `?files=1`: only messages with a photo, video or document (no `pinned`). `messages[]`: `id, text, file { kind, name, mimeType, size, durationSeconds, hasPreview } or null, sender { id, name }, createdAt`, `deleted, forwarded, pinned (for all), starred (only mine), replyTo { id, text, file, sender, createdAt, deleted } or null`, and on my own messages `status`: `SENT`, `DELIVERED` (their app has loaded it), `SEEN`. In the group: true for everybody who was a member when it was written |
| `POST` | `/:with/messages` | `{ text (1–2000), id? }`, `{ id, file: true }` after an upload, or `{ id?, forward: { from, messageId } }` (`from`: the chat it is in). `{ text, id?, share: { kind, id } }` shares a medicine, task, note, doctor visit, document or reading, see below. Optional `replyTo` (message id of this chat; left out when it was deleted meanwhile) | 201 `data: { message }`; 200 when this `id` is already saved. 404 `MEMBER_NOT_FOUND` for somebody who is not an active member, `MESSAGE_GONE` when the forwarded one is gone |
| `PATCH` | `/:with/messages/:id` | `{ starred }` and/or `{ pinned }` | Star: only for me. Pin: for everybody in the chat; a fourth pin takes the place of the oldest |
| `DELETE` | `/:with/messages/:id` | `?for=me\|everyone` | `everyone`: only my own (403 `NOT_YOUR_MESSAGE`), no time limit; text and file are really deleted, `deleted: true` is left |
| `GET` | `/:with/messages/:id/info` | – | `data: { sentAt, people[] }`: `id, name, profilePhoto, status, deliveredAt, seenAt`. For a message of somebody else only my own times. Times are `null` when it happened before they were kept (`ChatReceipt`) |
| `GET` | `/starred` | – | `data: { messages }`: my starred messages of all chats (at most 200), each with `with` |
| `POST` | `/:with/read` | `{ lastId }` | Everything up to this message is read. Changes the `chat` number in 4.9.2 only when the mark moved, so the writer's ticks change |

**Files** (`kind`: `PHOTO` jpg/png ≤ 10 MB, `VIDEO` mp4/m4v/3gp/mov/webm ≤ 50 MB, `DOCUMENT` pdf/doc/docx/xls/xlsx/txt ≤ 20 MB, `VOICE` m4a ≤ 10 MB) do not go through the API, because Vercel takes only 4.5 MB:

1. `POST /:with/files` `{ id, kind, name, size, durationSeconds?, preview? }` (`preview`: small JPEG from a video as base64, at most 200,000 characters) → `data: { uploadUrl, headers }`. `uploadUrl: null`: already there, go to step 3. 400 `UNSUPPORTED_FILE_TYPE`, 413 `FILE_TOO_LARGE`.
2. `PUT uploadUrl` with exactly these `headers` and the file as the body (15 minutes; other size or type: 403 from S3).
3. `POST /:with/messages` `{ id, file: true }`. The server checks size and content. 409 `FILE_NOT_UPLOADED`: start again at 1. 400 `CORRUPTED_OR_DISGUISED_FILE`.

`GET /:with/files/:messageId` → `data: { url, expiresAt }` (15 minutes); with `?preview=1` the small picture of a video (`file.hasPreview`). Every step can be repeated with the same `id`. Uploads that never become a message are deleted after 2 days (`src/jobs/chatUploads.js`, daily schedule).

- `GET /` also marks new messages as delivered to this person.
- The push of a message has `data.received`. The phone sends it back when the push arrives, also while the app is closed: `POST /api/notifications/received` with `{ token }`, no login. The writer then gets two ticks. With `device` (the push token) and `key` (`replyKey` from registering the device) it also returns `data.message`, so the phone can show the text; the push itself never has it.
- `POST /api/notifications/reply` with `{ token, device, key, id, text }`: an answer typed into the notification, no login. Also marks the chat as read. Refused after logging out.
- `PATCH .../messages/:id` with `{ reaction }`: one of 👍 ❤️ 😂 😮 😢 🙏, or `null` to take it away. One per person. Messages have `reactions: [{ emoji, id, name }]`.
- **Shared items:** `share.kind` is `MEDICINE`, `TASK`, `NOTE`, `VISIT`, `DOCUMENT` or `READING`, `share.id` its id in this care circle (else 404 `SHARED_ITEM_GONE`). `text` is still needed: it says the same in words for older apps and notifications. Messages (and `replyTo`) have `shared: { kind, id, item } or null`. `item` has the details as they are now, not as they were when it was sent; `id` and `item` are `null` when it was deleted since. `MEDICINE`: `name, dosage, form, foodTiming, schedule, status`; `TASK`: `title, category, status, dueDate, timeSlot, exactTime`; `NOTE`: `content, category, urgency, vitalsSnapshot, createdAt`; `VISIT`: `doctorName, date, time, place, status`; `DOCUMENT`: `title, category, privacyLevel`; `READING`: `vitalType, measurements, recordedAt, alertSeverity, abnormalReasons`. Only documents with `CIRCLE_WIDE` can be shared; when one is made private later, its card shows `null` like a deleted one.
- Messages to everyone are shown from the time the person joined (again) onwards.
- The others get a push `CHAT_MESSAGE` with `data: { circleId, chatId }` (`all`, or the user id of the sender). It never has the message in it, and there is no entry in `/api/notifications`.
- Messages are stored like other care data, not end-to-end encrypted. They stay when somebody deletes their account ("Deleted user") and are deleted with the care circle.
- Somebody who joined the group later does not see an older message inside an answer (`replyTo: null`).
- A forwarded file is stored once and deleted with the last message that has it.
- Tests: `server/test-chat.js`, `server/test-chat-actions.js`.

### 4.9.2 Live updates and edit conflicts

- `GET /api/care-circles/:circleId/changes` → `data: { changes: { circle, tasks, medications, notes, documents, health, sos, visits, chat, expenses } }`. Each number goes up with every successful save in that section. Open apps ask every 15 seconds (every 4 with a chat on the screen) and load again only the sections whose number changed.
- Tasks, medicines, notes, documents, the care circle (patient details) and the health baseline have `editVersion`. Send back the `editVersion` the form was filled from with `PATCH` / `PUT`. If somebody saved another edit meanwhile, the answer is 409 `EDIT_CONFLICT`: show the new version, then let the person edit again. Without `editVersion` nothing is checked (older apps).
- Only edits count. Giving a dose, marking a task done or a note as seen does not cause a conflict. Leave `stock.currentQuantity` out of a medicine edit when the person did not change it.

### 4.9.4 Search, last active and the weekly email
- `GET /api/care-circles/:circleId/search?q=` (all members, 2 to 80 letters, else 400 `VALIDATION_ERROR`) → `data: { notes, medications, documents }`, at most 20 of each. Every word must be found, in any order. Documents follow the same privacy rules as the document list. Stopped medicines are included, with their `status`.
- `members[].user.lastActiveAt` in `GET /api/care-circles/:circleId`: when that person last used the app or website, saved at most every 5 minutes, `null` when not known. Only there, not on notes or tasks.
- Weekly email: people who set `weeklyEmail: true` get one email on Sunday (`server/api/weekly-summary.mjs`, `server/src/jobs/weeklySummary.js`; runs at 10:00, 11:00, 12:00 and 13:00 Indian time, each run sends what is left). Numbers only, no medicine names, readings or notes. Not for patients and doctors, and not after a week in which nothing happened. Limit: `WEEKLY_EMAIL_LIMIT` (200 a day). Test: `node test-weekly-email.js`.
- Doctor's Brief: `vitalSummary[type].points` has the last readings (oldest first) for small charts, `baseline` the patient's normal ranges.

### 4.9.3 SMS follow-up for a missed dose

The missed-dose job also texts people who set `smsReminders` (verified number; not the patient or doctor) when a dose is still not marked 90 minutes late: one text per person and medicine time, at most 6 a day per person and `SMS_REMINDER_DAILY_LIMIT` for the server. Off until `MSG91_REMINDER_TEMPLATE_ID` is set (template with `##patient##` and `##time##`).

### 4.9.11 Audio and video calls (`/api/care-circles/:circleId/calls`, all members)

This server knows who is called and who answered. Sound and picture go from phone to phone through LiveKit and are never recorded. `GET /api/auth/options` has `calls: true` when it is set up; otherwise starting and answering give 503 `CALLS_NOT_CONFIGURED`.

| Method | Path | Body / query | Result |
|---|---|---|---|
| `POST` | `/` | `{ with: "all" \| user id, video }` | 201 `data: { call, room: { url, token } }`; 200 when this call is already going on (then you are in it). 409 `PERSON_BUSY` (they see a missed call), 404 `CALL_NOBODY` |
| `GET` | `/` | `?before=<call id>` | My calls, newest first, 30 at a time: `data: { calls, hasMore }`. Kept 30 days |
| `GET` | `/open` | – | Calls that ring for me and the group call I can join. Each has a `slip` for the phone |
| `GET` | `/:id` | – | `data: { call }` |
| `POST` | `/:id/answer` | – | `data: { call, room }`. Also to come back, or to join a group call later. 410 `CALL_OVER` |
| `POST` | `/:id/decline` | – | Not taken |
| `POST` | `/:id/leave` | – | Hang up. Before anybody answered it stops the ringing |
| `POST` | `/:id/alive` | – | Every 20 seconds during the call; who is silent for 75 seconds has left |

- `call`: `id, circleId, video, everyone, startedBy, people[] { id, name, profilePhoto, state, ringing }, createdAt, answeredAt, endedAt, ringSeconds`. `state`: `RINGING`, `JOINED`, `DECLINED`, `MISSED`, `BUSY`, `LEFT`.
- It rings for 45 seconds. With two people it is over when one leaves; in a group the others go on. Roles do not matter: every member can call every other member, and a call to everyone rings for all of them, doctors too. Nobody can be in two calls.
- `room` is for LiveKit (`livekit-client`); the ticket is for this person and this call only and is valid for 10 minutes to come in.
- Pushes: `CALL` (with `slip`, `seconds`, `video`, `everyone`), `CALL_STOPPED` (answered or declined on another phone, or the caller gave up) and `CALL_MISSED` (also in the bell list). Section `calls` in `/changes`.
- `POST /api/notifications/call` `{ call: slip, action: "ringing" | "accepting" | "decline" }`, no login: the phone itself while the app is closed. A slip cannot answer a call. Returns `data: { ringing, missed, photo }`.
- Test: `server/test-calls.js`.

### 4.10 Entries saved on the phone without internet

Safe to send late and more than once. Optional body fields:

| Request | Extra fields |
|---|---|
| `POST .../notes` | `id`, `writtenAt` |
| `POST .../health/vitals` | `id`, `recordedAt` |
| `POST .../health/symptoms` | `id`, `onsetTime` |
| `POST .../tasks` | `id` |
| `POST .../medications/:medicationId/doses` | `id`, `administeredAt` |
| `PATCH .../medications/doses/:doseLogId` | `administeredAt` |
| `PATCH .../tasks/:taskId/status` | `completedAt` |
| `POST .../chat/:with/messages` | `id` |

- `id`: 24 hex characters made on the phone; becomes the record's id. Sending the same `id` again returns the saved record (no second record, no second alert, stock counted once).
- Times are ISO. A missing or future time becomes "now".
- A dose already marked by somebody else still answers 409 `DOSE_ALREADY_LOGGED`. A task that is already done keeps the first person's name and time.
- Tests: `server/test-phone-entries.js`.

---

## 5. Data Models, Schemas & Domain Business Rules

### 5.1 Entities and Relationships

```
┌────────────────┐          ┌──────────────────────┐          ┌────────────────┐
│      User      │ 1──────* │  CareCircleMember    │ *──────1 │   CareCircle   │
└────────────────┘          └──────────────────────┘          └────────────────┘
         │                                                            │
         │ 1                                                          │ 1
         ▼ *                                                          ▼ 1
┌────────────────┐                                            ┌────────────────┐
│  RefreshToken  │                                            │  CareRecipient │
└────────────────┘                                            └────────────────┘
                                                                      │
                    ┌─────────────────────────┬───────────────────────┼─────────────────────────┐
                    │                         │                       │                         │
                    ▼ *                       ▼ *                     ▼ *                       ▼ *
            ┌───────────────┐         ┌───────────────┐       ┌───────────────┐         ┌───────────────┐
            │   CareTask    │         │  Medication   │       │   CareNote    │         │ CareDocument  │
            └───────────────┘         └───────────────┘       └───────────────┘         └───────────────┘
                                              │                                                 │
                                              ▼ *                                               ▼ *
                                      ┌───────────────┐                                 ┌───────────────┐
                                      │    DoseLog    │                                 │   AuditLog    │
                                      └───────────────┘                                 └───────────────┘
```

### 5.2 Key Domain Schemas & Constraints

#### 1. `User` (`server/src/models/User.js`)
- `name`: String, required, 2-100 chars, trimmed.
- `email`: String, required, unique, lowercase, trimmed, validated email regex, indexed.
- `passwordHash`: String, required, `select: false` (must use `.select("+passwordHash")` during login).
- `phone`: String, optional, null by default.
- `profilePhoto`: String, optional URL.
- `accountStatus`: Enum: `["active", "suspended", "pending"]`, default `"active"`.
- `lastLoginAt`: Date.

#### 2. `RefreshToken` (`server/src/models/RefreshToken.js`)
- `token`: String, required, unique, indexed.
- `userId`: ObjectId ref `User`, required, indexed.
- `expiresAt`: Date, TTL index `{ expires: 0 }` (MongoDB auto-deletes expired records).
- `revoked`: Boolean, default `false`, indexed.
- `revokedAt`: Date.
- `replacedByToken`: String.

#### 3. `CareRecipient` (`server/src/models/CareRecipient.js`)
- `fullName`: String, required, 2-100 chars.
- `dateOfBirth`: Date, optional.
- `gender`: Enum: `["male", "female", "other", "prefer_not_to_say"]`.
- `bloodGroup`: Enum: `["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-", "unknown"]`.
- `knownConditions`: Array of strings.
- `allergies`: Array of strings.
- `emergencyContact`: `{ name, relationship, phone }`.
- `profilePhoto`: String URL.

#### 4. `CareCircle` (`server/src/models/CareCircle.js`)
- `name`: String, required, 2-100 chars.
- `careRecipient`: ObjectId ref `CareRecipient`, required, indexed.
- `status`: Enum: `["ACTIVE", "ARCHIVED"]`, default `"ACTIVE"`.
- `createdBy`: ObjectId ref `User`, required.

#### 5. `CareCircleMember` (`server/src/models/CareCircleMember.js`)
- `careCircle`: ObjectId ref `CareCircle`, required.
- `user`: ObjectId ref `User`, required.
- `role`: Enum: `["MAIN_CARETAKER", "SUB_CARETAKER", "FAMILY_MEMBER", "CARE_RECEIVER", "PAID_DOCTOR", "PAID_CARETAKER"]`.
- `membershipStatus`: Enum: `["ACTIVE", "INACTIVE", "SUSPENDED"]`, default `"ACTIVE"`.
- **Compound Unique Index:** `{ careCircle: 1, user: 1 }` (guarantees a user cannot have duplicate memberships in the same circle).

#### 6. `CareCircleInvitation` (`server/src/models/CareCircleInvitation.js`)
- `careCircle`: ObjectId ref `CareCircle`, required.
- `invitedBy`: ObjectId ref `User`, required.
- `email`: String, required, lowercase, trimmed.
- `role`: Enum: `["SUB_CARETAKER", "FAMILY_MEMBER", "PAID_DOCTOR", "PAID_CARETAKER"]`.
- `tokenHash`: String, SHA-256 hash of the 32-byte raw token, unique, `select: false`.
- `expiresAt`: Date (defaults to 48 hours).
- `status`: Enum: `["PENDING", "ACCEPTED", "EXPIRED", "REVOKED"]`, default `"PENDING"`.

#### 7. `CareTask` (`server/src/models/CareTask.js`)
- `careCircle`: ObjectId ref `CareCircle`, required, indexed.
- `careRecipient`: ObjectId ref `CareRecipient`, required.
- `title`: String, required, 2-200 chars.
- `category`: Enum: `["MEDICATION", "VITALS", "MEALS", "MOBILITY", "APPOINTMENT", "ERRAND", "HYGIENE", "GENERAL"]`.
- `priority`: Enum: `["LOW", "MEDIUM", "HIGH", "URGENT"]`.
- `status`: Enum: `["PENDING", "IN_PROGRESS", "COMPLETED", "CANCELLED"]`.
- `dueDate`: String, format `YYYY-MM-DD`, required, indexed.
- `timeSlot`: Enum: `["morning", "afternoon", "evening", "night", "anytime"]`.
- `exactTime`: String (e.g. `"08:00"`).
- `assignedTo`: ObjectId ref `User` or `null` (null = shared/anyone).
- `completedBy`: ObjectId ref `User`, set on completion.
- `completedAt`: Date, set on completion.
- `completionNotes`: String max 500 chars.

#### 8. `Medication` & `DoseLog` (`server/src/models/Medication.js`, `DoseLog.js`)
- **Medication:**
  - `name`: String, required.
  - `dosage`: String, required (e.g. `"500mg"`).
  - `form`: Enum: `["tablet", "capsule", "syrup", "injection", "drops", "ointment", "inhaler", "powder", "other"]`.
  - `frequency`: Enum: `["once_daily", "twice_daily", "thrice_daily", "four_times_daily", "as_needed", "every_other_day", "weekly", "custom"]`.
  - `schedule`: Array of `{ slot: ("morning"|"afternoon"|"evening"|"night"|"as_needed"), time: "08:00", doseQuantity: 1, instructions: "Take with food" }`.
  - `foodTiming`: Enum: `["with_meal", "before_meal", "after_meal", "empty_stomach", "no_restriction"]`.
  - `stock`: `{ tracked: boolean, currentQuantity: number, unit: string, lowStockThreshold: number, packageSize: number, pharmacy: string }`.
  - `status`: Enum: `["ACTIVE", "PAUSED", "DISCONTINUED"]`.
- **DoseLog:**
  - `medication`: ObjectId ref `Medication`, required.
  - `scheduledDate`: String format `YYYY-MM-DD`, required.
  - `slot`: Enum: `["morning", "afternoon", "evening", "night", "as_needed"]`.
  - `status`: Enum: `["TAKEN", "SKIPPED", "MISSED", "RESCHEDULED"]`.
  - `quantityTaken`: Number, default `1`.
  - `stockDeducted`: Boolean.
  - **Compound Unique Index:** `{ medication: 1, scheduledDate: 1, slot: 1 }` with partial filter `{ slot: { $ne: "as_needed" } }`. Prevents double logging of the same scheduled slot on the same day.

#### 9. `CareNote` (`server/src/models/CareNote.js`)
- `author`: ObjectId ref `User`, required.
- `category`: Enum: `["GENERAL", "HANDOVER", "VITALS_DIET", "NIGHT_ROUTINE", "INCIDENT", "MEDICATION_OBSERVATION", "DOCTOR_VISIT"]`.
- `shift`: Enum: `["morning", "afternoon", "evening", "night", "none"]`.
- `noteDate`: String format `YYYY-MM-DD`, required.
- `content`: String, required, 2-3000 chars.
- `urgency`: Enum: `["NORMAL", "IMPORTANT", "URGENT"]`.
- `vitalsSnapshot`: Embedded numbers `{ bpSystolic, bpDiastolic, heartRate, bloodSugar, temperature, spO2 }`.
- `dietMood`: Embedded `{ appetite: ("poor"|"fair"|"good"|"excellent"), mood: ("calm"|"happy"|"anxious"|"irritable"|"confused"|"tired"), bowelMovement: ("none"|"normal"|"loose"|"constipated") }`.
- `acknowledgedBy`: Array of `{ user: ObjectId, acknowledgedAt: Date }`.
- `isPinned`: Boolean.

#### 10. `CareDocument` (`server/src/models/CareDocument.js`)
- `uploadedBy`: ObjectId ref `User`, required.
- `title`: String, required.
- `category`: Enum: `["INSURANCE", "PRESCRIPTION", "LAB_REPORT", "DISCHARGE_SUMMARY", "GOVERNMENT_ID", "LEGAL_FINANCIAL", "OTHER"]`.
- `privacyLevel`: Enum:
  - `CIRCLE_WIDE`: All active circle members can access.
  - `FAMILY_ONLY`: Accessible to `MAIN_CARETAKER`, `SUB_CARETAKER`, `FAMILY_MEMBER`, `CARE_RECEIVER`.
  - `DOCTOR_AND_CARETAKERS`: Accessible to `MAIN_CARETAKER`, `SUB_CARETAKER`, `PAID_DOCTOR`.
  - `CARETAKERS_ONLY`: Accessible to `MAIN_CARETAKER`, `SUB_CARETAKER`.
  - `EMERGENCY_SOS`: All members can access during emergencies.
  - `PERSONAL`: **Strictly uploader-only**. Even `MAIN_CARETAKER` cannot view, edit, or download.
- `storageProvider`: Enum: `["S3", "EXTERNAL_URL"]`.
- `s3Key`: Hierarchical key in bucket.
- `isEmergencyAccessible`: Boolean (cannot be true if `privacyLevel === 'PERSONAL'`).
- `auditLogs`: Array of `{ user, action, performedAt, details }`.

#### 11. `VitalReading`, `SymptomLog`, `ClinicalBaseline`
- **VitalReading:** Supports `BLOOD_PRESSURE` (systolic, diastolic, pulse), `BLOOD_SUGAR` (sugarLevel, mealContext), `HEART_RATE` (bpm), `OXYGEN_SATURATION` (spO2), `TEMPERATURE` (temperature, unit F/C), `WEIGHT` (weight, unit kg/lbs), `RESPIRATORY_RATE`. Automatically evaluates readings against `ClinicalBaseline` thresholds and sets `isAbnormal: true`, `alertSeverity: ("NORMAL"|"WARNING"|"CRITICAL")`, and `abnormalReasons: []`.
- **SymptomLog:** Categories: `PAIN`, `DIZZINESS`, `FATIGUE`, `NAUSEA`, `BREATHING_DIFFICULTY`, `FEVER`, `HEADACHE`, `DIGESTIVE_ISSUE`, `MOOD_ALTERATION`, `INSOMNIA`, `CONFUSION`, `MOBILITY_ISSUE`, `OTHER`. Severity: `MILD`, `MODERATE`, `SEVERE`, `CRITICAL`.
- **ClinicalBaseline:** Circle-specific baseline thresholds for all vitals + red-line critical override limits. Unique per circle + recipient.

### 5.3 Business Rules Mobile Must Preserve
1. **Circle-Scoped Isolation:** All domain entities (`CareTask`, `Medication`, `CareNote`, `CareDocument`, `VitalReading`, `SymptomLog`) require `careCircle` in their route path (`/api/care-circles/:circleId/...`). Mobile must maintain the currently selected `circleId` in global state and attach it to all API calls.
2. **Atomic Circle Creation:** When creating a circle, the creator is automatically assigned `MAIN_CARETAKER` inside a MongoDB transaction. Clients cannot submit or alter their initial role.
3. **Role Enforcement on Medications:** Only `MAIN_CARETAKER`, `SUB_CARETAKER`, `PAID_DOCTOR` and `CARE_RECEIVER` can create, update, or discontinue medications, or refill stock. Any member can log a dose administration (`POST .../doses`).
4. **Dose Idempotency & Stock:** Logging a dose as `TAKEN` automatically deducts the prescribed quantity from `stock.currentQuantity`. Re-logging the same scheduled slot on the same day is blocked with `409 DOSE_ALREADY_LOGGED`, also when two people tap at the same moment (unique database index); stock is reduced only for the dose that was saved.
5. **Document Privacy Hierarchy:** Mobile must enforce visibility according to `privacyLevel`. Documents with `PERSONAL` privacy must never be shown to anyone other than the uploader. A document cannot be both `PERSONAL` and `isEmergencyAccessible: true`.
6. **Task Deletion Guard:** Only the user who created a task or a Caretaker (`MAIN_CARETAKER`, `SUB_CARETAKER`) can delete a task.
7. **Clinical Baseline Editing:** Only Caretakers and Doctors can update the `ClinicalBaseline`.

---

## 6. Mobile Networking Requirements & Device Connectivity

### 6.1 Host Reachability Matrix

| Development Environment | Backend URL Scheme | Target Address | Notes |
|---|---|---|---|
| **Android Emulator** | `http://10.0.2.2:5000` | Loopback alias for host PC | `127.0.0.1` inside emulator refers to emulator's internal loopback. Must use `10.0.2.2`. |
| **iOS Simulator** | `http://127.0.0.1:5000` or `http://localhost:5000` | Host PC localhost | iOS simulator shares the network stack with the macOS host. |
| **Physical Device (Expo Go / Dev Client)** | `http://<HOST_LAN_IP>:5000` (e.g. `http://192.168.1.50:5000`) | Host PC Wi-Fi IPv4 | Phone and PC must be on the exact same Wi-Fi subnet. Windows Firewall must allow port 5000. |
| **Staging / Production** | `https://api.careos.example.com` | Reverse Proxy / Load Balancer | HTTPS TLS 1.3 termination, valid CA certificate. |

### 6.2 Host Interface Binding
In [`server/server.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/server.js#L67), the server starts with:
```javascript
app.listen(PORT, () => {
  console.log(`CareOS Backend Server running on port ${PORT}`);
});
```
Because no specific host IP is passed, Node.js binds to `0.0.0.0` (all IPv4 interfaces). This means the server is already reachable over LAN and from Android emulators without requiring changes to `server.js`.

### 6.3 Android Cleartext HTTP Restrictions
Starting with Android 9 (API 28), Android blocks cleartext (`http://`) network traffic by default:
- **Expo Configuration (`app.json`):**
  For standalone dev builds or bare React Native, ensure cleartext traffic is enabled in your mobile app configuration during development:
  ```json
  {
    "expo": {
      "android": {
        "usesCleartextTraffic": true
      }
    }
  }
  ```
- Failure to configure this will cause all fetch calls to `http://10.0.2.2:5000` or LAN IPs to throw `Network request failed` without reaching the server.

### 6.4 Handling File Uploads in React Native
For binary file uploads to `/api/care-circles/:circleId/documents/upload`:
- The backend expects `multipart/form-data` with the file attached under the field name `"file"`.
- In React Native / Expo, construct a `FormData` object with the file URI:
  ```typescript
  const formData = new FormData();
  formData.append('file', {
    uri: fileAsset.uri,
    name: fileAsset.name || 'document.pdf',
    type: fileAsset.mimeType || 'application/pdf',
  } as any);
  formData.append('title', 'Blood Test Report');
  formData.append('category', 'LAB_REPORT');
  formData.append('privacyLevel', 'CIRCLE_WIDE');

  const response = await fetch(`${API_BASE_URL}/api/care-circles/${circleId}/documents/upload`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      // Do NOT set Content-Type header manually; fetch will automatically generate the multipart boundary
    },
    body: formData,
  });
  ```

### 6.5 Handling S3 Presigned URLs on Mobile
- When accessing document files, call `GET /api/care-circles/:circleId/documents/:docId/download`.
- The backend returns a temporary AWS S3 presigned URL (valid for 300 seconds).
- Mobile apps can display this URL directly in an image component, WebView, or pass it to `expo-file-system` to download:
  ```typescript
  const { data } = await api.get(`/api/care-circles/${circleId}/documents/${docId}/download?inline=true`);
  const downloadUrl = data.data.downloadUrl;
  // Use downloadUrl directly (e.g. Image source or FileSystem.downloadAsync)
  ```

---

## 7. End-to-End Request & Response Flow Examples

### 7.1 Authentication Flow (Login & Refresh)

#### Request: User Login
```http
POST /api/auth/login HTTP/1.1
Host: 10.0.2.2:5000
Content-Type: application/json

{
  "email": "caretaker@example.com",
  "password": "SecurePassword123!"
}
```

#### Response (200 OK)
```json
{
  "success": true,
  "message": "Login successful.",
  "data": {
    "user": {
      "id": "670f2a1b9c3d4e0012ab34cd",
      "name": "Rahul Sharma",
      "email": "caretaker@example.com",
      "phone": "+919876543210",
      "profilePhoto": null,
      "accountStatus": "active",
      "lastLoginAt": "2026-10-16T05:00:00.000Z",
      "createdAt": "2026-10-15T12:00:00.000Z",
      "updatedAt": "2026-10-16T05:00:00.000Z"
    },
    "tokens": {
      "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI2NzBmMmExYjljM2Q0ZTAwMTJhYjM0Y2QiLCJlbWFpbCI6ImNhcmV0YWtlckBleGFtcGxlLmNvbSIsImp0aSI6ImFlMDY4Y2I2LTM4OTYtNDRhYi1hY2ZkLWVmYmE2MTgyODExOSIsInR5cGUiOiJhY2Nlc3MiLCJpYXQiOjE3MjkwNzQ2MDAsImV4cCI6MTcyOTA3NTUwMH0.SIGNATURE",
      "refreshToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI2NzBmMmExYjljM2Q0ZTAwMTJhYjM0Y2QiLCJqdGkiOiJmMWRjZjQ3MS1jMGRhLTQ4MTctOGM0OS1kM2IxZjc4OGFkZmUiLCJ0eXBlIjoicmVmcmVzaCIsImlhdCI6MTcyOTA3NDYwMCwiZXhwIjoxNzI5Njc5NDAwfQ.SIGNATURE",
      "expiresIn": "15m"
    }
  }
}
```

#### Request: Token Refresh (When Access Token Expires)
```http
POST /api/auth/refresh HTTP/1.1
Host: 10.0.2.2:5000
Content-Type: application/json

{
  "refreshToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI2NzBmMmExYjljM2Q0ZTAwMTJhYjM0Y2Qi..."
}
```

#### Response (200 OK)
```json
{
  "success": true,
  "message": "Tokens refreshed successfully.",
  "data": {
    "tokens": {
      "accessToken": "<new_jwt_access_token>",
      "refreshToken": "<new_rotated_jwt_refresh_token>",
      "expiresIn": "15m"
    }
  }
}
```

---

### 7.2 Fetching Care Circles & Switching Context

#### Request: Get All Circles for User
```http
GET /api/care-circles HTTP/1.1
Host: 10.0.2.2:5000
Authorization: Bearer <access_token>
```

#### Response (200 OK)
```json
{
  "success": true,
  "count": 1,
  "data": [
    {
      "id": "670f2b349c3d4e0012ab34df",
      "name": "Papa's Care Circle",
      "status": "ACTIVE",
      "role": "MAIN_CARETAKER",
      "membershipStatus": "ACTIVE",
      "joinedAt": "2026-10-15T12:05:00.000Z",
      "createdAt": "2026-10-15T12:05:00.000Z",
      "careRecipient": {
        "_id": "670f2b349c3d4e0012ab34de",
        "fullName": "Ram Sharma",
        "dateOfBirth": "1954-05-12T00:00:00.000Z",
        "gender": "male",
        "bloodGroup": "O+",
        "knownConditions": ["Hypertension", "Type 2 Diabetes"],
        "allergies": ["Penicillin"],
        "profilePhoto": null
      }
    }
  ]
}
```

---

### 7.3 Tasks: Create & Complete Status Flow

#### Request: Create a Task
```http
POST /api/care-circles/670f2b349c3d4e0012ab34df/tasks HTTP/1.1
Host: 10.0.2.2:5000
Authorization: Bearer <access_token>
Content-Type: application/json

{
  "title": "Check morning blood pressure",
  "category": "VITALS",
  "priority": "HIGH",
  "dueDate": "2026-10-16",
  "timeSlot": "morning",
  "exactTime": "08:30",
  "assignedTo": "670f2a1b9c3d4e0012ab34cd",
  "location": "Living room recliner"
}
```

#### Response (201 Created)
```json
{
  "success": true,
  "message": "Care task created successfully.",
  "data": {
    "task": {
      "id": "670f30129c3d4e0012ab3501",
      "careCircle": "670f2b349c3d4e0012ab34df",
      "careRecipient": "670f2b349c3d4e0012ab34de",
      "title": "Check morning blood pressure",
      "description": null,
      "category": "VITALS",
      "priority": "HIGH",
      "status": "PENDING",
      "dueDate": "2026-10-16",
      "timeSlot": "morning",
      "exactTime": "08:30",
      "assignedTo": {
        "_id": "670f2a1b9c3d4e0012ab34cd",
        "name": "Rahul Sharma",
        "email": "caretaker@example.com"
      },
      "location": "Living room recliner",
      "completedBy": null,
      "completedAt": null,
      "completionNotes": null,
      "createdBy": {
        "_id": "670f2a1b9c3d4e0012ab34cd",
        "name": "Rahul Sharma",
        "email": "caretaker@example.com"
      },
      "createdAt": "2026-10-16T05:30:00.000Z",
      "updatedAt": "2026-10-16T05:30:00.000Z"
    }
  }
}
```

#### Request: Mark Task as Completed
```http
PATCH /api/care-circles/670f2b349c3d4e0012ab34df/tasks/670f30129c3d4e0012ab3501/status HTTP/1.1
Host: 10.0.2.2:5000
Authorization: Bearer <access_token>
Content-Type: application/json

{
  "status": "COMPLETED",
  "completionNotes": "BP was 126/82 mmHg, normal"
}
```

#### Response (200 OK)
```json
{
  "success": true,
  "message": "Task status updated to COMPLETED.",
  "data": {
    "task": {
      "id": "670f30129c3d4e0012ab3501",
      "status": "COMPLETED",
      "completedBy": {
        "_id": "670f2a1b9c3d4e0012ab34cd",
        "name": "Rahul Sharma",
        "email": "caretaker@example.com"
      },
      "completedAt": "2026-10-16T06:00:00.000Z",
      "completionNotes": "BP was 126/82 mmHg, normal"
    }
  }
}
```

---

### 7.4 Medications: Schedule View & Dose Recording Flow

#### Request: Get Today's Daily Schedule
```http
GET /api/care-circles/670f2b349c3d4e0012ab34df/medications/schedule/today?date=2026-10-16 HTTP/1.1
Host: 10.0.2.2:5000
Authorization: Bearer <access_token>
```

#### Response (200 OK)
```json
{
  "success": true,
  "data": {
    "date": "2026-10-16",
    "summary": {
      "totalScheduledCount": 3,
      "totalCompletedCount": 1,
      "totalSkippedCount": 0,
      "pendingCount": 2,
      "adherenceRate": 33
    },
    "timeline": {
      "morning": {
        "slot": "morning",
        "label": "Morning",
        "scheduledTime": "08:00",
        "status": "COMPLETED",
        "items": [
          {
            "medicationId": "670f34009c3d4e0012ab3610",
            "name": "Metformin",
            "genericName": "Metformin Hydrochloride",
            "dosage": "500mg",
            "form": "tablet",
            "doseQuantity": 1,
            "scheduledTime": "08:00",
            "instructions": "Take with breakfast",
            "foodTiming": "with_meal",
            "stockRemaining": 42,
            "isLogged": true,
            "logStatus": "TAKEN",
            "doseLog": {
              "_id": "670f35109c3d4e0012ab3625",
              "status": "TAKEN",
              "administeredAt": "2026-10-16T08:15:00.000Z",
              "administeredBy": {
                "_id": "670f2a1b9c3d4e0012ab34cd",
                "name": "Rahul Sharma"
              }
            }
          }
        ]
      },
      "afternoon": { "slot": "afternoon", "label": "Afternoon", "items": [], "status": "EMPTY" },
      "evening": { "slot": "evening", "label": "Evening", "items": [], "status": "EMPTY" },
      "night": {
        "slot": "night",
        "label": "Night",
        "scheduledTime": "20:30",
        "status": "PENDING",
        "items": [
          {
            "medicationId": "670f34009c3d4e0012ab3610",
            "name": "Metformin",
            "dosage": "500mg",
            "doseQuantity": 1,
            "scheduledTime": "20:30",
            "isLogged": false,
            "logStatus": "PENDING"
          }
        ]
      },
      "as_needed": { "slot": "as_needed", "label": "As Needed", "items": [], "status": "EMPTY" }
    }
  }
}
```

#### Request: Record Dose Administration
```http
POST /api/care-circles/670f2b349c3d4e0012ab34df/medications/670f34009c3d4e0012ab3610/doses HTTP/1.1
Host: 10.0.2.2:5000
Authorization: Bearer <access_token>
Content-Type: application/json

{
  "slot": "night",
  "scheduledDate": "2026-10-16",
  "status": "TAKEN",
  "quantityTaken": 1,
  "notes": "Administered after dinner"
}
```

#### Response (201 Created)
```json
{
  "success": true,
  "message": "Dose recorded as TAKEN successfully.",
  "data": {
    "doseLog": {
      "id": "670f38509c3d4e0012ab3690",
      "medication": {
        "_id": "670f34009c3d4e0012ab3610",
        "name": "Metformin",
        "dosage": "500mg",
        "form": "tablet"
      },
      "scheduledDate": "2026-10-16",
      "slot": "night",
      "status": "TAKEN",
      "quantityTaken": 1,
      "stockDeducted": true,
      "administeredBy": {
        "_id": "670f2a1b9c3d4e0012ab34cd",
        "name": "Rahul Sharma"
      },
      "administeredAt": "2026-10-16T20:35:00.000Z"
    },
    "stockRemaining": 41
  }
}
```

---

### 7.5 Health Tracker: Log Vital Sign with Automated Deviation Alert

#### Request: Log Blood Pressure Reading
```http
POST /api/care-circles/670f2b349c3d4e0012ab34df/health/vitals HTTP/1.1
Host: 10.0.2.2:5000
Authorization: Bearer <access_token>
Content-Type: application/json

{
  "vitalType": "BLOOD_PRESSURE",
  "measurements": {
    "systolic": 182,
    "diastolic": 104,
    "pulse": 88
  },
  "notes": "Patient reported slight headache",
  "deviceSource": "Omron M3"
}
```

#### Response (201 Created)
```json
{
  "success": true,
  "message": "Vital reading logged successfully.",
  "data": {
    "reading": {
      "id": "670f41209c3d4e0012ab3740",
      "vitalType": "BLOOD_PRESSURE",
      "recordedAt": "2026-10-16T09:00:00.000Z",
      "measurements": {
        "systolic": 182,
        "diastolic": 104,
        "pulse": 88
      },
      "isAbnormal": true,
      "alertSeverity": "CRITICAL",
      "abnormalReasons": [
        "Systolic BP (182 mmHg) exceeds critical threshold (180 mmHg)"
      ],
      "notes": "Patient reported slight headache",
      "deviceSource": "Omron M3"
    },
    "alert": {
      "isAbnormal": true,
      "alertSeverity": "CRITICAL",
      "reasons": [
        "Systolic BP (182 mmHg) exceeds critical threshold (180 mmHg)"
      ]
    }
  }
}
```
*(Mobile can immediately present a high-priority red alert modal advising immediate caregiver intervention).*

---

## 8. Feature Readiness & Known Limitations

| Module / Feature | Backend Readiness Status | Evidence in Codebase | Mobile Implementation Action |
|---|---|---|---|
| **Authentication & Tokens** | **Ready for Integration** | [`auth.routes.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/routes/auth.routes.js), [`auth.controller.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/controllers/auth.controller.js), `test-auth.js` | Implement login, register, token rotation, and Expo SecureStore persistence. |
| **Care Circles & RBAC** | **Ready for Integration** | [`careCircle.routes.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/routes/careCircle.routes.js), [`circleAuth.middleware.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/middleware/circleAuth.middleware.js) | Circle picker, circle creation wizard, and role-based feature gating. |
| **Invitations & Onboarding** | **Ready for Integration** | [`invitation.routes.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/routes/invitation.routes.js), [`invitation.controller.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/controllers/invitation.controller.js) | Deep-link handling for `careos://invite/:token` or universal links. |
| **Care Tasks & Workload** | **Ready for Integration** | [`careTask.routes.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/routes/careTask.routes.js), [`careTask.controller.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/controllers/careTask.controller.js) | Task list with filters, quick status completion, today timeline view. |
| **Medication Schedules & Doses** | **Ready for Integration** | [`medication.routes.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/routes/medication.routes.js), [`medication.controller.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/controllers/medication.controller.js) | Daily schedule, 1-tap dose logger, stock level badges, adherence charts. |
| **Care Notes & Shift Handover** | **Ready for Integration** | [`careNote.routes.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/routes/careNote.routes.js), [`careNote.controller.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/controllers/careNote.controller.js) | Feed of care notes, shift handover banner, note pinning, acknowledgement. |
| **Health Tracker (Vitals & Symptoms)** | **Ready for Integration** | [`healthTracker.routes.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/routes/healthTracker.routes.js), [`healthTracker.controller.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/controllers/healthTracker.controller.js) | Full vital and symptom tracking, automatic critical alerts, doctor's brief. |
| **Document Vault (External URL Mode)**| **Ready for Integration** | [`careDocument.routes.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/routes/careDocument.routes.js), [`careDocument.controller.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/controllers/careDocument.controller.js) | View document metadata, link references, emergency SOS documents. |
| **Document Vault (S3 Binary Upload)** | **Partially Implemented / Requires Verification** | [`s3.util.js`](file:///c:/Users/mohan/OneDrive/Desktop/CareOs/server/src/utils/s3.util.js), `multer` memory storage | Code is complete, but requires valid AWS S3/KMS credentials or `USE_MOCK_S3=true` in local `.env`. |
| **Push Notifications & In-App Alerts**| **Placeholder / Unavailable** | Web UI has placeholder slice (`/notifications`); no backend model or route exists. | Do not attempt to integrate notification endpoints yet. Use local device scheduling (`expo-notifications`) for pill alarms. |
| **Real-Time Synchronization** | **Placeholder / Unavailable** | No WebSockets or Socket.IO in `server.js` or `package.json`. | Rely on REST pull/polling and React Query refetch-on-focus. |
| **Settings Slice** | **Placeholder in Web UI** | Web UI has placeholder slice; backend supports user profile via `/api/auth/me`. | Profile view can be populated from `/api/auth/me`. |

---

## 9. Testing Verification & Integration Roadmap

### 9.1 Verification of Backend API Contract
Before developing each mobile feature, verify the contract by running the matching standalone test suite from `server/`:

```bash
cd server
node test-auth.js              # Validates register, login, refresh, me
node test-care-circle.js       # Validates circle creation, member roles
node test-care-tasks.js        # Validates task assignment and status updates
node test-medications.js       # Validates schedules, doses, stock deductions
node test-care-notes.js        # Validates handovers, vitals snapshots, pinning
node test-health-tracker.js    # Validates vital alerts, baselines, symptoms
node test-care-documents.js    # Validates vault privacy, emergency access, audit logs
node test-care-documents-s3.js # Validates S3 uploads (requires USE_MOCK_S3=true or AWS)
```

### 9.2 Recommended Mobile Integration Phasing

```
┌─────────────────────────────────────────────────────────────┐
│  Phase 1: Foundation (Auth & Secure Store)                  │
│  - Axios/Fetch wrapper with 401 refresh queue               │
│  - expo-secure-store for accessToken & refreshToken         │
│  - Login, Register, Logout screens                         │
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────┐
│  Phase 2: Care Circle Context & Onboarding                  │
│  - Fetch circles via GET /api/care-circles                  │
│  - Circle switcher in drawer/header                         │
│  - Create Circle wizard with recipient details              │
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────┐
│  Phase 3: Daily Routine (Meds & Tasks)                      │
│  - GET /api/care-circles/:id/medications/schedule/today     │
│  - 1-tap dose logger (TAKEN / SKIPPED)                      │
│  - GET /api/care-circles/:id/tasks/summary/today            │
│  - Task checkbox status toggle (PATCH .../status)           │
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────┐
│  Phase 4: Care Notes & Shift Handover                       │
│  - Feed of care notes with category & urgency filters       │
│  - Shift handover summary card on home screen               │
│  - Acknowledge handover button (POST .../acknowledge)       │
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────┐
│  Phase 5: Health & Biometrics Tracking                      │
│  - Log Vitals modal (BP, Blood Glucose, SpO2, Heart Rate)   │
│  - In-app alert banners for CRITICAL/WARNING deviations     │
│  - Symptom logger with severity score                       │
│  - Doctor's Brief consultation viewer                       │
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────┐
│  Phase 6: Document Vault & Emergency Access                 │
│  - Emergency SOS documents card                             │
│  - Presigned URL download & preview with Expo WebBrowser    │
│  - Multipart camera/photo upload (S3 / Mock S3)             │
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────┐
│  Phase 7: Circle Invitations & Deep Linking                 │
│  - Main Caretaker: Generate role-specific invitations       │
│  - Handle universal links: careos://invite/:token           │
│  - Accept invitation & new user onboarding screen           │
└─────────────────────────────────────────────────────────────┘
```

---

## 10. Summary for the Mobile Engineering Team

1. **API Base URL:**
   - Android Emulator: `http://10.0.2.2:5000`
   - iOS Simulator: `http://127.0.0.1:5000`
   - Physical Devices: `http://<YOUR_LAN_IP>:5000`
2. **Authentication:**
   - Pure JWT Bearer tokens in headers: `Authorization: Bearer <accessToken>`.
   - Token refresh via `POST /api/auth/refresh` with `{ refreshToken }`.
   - Tokens must be stored in `expo-secure-store`.
3. **Multi-Tenancy:**
   - Every domain resource is scoped by circle: `/api/care-circles/:circleId/...`.
   - Store the selected `circleId` globally in mobile state.
4. **Health Tracking:**
   - Even though the web frontend currently shows a placeholder, **all backend endpoints for vitals, symptoms, baselines, and doctor's briefs are ready for mobile integration**.
5. **No WebSockets or Push Notifications yet:**
   - Plan mobile UI updates around React Query cache invalidation and screen focus refetching.
   - For medication reminders, use Expo's local device notification scheduling (`expo-notifications`).
