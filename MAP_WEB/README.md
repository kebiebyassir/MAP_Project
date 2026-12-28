# ALLOY Web (PIXEL)

ALLOY Web is the front-end for the ALLOY MAP Club. It provides a gated portal for students (ALLOYERS) to explore the project roadmap, download project briefs, view their status, and join the community chat. Admins get a full dashboard to manage students, submissions, messaging, project unlocks, and platform settings, with all actions synced to Firebase and a Discord bot command queue.

## What this app does

- Google sign-in with a strict allowlist and admin override.
- Terms/Agreement gating before anyone can access the platform.
- Project roadmap map (Quest Map) with unlock state, connecting paths, and downloadable subject files.
- Student status panel (XP, destiny, current project, latest submission).
- Announcements and notifications with read tracking.
- Community chat with channels, admin moderation, and channel reordering.
- Admin dashboard for students, submissions, projects, messaging, access, and system toggles.
- Firestore-backed command queue that a Discord bot consumes.

## Tech stack

- React 19 + Vite
- Firebase: Auth, Firestore, Storage, Hosting
- Tailwind (base reset only) + custom CSS theme
- Motion (motion/react) for tilt effects
- GSAP for typing cursor animation
- OGL (WebGL) for the animated login background
- lucide-react icons

## Project structure

- index.html: App shell and font preloads
- src/main.jsx: React root
- src/App.jsx: Main app (auth, terms, roadmap, status, notifications, community)
- src/components/AdminDashboard.jsx: Admin UI (students, submissions, projects, messaging, system)
- src/components/QuestMap.jsx: Project roadmap layout and interactions
- src/components/Grainient.jsx: WebGL shader background
- src/services/firebaseCommands.js: Firestore command queue for the Discord bot
- src/hooks/useFirestoreSync.js: Real-time Firestore listeners
- public/subjects/: Project subject images used for downloads
- firestore.rules: Security rules and permissions

## Firestore data model (high level)

Collections and key fields used by the app:

- allowedUsers
  - Document ID: email
  - Fields: isAdmin, permissions, fullName, discordId, discordName
- userAgreements
  - Document ID: email
  - Fields: termsAcceptedVersion, termsAcceptedAt
- projects
  - Fields: id, title, subtitle, description, status, order, connectTo, mapX, mapY, imageUrl, downloadUrl
- students
  - Fields: fullName, githubUsername, itchUsername, totalXp, destinyBalance, currentProject, lastActive, projectsCompleted
- submissions
  - Fields: userId, projectId, status, phase, createdAt, syncedAt
- notifications
  - Fields: title, body, createdAt, active
- communityChannels
  - Fields: name, slug, order, createdAt, createdBy
- communityMessages
  - Fields: text, authorEmail, authorName, channelId, createdAt, editedAt
- commands
  - Fields: type, payload, status, createdAt, createdBy, executedAt, result
- config/system
  - Fields: studentCommandsEnabled, requiredReviews
- config/discord
  - Fields: channels (array)
- config/botStatus
  - Fields: status snapshot for the Discord bot

## Access control and permissions

Security is enforced in firestore.rules. The core rules:

- Only signed-in, allowed users can read data.
- The app grants admin UI access through its hard-coded email allowlist or `allowedUsers/{email}.isAdmin`.
- Firestore rules also recognize the Firebase Auth `admin` custom claim.
- Permissions are granular in allowedUsers.permissions:
  - students, submissions, announcements, messaging, projects, system, access

Admin emails are hard-coded in src/App.jsx and firestore.rules.

## Local development

Start the development server with:

```bash
make start
```

`make start` installs dependencies from `package-lock.json` when needed, then runs the Vite development server. To install dependencies without starting the server:

```bash
make install
```

Other Make targets:

```bash
make build
make preview
make lint
make clean
make fclean
make reinstall
```

`make clean` removes `node_modules`, the build output (`dist`), and Firebase's local cache. `make reinstall` cleans these generated files and reinstalls dependencies.
`make fclean` also removes local coverage and tool cache output without removing the dependency lockfile or changing your global npm cache.

## Configuration

- Copy `.env.example` to `.env` and set the Firebase Vite variables for local development. Set the same variables in your deployment environment before building.
- Firebase client config is loaded from environment variables in src/firebase.js. Vite embeds `VITE_` variables in the browser bundle; these values are configuration, not secrets. Restrict the Firebase API key to the required APIs and authorized domains, and enforce access through Firebase Auth and Firestore rules.
- Vite env variables are included in the public browser bundle, so they cannot make admin email addresses private. The current allowlist remains hard-coded in src/App.jsx and firestore.rules; migrate it to server-managed roles before treating those addresses as private.
- Hosting config is in firebase.json (build output: dist).
- Subject images live in public/subjects and are used for the roadmap downloads.

## Deployment (Firebase Hosting)

If you use Firebase Hosting, build the app and deploy with the Firebase CLI. The hosting target is configured to serve dist and rewrite all routes to index.html.

## Notes and behavior

- If the projects collection is empty, the app seeds a default MAP00-MAP04 set.
- Download links default to public/subjects/PROJECT_ID.jpg when not provided.
- Community messages are limited to 600 characters by rules.
- The command queue writes to commands and expects a Discord bot to execute and update status.

## Troubleshooting checklist

- User cannot sign in: make sure their email is in allowedUsers or admin list.
- Admin actions fail: verify permissions in allowedUsers.permissions and Firestore rules.
- Bot commands stuck: check bot status in config/botStatus and the bot listener for commands.
- Missing map images: confirm public/subjects contains MAP00.jpg, MAP01.jpg, etc.
