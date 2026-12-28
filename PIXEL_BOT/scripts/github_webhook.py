"""
GitHub webhook handler to update MAP dashboard push counts and Destiny.

Usage:
  - Configure GitHub to send push events to this endpoint (see README).
  - This script expects local JSONs under ../../MAP-Dashboard/data/
    - It updates projects.json push_count, students.json destiny, appends command_logs.json,
    regenerates dashboard.json, and optionally pushes to GitHub via PyGithub.
"""
import os
import json
from datetime import datetime, timezone
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parents[2] / "MAP-Dashboard" / "data"
STUDENTS = DATA_DIR / "students.json"
PROJECTS = DATA_DIR / "projects.json"
LOGS = DATA_DIR / "command_logs.json"
DASHBOARD = DATA_DIR / "dashboard.json"

# ---------- Helpers ----------
def load_json(path: Path):
    if not path.exists():
        return {}
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


def save_json(path: Path, data: dict):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

# Additional helpers for student lookup and first-commit tracking

def get_github_username_for_discord(discord_id: str) -> str | None:
    data = load_json(STUDENTS)
    for s in data.get("students", []):
        if s.get("discord_id") == str(discord_id):
            return s.get("github_username")
    return None


def set_first_commit_for_project(repo_url: str, commit: dict) -> dict | None:
    data = load_json(PROJECTS)
    projects = data.get("projects", [])
    for p in projects:
        if p.get("repo_url") == repo_url:
            if not p.get("first_commit"):
                p["first_commit"] = {
                    "hash": commit.get("id") or commit.get("sha") or "",
                    "timestamp": commit.get("timestamp") or datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    "message": commit.get("message") or ""
                }
                save_json(PROJECTS, {"projects": projects})
            return p
    return None


def generate_readme_content(project: dict, student_github: str, student_discord: str, first_commit: dict) -> str:
    return (
        f"# {project.get('project_name', project.get('repo_name','Project'))}\n\n"
        f"- Student GitHub: {student_github}\n"
        f"- Student Discord ID: {student_discord}\n"
        f"- Module/Project: {project.get('project_name', '')}\n"
        f"- Initial Commit: {first_commit.get('hash','')}\n"
        f"- Commit Timestamp: {first_commit.get('timestamp','')}\n"
        f"- Commit Message: {first_commit.get('message','')}\n"
    )


def add_command_log(discord_id: str, name: str, command: str):
    logs = load_json(LOGS)
    arr = logs.get("logs", [])
    arr.append({
        "discord_id": discord_id,
        "discord_name": name,
        "command": command,
        "timestamp": datetime.now(timezone.utc).isoformat()
    })
    logs["logs"] = arr
    save_json(LOGS, logs)


def increment_push_count(repo_url: str) -> dict | None:
    data = load_json(PROJECTS)
    projects = data.get("projects", [])
    for p in projects:
        if p.get("repo_url") == repo_url:
            p["push_count"] = int(p.get("push_count", 0)) + 1
            save_json(PROJECTS, {"projects": projects})
            return p
    return None


def update_student_destiny(discord_id: str, destiny_amount: int):
    data = load_json(STUDENTS)
    students = data.get("students", [])
    for s in students:
        if s.get("discord_id") == discord_id:
            current = int(s.get("destiny", 0))
            s["destiny"] = current + int(destiny_amount)
            break
    save_json(STUDENTS, {"students": students})


def generate_dashboard_json():
    students = load_json(STUDENTS).get("students", [])
    projects = load_json(PROJECTS).get("projects", [])
    logs = load_json(LOGS).get("logs", [])
    total_destiny = sum(int(s.get("destiny", 0)) for s in students)
    leaderboard = sorted([
        {
            "rank": i+1,
            "name": s.get("discord_name"),
            "github": s.get("github_username"),
            "destiny": int(s.get("destiny", 0))
        }
        for i, s in enumerate(sorted(students, key=lambda x: int(x.get("destiny", 0)), reverse=True))
    ], key=lambda x: x["rank"])
    dash = {
        "last_updated": datetime.now(timezone.utc).isoformat(),
        "total_students": len(students),
        "total_projects": len(projects),
        "total_destiny": total_destiny,
        "students": students,
        "projects": projects,
        "leaderboard": leaderboard,
        "recent_activity": logs[-50:],
    }
    save_json(DASHBOARD, dash)
    return dash


def push_dashboard_to_github_if_available():
    try:
        from github import Github  # PyGithub
    except Exception:
        return False
    token = os.getenv("GITHUB_TOKEN")
    repo_name = os.getenv("DASHBOARD_REPO", "oCHIKIo/MAP-Dashboard")
    if not token:
        return False
    g = Github(token)
    repo = g.get_repo(repo_name)
    path = "data/dashboard.json"
    try:
        file = repo.get_contents(path)
        repo.update_file(path, "Update dashboard.json via webhook", DASHBOARD.read_text(encoding="utf-8"), file.sha, branch="main")
    except Exception:
        repo.create_file(path, "Create dashboard.json via webhook", DASHBOARD.read_text(encoding="utf-8"), branch="main")
    return True

# ---------- Handler ----------
def process_push_event(payload: dict):
    # Construct repo_url from payload
    repo_full_name = (
        payload.get("repository", {}).get("full_name")
        or f"{payload.get('organization', {}).get('login','')}/{payload.get('repository', {}).get('name','')}"
    )
    repo_url = f"https://github.com/{repo_full_name}"

    # Update push count and award Destiny
    project = increment_push_count(repo_url)
    if project:
        first_push = int(project.get("push_count", 0)) == 1
        destiny = 50 if first_push else 10
        update_student_destiny(project.get("student_discord_id"), destiny)
        add_command_log(project.get("student_discord_id"), project.get("student_name"), f"Webhook push {repo_full_name}")
        # On first push: record commit details, reduce permissions to read-only, and add README
        if first_push:
            head_commit = payload.get("head_commit", {}) or {}
            project = set_first_commit_for_project(repo_url, head_commit) or project
            try:
                from github import Github
                token = os.getenv("GITHUB_TOKEN")
                if token:
                    g = Github(token)
                    repo = g.get_repo(repo_full_name)
                    student_github = get_github_username_for_discord(project.get("student_discord_id")) or ""
                    if student_github:
                        try:
                            repo.add_to_collaborators(student_github, permission="pull")
                        except Exception:
                            pass
                    first_commit = project.get("first_commit", {
                        "hash": head_commit.get("id", ""),
                        "timestamp": head_commit.get("timestamp", ""),
                        "message": head_commit.get("message", "")
                    })
                    content = generate_readme_content(project, student_github, project.get("student_discord_id",""), first_commit)
                    try:
                        file = repo.get_contents("README.md")
                        repo.update_file("README.md", "Add README with student and initial commit details", content, file.sha)
                    except Exception:
                        repo.create_file("README.md", "Add README with student and initial commit details", content)
            except Exception:
                # Avoid failing webhook processing if GitHub operations fail
                pass
        dash = generate_dashboard_json()
        pushed = push_dashboard_to_github_if_available()
        return {"updated": True, "destiny_awarded": destiny, "pushed": pushed, "dashboard": dash}
    return {"updated": False}

# Optional simple test runner
if __name__ == "__main__":
    # Simulate a GitHub push event payload
    sample = {"repository": {"full_name": "MAP-School/chiki-CPP00-20251015"}}
    result = process_push_event(sample)
    print("Result:", result)
