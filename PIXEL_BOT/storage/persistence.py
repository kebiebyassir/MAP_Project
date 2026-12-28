from __future__ import annotations
import asyncio
import os
import json
from typing import Any, Dict, List, Optional
from datetime import datetime, timezone
import aiofiles
import aiosqlite

from storage.database import Database


def utcnow_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class Persistence:
    """
    Persistence layer that maintains the same API as the JSON version
    but uses SQLite under the hood for better concurrency and reliability.
    """
    def __init__(self, path: str) -> None:
        """
        Initialize the persistence layer.

        Args:
            path: Path to the JSON file (for backward compatibility)
                 or SQLite database file (if path ends with .db)
        """
        self.path = path
        self._lock = asyncio.Lock()

        # Determine if we're using SQLite or JSON
        if path.endswith('.db'):
            self.db = Database(path)
            self.use_sqlite = True
        else:
            # For backward compatibility, use SQLite but with a default path
            self.db = Database("data/pixel.db")
            self.use_sqlite = True
            self.json_path = path

    async def ensure_initialized(self) -> None:
        """Ensure the database is initialized."""
        if self.use_sqlite:
            await self.db.init_db()

            # If we have a JSON path and the database is empty, migrate data
            if hasattr(self, 'json_path') and os.path.exists(self.json_path):
                # Check if we have any students in the database
                async with aiosqlite.connect(self.db.db_path) as db:
                    cursor = await db.execute("SELECT COUNT(*) FROM students")
                    count = await cursor.fetchone()
                    if count and count[0] == 0:
                        # Migrate data from JSON to SQLite
                        await self.db.migrate_from_json(self.json_path)
                        print(f"Migrated data from {self.json_path} to SQLite database")
        else:
            # Legacy JSON initialization
            os.makedirs(os.path.dirname(self.path), exist_ok=True)
            if not os.path.exists(self.path):
                await self._atomic_write({
                    "students": {},
                    "projects": [
                        {"id": "basics", "title": "Python Basics", "destiny": 100, "tips": "Focus on variables, types, and I/O."},
                        {"id": "loops", "title": "Loops and Iteration", "destiny": 150, "tips": "Practice for/while and break/continue."},
                        {"id": "funcs", "title": "Functions & Projects", "destiny": 200, "tips": "Write small pure functions; learn imports."},
                    ],
                    "submissions": [],
                    "config": {"destiny_log": []}
                })

    async def _atomic_write(self, data: Dict[str, Any]) -> None:
        """Legacy method for JSON atomic writes."""
        tmp_path = self.path + ".tmp"
        async with aiofiles.open(tmp_path, "w", encoding="utf-8") as f:
            await f.write(json.dumps(data, ensure_ascii=False, indent=2))
        os.replace(tmp_path, self.path)

    async def load(self) -> Dict[str, Any]:
        """
        Load all data (compatibility method).

        This method is maintained for backward compatibility but is inefficient
        with SQLite as it loads all data at once. Prefer using specific methods.
        """
        async with self._lock:
            if self.use_sqlite:
                # Construct a JSON-like structure from the database
                result = {"students": {}, "projects": [], "submissions": [], "config": {"destiny_log": []}}

                projects = await self.db.list_projects()
                result["projects"] = projects

                # Load students with their completed projects
                async with aiosqlite.connect(self.db.db_path) as db:
                    db.row_factory = aiosqlite.Row

                    # Get all students
                    async with db.execute("SELECT * FROM students") as cursor:
                        students = await cursor.fetchall()
                        for student in students:
                            student_dict = dict(student)
                            user_id = student_dict["user_id"]

                            # Get completed projects
                            async with db.execute("""
                                SELECT project_id FROM project_completions
                                WHERE user_id = ?
                            """, (user_id,)) as cursor:
                                projects = await cursor.fetchall()
                                student_dict["projects_completed"] = [p["project_id"] for p in projects]

                            result["students"][str(user_id)] = student_dict

                    # Get all submissions
                    async with db.execute("SELECT * FROM submissions") as cursor:
                        submissions = await cursor.fetchall()
                        result["submissions"] = [dict(s) for s in submissions]

                    # Get legacy points log
                    async with db.execute("SELECT * FROM xp_log") as cursor:
                        destiny_log = await cursor.fetchall()
                        result["config"]["destiny_log"] = [dict(x) for x in destiny_log]

                return result
            else:
                # Legacy JSON loading
                await self.ensure_initialized()
                async with aiofiles.open(self.path, "r", encoding="utf-8") as f:
                    content = await f.read()
                    return json.loads(content)

    async def save(self, data: Dict[str, Any]) -> None:
        """
        Save all data (compatibility method).

        This method is maintained for backward compatibility but is inefficient
        with SQLite as it replaces all data at once. Prefer using specific methods.
        """
        async with self._lock:
            if self.use_sqlite:
                # This is a potentially destructive operation as it replaces all data
                # We'll implement it by clearing and repopulating the database
                async with aiosqlite.connect(self.db.db_path) as db:
                    # Clear all tables
                    await db.execute("DELETE FROM xp_log")
                    await db.execute("DELETE FROM project_completions")
                    await db.execute("DELETE FROM submissions")
                    await db.execute("DELETE FROM students")
                    await db.execute("DELETE FROM projects")

                    for project in data.get("projects", []):
                        await db.execute("""
                            INSERT INTO projects (id, title, xp, tips)
                            VALUES (?, ?, ?, ?)
                        """, (
                            project["id"],
                            project["title"],
                            project.get("xp", project.get("destiny", 0)),
                            project.get("tips", "")
                        ))

                    # Repopulate students
                    for user_id, student in data.get("students", {}).items():
                        # Insert student
                        await db.execute("""
                            INSERT INTO students
                            (user_id, full_name, total_xp, destiny_balance, current_project, created_at, last_active)
                            VALUES (?, ?, ?, ?, ?, ?, ?)
                        """, (
                            int(user_id),
                            student["full_name"],
                            0,
                            student.get("destiny_balance", student.get("total_xp", 0)),
                            student.get("current_project"),
                            student.get("created_at", utcnow_iso()),
                            student.get("last_active", utcnow_iso())
                        ))

                        # Add completed projects
                        for project_id in student.get("projects_completed", []):
                            await db.execute("""
                                INSERT INTO project_completions
                                (user_id, project_id, completed_at)
                                VALUES (?, ?, ?)
                            """, (int(user_id), project_id, utcnow_iso()))

                    # Repopulate submissions
                    for submission in data.get("submissions", []):
                        await db.execute("""
                            INSERT INTO submissions
                            (id, user_id, project_id, repo_url, commit_hash, status, feedback, created_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        """, (
                            submission.get("id"),
                            submission["user_id"],
                            submission["project_id"],
                            submission.get("repo_url", ""),
                            submission.get("commit_hash", ""),
                            submission.get("status", "pending"),
                            submission.get("feedback", ""),
                            submission.get("created_at", utcnow_iso())
                        ))

                    # Repopulate legacy points log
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
            else:
                # Legacy JSON saving
                await self._atomic_write(data)

    # Convenience helpers - these now delegate to the Database class
    async def get_student(self, user_id: int) -> Optional[Dict[str, Any]]:
        """Get a student by user_id."""
        if self.use_sqlite:
            return await self.db.get_student(user_id)
        else:
            data = await self.load()
            return data["students"].get(str(user_id))

    async def upsert_student(self, student: Dict[str, Any]) -> Dict[str, Any]:
        """Insert or update a student."""
        if self.use_sqlite:
            return await self.db.upsert_student(student)
        else:
            data = await self.load()
            data["students"][str(student["user_id"])] = student
            await self.save(data)
            return student

    async def delete_student(self, user_id: int) -> bool:
        if self.use_sqlite:
            return await self.db.delete_student(int(user_id))
        data = await self.load()
        if str(user_id) not in data.get("students", {}):
            return False
        data["students"].pop(str(user_id), None)
        await self.save(data)
        return True

    async def list_projects(self) -> List[Dict[str, Any]]:
        """List all projects."""
        if self.use_sqlite:
            return await self.db.list_projects()
        else:
            data = await self.load()
            return data.get("projects", [])

    async def get_all_students(self) -> List[Dict[str, Any]]:
        if self.use_sqlite:
            return await self.db.get_all_students()
        data = await self.load()
        students = list(data.get("students", {}).values())
        for s in students:
            s.setdefault("projects_completed", [])
        return students

    async def add_submission(self, submission: Dict[str, Any]) -> Dict[str, Any]:
        """Add a new submission."""
        if self.use_sqlite:
            return await self.db.add_submission(submission)
        else:
            data = await self.load()
            submission_id = len(data["submissions"]) + 1
            submission["id"] = submission_id
            data["submissions"].append(submission)
            await self.save(data)
            return submission

    async def get_recent_submissions(self, limit: int = 100) -> List[Dict[str, Any]]:
        if self.use_sqlite:
            return await self.db.get_recent_submissions(limit=limit)
        data = await self.load()
        subs = list(data.get("submissions", []))
        subs.sort(key=lambda s: str(s.get("created_at") or ""), reverse=True)
        return subs[: int(limit)]

    async def get_submission(self, submission_id: int) -> Optional[Dict[str, Any]]:
        """Get a submission by ID."""
        if self.use_sqlite:
            return await self.db.get_submission(submission_id)
        else:
            data = await self.load()
            for s in data["submissions"]:
                if s["id"] == submission_id:
                    return s
            return None

    async def count_validated_submissions_for_user_project(self, user_id: int, project_id: str, exclude_id: int = 0) -> int:
        if self.use_sqlite:
            return await self.db.count_validated_submissions_for_user_project(user_id, project_id, exclude_id)
        data = await self.load()
        pid = str(project_id or '').strip()
        if not pid or not user_id:
            return 0
        return sum(
            1
            for s in data.get("submissions", [])
            if int(s.get("user_id") or 0) == int(user_id)
            and str(s.get("project_id") or '') == pid
            and int(s.get("id") or 0) != int(exclude_id or 0)
            and (str(s.get("status") or '').lower() == 'approved' or str(s.get("phase") or '').lower() == 'validated')
        )

    async def update_submission(self, submission: Dict[str, Any]) -> None:
        """Update a submission."""
        if self.use_sqlite:
            await self.db.update_submission(submission)
        else:
            data = await self.load()
            for idx, s in enumerate(data["submissions"]):
                if s["id"] == submission["id"]:
                    data["submissions"][idx] = submission
                    break
            await self.save(data)

    async def push_destiny_log(self, entry: Dict[str, Any]) -> None:
        """Add an entry to the legacy points log and award destiny balance."""
        if self.use_sqlite:
            await self.db.push_destiny_log(entry)
        else:
            data = await self.load()
            data.setdefault("config", {}).setdefault("destiny_log", []).append(entry)
            await self.save(data)

    async def push_xp_log(self, entry: Dict[str, Any]) -> None:
        """Backward-compatible alias for legacy callers."""
        await self.push_destiny_log(entry)

    async def leaderboard(self, limit: int = 10) -> List[Dict[str, Any]]:
        """Get the leaderboard of students by destiny balance."""
        return await self.db.leaderboard(limit)

    # GitHub integration methods
    async def link_github_account(self, discord_id: str, github_username: str, linked_by: str) -> bool:
        """Link a Discord user to a GitHub username."""
        return await self.db.link_github_account(discord_id, github_username, linked_by)

    async def get_github_username(self, discord_id: str) -> Optional[str]:
        """Get the GitHub username linked to a Discord user."""
        return await self.db.get_github_username(discord_id)

    async def is_github_linked(self, discord_id: str) -> bool:
        """Check if a Discord user is linked to a GitHub account."""
        return await self.db.is_github_linked(discord_id)
        if self.use_sqlite:
            data = await self.load()
            students = list(data["students"].values())
            students.sort(key=lambda s: s.get("destiny_balance", s.get("total_xp", 0)), reverse=True)
            return students[:limit]

    # New Itch review flow helpers
    async def get_submission_by_thread(self, thread_id: int) -> Optional[Dict[str, Any]]:
        return await self.db.get_submission_by_thread(thread_id)

    async def get_latest_submission_for_user_project(self, user_id: int, project_id: str) -> Optional[Dict[str, Any]]:
        return await self.db.get_latest_submission_for_user_project(user_id, project_id)

    async def set_submission_phase(self, submission_id: int, phase: str) -> None:
        await self.db.set_submission_phase(submission_id, phase)

    async def set_submission_itch_url(self, submission_id: int, url: str) -> None:
        await self.db.set_submission_itch_url(submission_id, url)

    async def set_submission_thread(self, submission_id: int, thread_id: int) -> None:
        await self.db.set_submission_thread(submission_id, thread_id)

    async def set_review_message_id(self, submission_id: int, message_id: int) -> None:
        await self.db.set_review_message_id(submission_id, message_id)

    async def list_submissions_by_phase(self, phase: str) -> List[Dict[str, Any]]:
        return await self.db.list_submissions_by_phase(phase)

    async def delete_submission(self, submission_id: int) -> None:
        await self.db.delete_submission(submission_id)

    async def mark_destiny_awarded(self, submission_id: int) -> bool:
        return await self.db.mark_destiny_awarded(submission_id)

    async def award_destiny(self, user_id: int, destiny: int, reason: str, map_id: str, submission_id: int) -> None:
        await self.db.award_destiny(user_id, destiny, reason, map_id, submission_id)

    async def set_student_accounts(self, user_id: int, github_username: str, itch_username: str) -> None:
        await self.db.set_student_accounts(user_id, github_username, itch_username)

    async def add_peer_review_proof(self, submission_id: int, reviewer_user_id: int, review_url: str) -> bool:
        return await self.db.add_peer_review_proof(submission_id, reviewer_user_id, review_url)

    async def count_peer_review_proofs(self, submission_id: int) -> int:
        return await self.db.count_peer_review_proofs(submission_id)
