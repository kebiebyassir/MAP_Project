# PIXEL-TESTER

Discord bot for managing student submissions, GitHub repo creation, and peer review validation.

## Table of contents

- Overview
- Features
- Folder guide
- Quick start
- Configuration
- How the bot works (end-to-end)
- Command reference
- Database overview
- Firebase sync (optional)
- GitHub webhook script (optional)
- Tests and local scripts
- Troubleshooting

## Overview

PIXEL automates the MAP submission flow in Discord:

1. Admin assigns student GitHub and Itch usernames (via the website or admin tools).
2. Student submits a project in #submit with !init MAP00.
3. PIXEL creates a private GitHub repo and a private submission thread.
4. Student pushes code as needed.
5. Student runs !push MAP00 in the submission thread.
6. PIXEL closes repo access (best effort), then asks for the Itch link.
7. PIXEL posts a review request in the review channel and pings the role.
8. Reviewers submit proofs; once the required count is reached, PIXEL validates.
9. Validation message is posted back in the submission thread and review channel.
10. Submitter is awarded destiny (once per submission).

## Features

- Private GitHub repo creation for each submission.
- Discord threads per submission, with confirmation steps.
- Itch link modal and peer review modal.
- Review proof de-duplication per reviewer.
- SQLite storage with a persistence wrapper.
- Optional Firebase sync for website commands.
- Optional GitHub webhook handler for a separate dashboard repo.

## Folder guide

- bot/
  - main.py: entrypoint, bot setup, and background tasks
  - github_commands.py: !init and !push flow
  - itch_reviews.py: Itch link modal, review posting, validation logic
  - firebase_sync.py: optional website command sync (Firestore)
- cogs/
  - core.py: student commands and help
  - audit.py: command audit log and founder DMs
- storage/
  - database.py: SQLite schema and query helpers
  - persistence.py: high-level wrapper used by commands
- subjects/
  - MAP00/, MAP01/, ...: per-project subject files
- data/
  - Local SQLite database and generated logs (ignored by Git)
- scripts/
  - github_webhook.py: optional webhook handler for MAP dashboard
  - test_db.py: SQLite test runner

## Quick start

1. Create a `.env` file in the project root and set the required variables.
2. Run `make start`. This creates `.venv` if needed, installs dependencies from `requirements.txt`, and starts the bot.

Use `make install` to set up the environment without starting the bot, or `make clean` to remove `.venv`.
`make fclean` also removes local environment and Firebase credential files, logs, and generated caches. It preserves `data/pixel.db` and subject files; recreate `.env` and Firebase credentials before starting again.

## Configuration

Required environment variables:

- DISCORD_BOT_TOKEN (or BOT_TOKEN)
- GITHUB_TOKEN (or GH_TOKEN)
- GITHUB_ORG (or GH_ORG)

Recommended:

- ADMIN_USER_ID (founder/admin Discord user ID)
- GENERAL_CHANNEL_ID (optional announcements channel)

Peer review:

- REVIEW_CHANNEL_ID: channel where review requests are posted
- ALLOYER_ROLE_ID: role pinged when a new submission is posted for review
- ITCH_REQUIRED_REVIEWS: required unique review proofs (default 2)
- ITCH_CHECK_PERIOD_SECONDS: how often persistent views are re-registered (default 600)

Optional (submission control):

- RESUBMIT_COOLDOWN_MINUTES: cooldown after rejection

Optional (webhook handler for dashboard):

- WEBHOOK_URL / GITHUB_WEBHOOK_URL
- WEBHOOK_SECRET / GITHUB_WEBHOOK_SECRET
- DASHBOARD_REPO (default oCHIKIo/MAP-Dashboard)

Optional (Firebase sync):

- FIREBASE_CREDENTIALS: path to service account json
- FIREBASE_SERVICE_ACCOUNT_JSON: service account json content
- EXPECTED_FIREBASE_PROJECT_ID (default alloy-hub)
- ALLOY_ADMIN_EMAIL (set admin claim on startup)

## How the bot works (end-to-end)

### 1) Subject and project validation

- Subjects live under subjects/MAPXX/.
- Accepted subject files:
  - subject.pdf
  - MAPXX.jpg / MAPXX.jpeg / MAPXX.png
  - subject.jpg / subject.jpeg / subject.png

### 2) !init MAPXX (students, #submit only)

- Validates the subject exists.
- Checks project status from Firebase (if enabled).
- Verifies GitHub username is linked to the student.
- Creates a private repo under the configured org.
- Creates a private submission thread and pins the repo message.
- Inserts a submission row with phase waiting_for_push.

### 3) !push MAPXX (submitter only, thread only)

- Validates the thread belongs to the latest submission for this project.
- Shows confirm/cancel buttons first.
- On confirm, removes collaborator access (best effort).
- Updates phase to code_submitted_waiting_for_itch.
- Posts the Itch link button in the thread.

### 4) Itch link submission

- Submitter opens the modal and posts a valid itch.io URL.
- Phase updates to waiting_for_peer_reviews.
- A review post is created in the review channel.

### 5) Peer reviews and validation

- Each reviewer can submit one proof per submission.
- When unique reviews reach ITCH_REQUIRED_REVIEWS:
  - Phase updates to validated.
  - Validation is posted in the submission thread and review channel.
  - Destiny is awarded (once).

## Command reference

All commands use the ! prefix.

| Command | Who can use | Where | What it does |
|---|---|---|---|
| !help | students | any channel | Student help summary. |
| !init MAP00 | students | #submit only | Creates repo and submission thread (confirmation step). |
| !push MAP00 | submitter | submission thread | Confirm/cancel, then asks for Itch link. |

Non-command interactions in the submit flow:

- Itch link is submitted via a button + modal in the submission thread.
- Peer review proofs are submitted via a button + modal in the review channel.

## Database overview (SQLite)

The database lives at data/pixel.db and is created on startup.

Main tables:

- students: student profiles and balances
- submissions: one row per submission
  - phase values:
    - waiting_for_push
    - code_submitted_waiting_for_itch
    - waiting_for_peer_reviews
    - validated
- peer_review_proofs: one row per (submission, reviewer)
- destiny_log: points history

## Firebase sync (optional)

If Firebase Admin SDK is installed and credentials are configured, the bot can:

- Watch the commands collection for pending website commands.
- Execute actions like add_student, assign_accounts, announcement, and more.
- DM the admin with success/failure results.

Set FIREBASE_CREDENTIALS or FIREBASE_SERVICE_ACCOUNT_JSON to enable.

Optional sync controls (for quota tuning):

- FIREBASE_SYNC_ENABLED (default true)
- FIREBASE_SYNC_SECONDS (default 300)
- FIREBASE_SYNC_MAX_BACKOFF_SECONDS (default 1800)
- FIREBASE_STATUS_ENABLED (default true)
- FIREBASE_STATUS_SECONDS (default 300)
- FIREBASE_STATUS_MAX_BACKOFF_SECONDS (default 1800)
- DISCORD_CHANNEL_SYNC_ENABLED (default true)
- DISCORD_CHANNEL_SYNC_SECONDS (default 1800)
- DISCORD_CHANNEL_SYNC_MAX_BACKOFF_SECONDS (default 3600)
- DISCORD_ROLE_SYNC_ENABLED (default true)

## GitHub webhook script (optional)

scripts/github_webhook.py is a separate handler for a MAP dashboard repo.

What it does:

- Updates push counts and student Destiny on GitHub push events.
- Records first commit metadata for new projects.
- Updates dashboard.json and optionally pushes to GitHub.

This script is not required for the PIXEL submission flow.

## Tests and local scripts

- scripts/test_db.py: database tests (SQLite + migration)

## Troubleshooting

- Missing DISCORD_BOT_TOKEN or GITHUB_TOKEN will prevent the bot from starting.
- If !init fails with project not found, confirm the subjects/MAPXX folder exists.
- If validation never triggers, check ITCH_REQUIRED_REVIEWS and review_channel permissions.
- If Firebase sync does not start, verify firebase-admin is installed and credentials are correct.

## Notes

- The Procfile runs: python -m bot.main
- Do not expose service account json publicly. Prefer loading via env vars or a local path in FIREBASE_CREDENTIALS.
