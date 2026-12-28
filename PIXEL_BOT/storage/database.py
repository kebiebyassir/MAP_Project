from __future__ import annotations
import os
import aiosqlite
from datetime import datetime
from typing import Any, Dict, List, Optional, Union


def utcnow_iso() -> str:
    """Return current UTC time in ISO format."""
    return datetime.utcnow().isoformat()


class Database:
    def __init__(self, db_path: str = "data/pixel.db"):
        """Initialize the database with the given path."""
        self.db_path = db_path
        os.makedirs(os.path.dirname(db_path), exist_ok=True)

    async def init_db(self) -> None:
        """Initialize the database schema."""
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute("PRAGMA foreign_keys = ON")  # Enable foreign keys

            # Create students table
            await db.execute("""
                CREATE TABLE IF NOT EXISTS students (
                    user_id BIGINT PRIMARY KEY,
                    full_name TEXT NOT NULL,
                    total_xp INTEGER NOT NULL DEFAULT 0,
                    current_project TEXT,
                    created_at TIMESTAMP NOT NULL,
                    last_active TIMESTAMP NOT NULL,
                    FOREIGN KEY (current_project) REFERENCES projects(id)
                )
            """)

            # Create projects table
            await db.execute("""
                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    xp INTEGER NOT NULL,
                    tips TEXT
                )
            """)

            # Create project_completions table (many-to-many relationship)
            await db.execute("""
                CREATE TABLE IF NOT EXISTS project_completions (
                    user_id BIGINT,
                    project_id TEXT,
                    completed_at TIMESTAMP NOT NULL,
                    PRIMARY KEY (user_id, project_id),
                    FOREIGN KEY (user_id) REFERENCES students(user_id),
                    FOREIGN KEY (project_id) REFERENCES projects(id)
                )
            """)

            # Create submissions table (extended schema)
            await db.execute("""
                CREATE TABLE IF NOT EXISTS submissions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id BIGINT NOT NULL,
                    project_id TEXT NOT NULL,
                    repo_url TEXT,
                    commit_hash TEXT,
                    status TEXT DEFAULT 'pending',
                    phase TEXT DEFAULT 'waiting_for_code',
                    itch_url TEXT,
                    thread_id BIGINT,
                    review_message_id BIGINT,
                    destiny_awarded INTEGER DEFAULT 0,
                    feedback TEXT,
                    created_at TIMESTAMP NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES students(user_id),
                    FOREIGN KEY (project_id) REFERENCES projects(id)
                )
            """)

            await db.execute("""
                CREATE TABLE IF NOT EXISTS peer_review_proofs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    submission_id INTEGER NOT NULL,
                    reviewer_user_id BIGINT NOT NULL,
                    review_url TEXT,
                    created_at TIMESTAMP NOT NULL,
                    UNIQUE(submission_id, reviewer_user_id),
                    FOREIGN KEY (submission_id) REFERENCES submissions(id) ON DELETE CASCADE
                )
            """)

            # Legacy points log table (kept for backward compatibility)
            await db.execute("""
                CREATE TABLE IF NOT EXISTS xp_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id BIGINT NOT NULL,
                    amount INTEGER NOT NULL,
                    reason TEXT,
                    created_at TIMESTAMP NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES students(user_id)
                )
            """)

            # Create github_links table
            await db.execute("""
                CREATE TABLE IF NOT EXISTS github_links (
                    discord_id TEXT PRIMARY KEY,
                    github_username TEXT NOT NULL,
                    linked_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    linked_by TEXT NOT NULL
                )
            """)

            # Insert default projects if projects table is empty
            cursor = await db.execute("SELECT COUNT(*) FROM projects")
            count = await cursor.fetchone()
            if count and count[0] == 0:
                default_projects = [
                    ("basics", "Python Basics", 100, "Focus on variables, types, and I/O."),
                    ("loops", "Loops and Iteration", 150, "Practice for/while and break/continue."),
                    ("funcs", "Functions & Projects", 200, "Write small pure functions; learn imports.")
                ]
                await db.executemany(
                    "INSERT INTO projects (id, title, xp, tips) VALUES (?, ?, ?, ?)",
                    default_projects
                )

            await db.commit()
            try:
                async with db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='evaluations'") as c:
                    t = await c.fetchone()
                if not t:
                    await db.execute(
                        """
                        CREATE TABLE evaluations (
                            evaluation_id TEXT PRIMARY KEY,
                            token TEXT UNIQUE NOT NULL,
                            token_used INTEGER DEFAULT 0,
                            project_name TEXT NOT NULL,
                            student_discord_id BIGINT NOT NULL,
                            student_username TEXT NOT NULL,
                            corrector_discord_id BIGINT NOT NULL,
                            corrector_username TEXT NOT NULL,
                            repo_url TEXT NOT NULL,
                            submitted_at DATETIME NOT NULL,
                            started_at DATETIME,
                            timer_expires_at DATETIME,
                            corrected_at DATETIME,
                            deadline DATETIME NOT NULL,
                            status TEXT DEFAULT 'PENDING',
                            validation_result TEXT,
                            corrector_answers TEXT,
                            feedback TEXT,
                            xp_earned INTEGER DEFAULT 0,
                            destiny_earned INTEGER DEFAULT 0,
                            correction_channel_id BIGINT,
                            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
                        )
                        """
                    )
            except Exception:
                pass
            try:
                cols = []
                async with db.execute("PRAGMA table_info(students)") as c:
                    rows = await c.fetchall()
                    cols = [r[1] for r in rows]
                if "current_project" not in cols:
                    await db.execute("ALTER TABLE students ADD COLUMN current_project TEXT")
                if "can_resubmit_at" not in cols:
                    await db.execute("ALTER TABLE students ADD COLUMN can_resubmit_at DATETIME")
                if "projects_completed" not in cols:
                    await db.execute("ALTER TABLE students ADD COLUMN projects_completed INTEGER DEFAULT 0")
                if "current_xp" not in cols:
                    await db.execute("ALTER TABLE students ADD COLUMN current_xp INTEGER DEFAULT 0")
                if "destiny_balance" not in cols:
                    await db.execute("ALTER TABLE students ADD COLUMN destiny_balance INTEGER DEFAULT 0")
                if "github_username" not in cols:
                    await db.execute("ALTER TABLE students ADD COLUMN github_username TEXT")
                if "itch_username" not in cols:
                    await db.execute("ALTER TABLE students ADD COLUMN itch_username TEXT")
            except Exception:
                pass
            await db.commit()

    async def get_student(self, user_id: int) -> Optional[Dict[str, Any]]:
        """Get a student by user_id."""
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row

            # Get student data
            async with db.execute("""
                SELECT * FROM students WHERE user_id = ?
            """, (user_id,)) as cursor:
                student = await cursor.fetchone()
                if not student:
                    return None

                student_dict = dict(student)

                # Get completed projects
                async with db.execute("""
                    SELECT project_id FROM project_completions
                    WHERE user_id = ?
                """, (user_id,)) as cursor:
                    projects = await cursor.fetchall()
                    student_dict["projects_completed"] = [p["project_id"] for p in projects]

                return student_dict

    async def upsert_student(self, student: Dict[str, Any]) -> Dict[str, Any]:
        """Insert or update a student."""
        user_id = student["user_id"]
        full_name = student["full_name"]
        destiny_balance = int(student.get("destiny_balance", student.get("total_xp", 0)) or 0)
        current_project = student.get("current_project")
        created_at = student.get("created_at", utcnow_iso())
        last_active = student.get("last_active", utcnow_iso())

        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row

            async def _write() -> None:
                async with db.execute("SELECT user_id FROM students WHERE user_id = ?", (user_id,)) as cursor:
                    existing = await cursor.fetchone()
                    if existing:
                        await db.execute("""
                            UPDATE students
                            SET full_name = ?, destiny_balance = ?,
                                current_project = ?, last_active = ?
                            WHERE user_id = ?
                        """, (full_name, destiny_balance, current_project, last_active, user_id))
                    else:
                        await db.execute("""
                            INSERT INTO students
                            (user_id, full_name, total_xp, destiny_balance, current_project, created_at, last_active)
                            VALUES (?, ?, ?, ?, ?, ?, ?)
                        """, (user_id, full_name, 0, destiny_balance, current_project, created_at, last_active))

            try:
                await _write()
            except Exception as e:
                if "no such column: current_project" in str(e).lower():
                    await self.init_db()
                    await _write()
                else:
                    raise

            # Handle projects_completed
            if "projects_completed" in student:
                # First, remove all existing completions
                await db.execute("DELETE FROM project_completions WHERE user_id = ?", (user_id,))

                # Insert new project completions
                for project_id in student["projects_completed"]:
                    await db.execute("""
                        INSERT INTO project_completions (user_id, project_id, completed_at)
                        VALUES (?, ?, ?)
                    """, (user_id, project_id, utcnow_iso()))

            await db.commit()

            # Return the updated student
            return await self.get_student(user_id) or student

    async def delete_student(self, user_id: int) -> bool:
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute("PRAGMA foreign_keys = ON")
            db.row_factory = aiosqlite.Row

            async with db.execute("SELECT user_id FROM students WHERE user_id = ?", (user_id,)) as cursor:
                existing = await cursor.fetchone()
                if not existing:
                    return False

            await db.execute("DELETE FROM xp_log WHERE user_id = ?", (user_id,))
            await db.execute("DELETE FROM project_completions WHERE user_id = ?", (user_id,))
            await db.execute("DELETE FROM submissions WHERE user_id = ?", (user_id,))
            await db.execute("DELETE FROM github_links WHERE discord_id = ?", (str(user_id),))
            await db.execute("DELETE FROM students WHERE user_id = ?", (user_id,))
            await db.commit()
            return True

    async def list_projects(self) -> List[Dict[str, Any]]:
        """List all projects."""
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute("SELECT * FROM projects ORDER BY xp") as cursor:
                projects = await cursor.fetchall()
                return [dict(p) for p in projects]

    async def get_all_students(self) -> List[Dict[str, Any]]:
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute("SELECT * FROM students") as cursor:
                students = await cursor.fetchall()

            completions: Dict[int, List[str]] = {}
            async with db.execute("SELECT user_id, project_id FROM project_completions") as cursor:
                rows = await cursor.fetchall()
                for row in rows:
                    uid = int(row["user_id"])
                    completions.setdefault(uid, []).append(row["project_id"])

            result = []
            for s in students:
                sd = dict(s)
                sd["projects_completed"] = completions.get(int(sd.get("user_id") or 0), [])
                result.append(sd)
            return result

    async def add_submission(self, submission: Dict[str, Any]) -> Dict[str, Any]:
        """Add a new submission (extended)."""
        user_id = int(submission["user_id"])
        project_id = submission["project_id"]
        repo_url = submission.get("repo_url", "")
        commit_hash = submission.get("commit_hash", "")
        status = submission.get("status", "pending")
        phase = submission.get("phase", "waiting_for_code")
        itch_url = submission.get("itch_url")
        thread_id = int(submission.get("thread_id", 0) or 0)
        review_message_id = int(submission.get("review_message_id", 0) or 0)
        destiny_awarded = int(submission.get("destiny_awarded", 0) or 0)
        feedback = submission.get("feedback", "")
        created_at = submission.get("created_at", utcnow_iso())
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            cursor = await db.execute(
                """
                INSERT INTO submissions
                (user_id, project_id, repo_url, commit_hash, status, phase, itch_url, thread_id, review_message_id, destiny_awarded, feedback, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                RETURNING *
                """,
                (user_id, project_id, repo_url, commit_hash, status, phase, itch_url, thread_id, review_message_id, destiny_awarded, feedback, created_at)
            )
            result = await cursor.fetchone()
            await db.commit()
            return dict(result)

    async def get_recent_submissions(self, limit: int = 100) -> List[Dict[str, Any]]:
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute(
                "SELECT * FROM submissions ORDER BY created_at DESC LIMIT ?",
                (int(limit),),
            ) as cursor:
                rows = await cursor.fetchall()
                return [dict(r) for r in rows]

    async def get_submission(self, submission_id: int) -> Optional[Dict[str, Any]]:
        """Get a submission by ID."""
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute("SELECT * FROM submissions WHERE id = ?", (submission_id,)) as cursor:
                submission = await cursor.fetchone()
                return dict(submission) if submission else None

    async def count_validated_submissions_for_user_project(self, user_id: int, project_id: str, exclude_id: int = 0) -> int:
        pid = str(project_id or '').strip()
        if not pid or not user_id:
            return 0
        async with aiosqlite.connect(self.db_path) as db:
            async with db.execute(
                """
                SELECT COUNT(*) FROM submissions
                WHERE user_id = ?
                  AND project_id = ?
                  AND id != ?
                  AND (LOWER(status) = 'approved' OR LOWER(phase) = 'validated')
                """,
                (int(user_id), pid, int(exclude_id or 0)),
            ) as cursor:
                row = await cursor.fetchone()
                return int(row[0] or 0)

    async def update_submission(self, submission: Dict[str, Any]) -> None:
        """Update a submission (extended)."""
        submission_id = submission["id"]
        status = submission.get("status")
        feedback = submission.get("feedback")
        phase = submission.get("phase")
        itch_url = submission.get("itch_url")
        thread_id = submission.get("thread_id")
        review_message_id = submission.get("review_message_id")
        destiny_awarded = submission.get("destiny_awarded")
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                UPDATE submissions
                SET
                    status = COALESCE(?, status),
                    feedback = COALESCE(?, feedback),
                    phase = COALESCE(?, phase),
                    itch_url = COALESCE(?, itch_url),
                    thread_id = COALESCE(?, thread_id),
                    review_message_id = COALESCE(?, review_message_id),
                    destiny_awarded = COALESCE(?, destiny_awarded)
                WHERE id = ?
                """,
                (status, feedback, phase, itch_url, thread_id, review_message_id, destiny_awarded, submission_id)
            )
            await db.commit()

    async def push_destiny_log(self, entry: Dict[str, Any]) -> None:
        """Add an entry to the legacy points log and update destiny balance."""
        user_id = entry["user_id"]
        amount = entry["amount"]
        reason = entry.get("reason", "")
        created_at = entry.get("created_at", utcnow_iso())

        async with aiosqlite.connect(self.db_path) as db:
            # Keep writing to legacy table name for compatibility.
            await db.execute("""
                INSERT INTO xp_log (user_id, amount, reason, created_at)
                VALUES (?, ?, ?, ?)
            """, (user_id, amount, reason, created_at))

            # Update student's destiny balance.
            await db.execute("""
                UPDATE students
                SET destiny_balance = destiny_balance + ?
                WHERE user_id = ?
            """, (amount, user_id))

            await db.commit()

    async def push_xp_log(self, entry: Dict[str, Any]) -> None:
        """Backward-compatible alias for legacy callers."""
        await self.push_destiny_log(entry)

    async def leaderboard(self, limit: int = 10) -> List[Dict[str, Any]]:
        """Get the leaderboard of students by destiny balance."""
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute("""
                SELECT s.full_name, s.destiny_balance, COUNT(pc.project_id) as projects_completed
                FROM students s
                LEFT JOIN project_completions pc ON s.user_id = pc.user_id
                GROUP BY s.user_id
                ORDER BY s.destiny_balance DESC
                LIMIT ?
            """, (limit,)) as cursor:
                leaders = await cursor.fetchall()
                return [dict(l) for l in leaders]


    async def migrate_from_json(self, json_path: str) -> None:
        """Migrate data from JSON file to SQLite database."""
        import json
        import aiofiles

        # Load JSON data
        async with aiofiles.open(json_path, "r", encoding="utf-8") as f:
            content = await f.read()
            data = json.loads(content)

        async with aiosqlite.connect(self.db_path) as db:
            # Enable foreign keys
            await db.execute("PRAGMA foreign_keys = ON")

            projects = data.get("projects", None)
            if projects is None:
                projects = data.get("modules", [])
            for project in projects:
                await db.execute("""
                    INSERT OR REPLACE INTO projects (id, title, xp, tips)
                    VALUES (?, ?, ?, ?)
                """, (
                    project["id"],
                    project["title"],
                    project.get("xp", project.get("destiny", 0)),
                    project.get("tips", "")
                ))

            # Migrate students
            for user_id, student in data.get("students", {}).items():
                # Insert student
                await db.execute("""
                    INSERT OR REPLACE INTO students
                    (user_id, full_name, total_xp, destiny_balance, current_project, created_at, last_active)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                """, (
                    int(user_id),
                    student["full_name"],
                    0,
                    student.get("destiny_balance", student.get("total_xp", 0)),
                    student.get("current_project") or student.get("current_module"),
                    student.get("created_at", utcnow_iso()),
                    student.get("last_active", utcnow_iso())
                ))

                completed = student.get("projects_completed", None)
                if completed is None:
                    completed = student.get("modules_completed", [])
                for project_id in completed:
                    await db.execute("""
                        INSERT OR REPLACE INTO project_completions
                        (user_id, project_id, completed_at)
                        VALUES (?, ?, ?)
                    """, (int(user_id), project_id, utcnow_iso()))

            # Migrate submissions
            for submission in data.get("submissions", []):
                project_id = submission.get("project_id") or submission.get("module_id")
                await db.execute("""
                    INSERT INTO submissions
                    (id, user_id, project_id, repo_url, commit_hash, status, feedback, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """, (
                    submission.get("id"),
                    submission["user_id"],
                    project_id,
                    submission.get("repo_url", ""),
                    submission.get("commit_hash", ""),
                    submission.get("status", "pending"),
                    submission.get("feedback", ""),
                    submission.get("created_at", utcnow_iso())
                ))

            # Migrate legacy points log
            for entry in data.get("config", {}).get("destiny_log", data.get("config", {}).get("xp_log", [])):
                await db.execute("""
                    INSERT INTO xp_log
                    (user_id, amount, reason, created_at)
                    VALUES (?, ?, ?, ?)
                """, (
                    entry["user_id"],
                    entry["amount"],
                    entry.get("reason", ""),
                    entry.get("created_at", utcnow_iso())
                ))

            await db.commit()

    async def link_github_account(self, discord_id: str, github_username: str, linked_by: str) -> bool:
        """Link a Discord user to a GitHub username."""
        try:
            async with aiosqlite.connect(self.db_path) as db:
                await db.execute(
                    """
                    INSERT OR REPLACE INTO github_links (discord_id, github_username, linked_at, linked_by)
                    VALUES (?, ?, ?, ?)
                    """,
                    (str(discord_id), github_username, utcnow_iso(), str(linked_by))
                )
                await db.commit()
                return True
        except Exception as e:
            print(f"Error linking GitHub account: {e}")
            return False

    async def get_github_username(self, discord_id: str) -> Optional[str]:
        """Get the GitHub username linked to a Discord user."""
        try:
            async with aiosqlite.connect(self.db_path) as db:
                db.row_factory = aiosqlite.Row
                async with db.execute(
                    "SELECT github_username FROM github_links WHERE discord_id = ?",
                    (str(discord_id),)
                ) as cursor:
                    row = await cursor.fetchone()
                    return row["github_username"] if row else None
        except Exception as e:
            print(f"Error getting GitHub username: {e}")
            return None

    async def is_github_linked(self, discord_id: str) -> bool:
        """Check if a Discord user is linked to a GitHub account."""
        github_username = await self.get_github_username(discord_id)
        return github_username is not None

    async def get_submission_by_thread(self, thread_id: int) -> Optional[Dict[str, Any]]:
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute(
                "SELECT * FROM submissions WHERE thread_id = ? ORDER BY id DESC LIMIT 1",
                (int(thread_id),),
            ) as cursor:
                row = await cursor.fetchone()
                if row:
                    return dict(row)
            async with db.execute(
                "SELECT * FROM submissions WHERE feedback LIKE ? ORDER BY id DESC LIMIT 1",
                (f"%thread_id={int(thread_id)}%",),
            ) as cursor:
                row = await cursor.fetchone()
                return dict(row) if row else None

    async def get_latest_submission_for_user_project(self, user_id: int, project_id: str) -> Optional[Dict[str, Any]]:
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute(
                "SELECT * FROM submissions WHERE user_id = ? AND project_id = ? ORDER BY id DESC LIMIT 1",
                (int(user_id), str(project_id)),
            ) as cursor:
                row = await cursor.fetchone()
                return dict(row) if row else None

    async def set_submission_phase(self, submission_id: int, phase: str) -> None:
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute("UPDATE submissions SET phase = ? WHERE id = ?", (phase, int(submission_id)))
            await db.commit()

    async def set_submission_itch_url(self, submission_id: int, url: str) -> None:
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute("UPDATE submissions SET itch_url = ? WHERE id = ?", (url, int(submission_id)))
            await db.commit()

    async def set_submission_thread(self, submission_id: int, thread_id: int) -> None:
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute("UPDATE submissions SET thread_id = ? WHERE id = ?", (int(thread_id), int(submission_id)))
            await db.commit()

    async def set_review_message_id(self, submission_id: int, message_id: int) -> None:
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                "UPDATE submissions SET review_message_id = ? WHERE id = ?",
                (int(message_id), int(submission_id)),
            )
            await db.commit()

    async def list_submissions_by_phase(self, phase: str) -> List[Dict[str, Any]]:
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            async with db.execute(
                "SELECT * FROM submissions WHERE phase = ? ORDER BY created_at ASC",
                (phase,),
            ) as cursor:
                rows = await cursor.fetchall()
                return [dict(r) for r in rows]

    async def delete_submission(self, submission_id: int) -> None:
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute("PRAGMA foreign_keys = ON")
            await db.execute("DELETE FROM submissions WHERE id = ?", (int(submission_id),))
            await db.commit()

    async def add_peer_review_proof(self, submission_id: int, reviewer_user_id: int, review_url: str) -> bool:
        async with aiosqlite.connect(self.db_path) as db:
            cursor = await db.execute(
                """
                INSERT OR IGNORE INTO peer_review_proofs
                (submission_id, reviewer_user_id, review_url, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (int(submission_id), int(reviewer_user_id), (review_url or "").strip(), utcnow_iso()),
            )
            await db.commit()
            return cursor.rowcount > 0

    async def count_peer_review_proofs(self, submission_id: int) -> int:
        async with aiosqlite.connect(self.db_path) as db:
            async with db.execute(
                "SELECT COUNT(*) FROM peer_review_proofs WHERE submission_id = ?",
                (int(submission_id),),
            ) as cursor:
                row = await cursor.fetchone()
                return int(row[0] if row else 0)

    async def mark_destiny_awarded(self, submission_id: int) -> bool:
        async with aiosqlite.connect(self.db_path) as db:
            cursor = await db.execute(
                "UPDATE submissions SET destiny_awarded = 1 WHERE id = ? AND COALESCE(destiny_awarded, 0) = 0",
                (int(submission_id),),
            )
            await db.commit()
            return bool(cursor.rowcount)

    async def award_destiny(self, user_id: int, destiny: int, reason: str, map_id: str, submission_id: int) -> None:
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                "UPDATE students SET destiny_balance = COALESCE(destiny_balance, 0) + ? WHERE user_id = ?",
                (int(destiny), int(user_id)),
            )
            await db.commit()

    async def set_student_accounts(self, user_id: int, github_username: str, itch_username: str) -> None:
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                "UPDATE students SET github_username = ?, itch_username = ? WHERE user_id = ?",
                ((github_username or "").strip() or None, (itch_username or "").strip() or None, int(user_id)),
            )
            await db.commit()
