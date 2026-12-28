import discord
from discord.ext import commands
import datetime
import os
import re
from github import Github
from typing import Optional
import json
from datetime import datetime, timezone, timedelta
import urllib.parse
from typing import List
import uuid
import random
import asyncio
from bot.itch_reviews import post_itch_link_cta

# GitHub API configuration
GITHUB_TOKEN = os.getenv("GITHUB_TOKEN") or os.getenv("GH_TOKEN") or ""
GITHUB_ORG = os.getenv("GITHUB_ORG") or os.getenv("GH_ORG") or "ALLOY-MAP-HUB"

class GitHubCommands(commands.Cog):
    def __init__(self, bot, persistence=None):
        self.bot = bot
        self.db = persistence
        self.headers = {
            "Authorization": f"token {GITHUB_TOKEN}",
            "Accept": "application/vnd.github.v3+json"
        }
        print("GitHubCommands cog initialized")

    def _student_commands_enabled(self, ctx) -> bool:
        try:
            enabled = bool(getattr(ctx.bot, "config", {}).get("student_commands_enabled", True))
        except Exception:
            enabled = True
        try:
            founder_id = int(getattr(ctx.bot, "config", {}).get("admin_user_id", 0) or 0)
        except Exception:
            founder_id = 0
        return bool(enabled or (founder_id and int(ctx.author.id) == founder_id))

    async def _check_project_management(self, ctx, project_id: str) -> bool:
        firebase_sync = getattr(ctx.bot, "firebase_sync", None)
        fs_db = getattr(firebase_sync, "db", None)
        if not fs_db:
            return True
        try:
            doc_ref = fs_db.collection("projects").document(project_id)
            snap = await asyncio.to_thread(lambda: doc_ref.get())
            if not snap.exists:
                await ctx.send(embed=self._build_embed(
                    "Project Not Found",
                    f"`{project_id}` is not configured in Project Management. Ask an admin to add or unlock it.",
                    discord.Color.red(),
                ))
                return False
            data = snap.to_dict() or {}
            status = str(data.get("status") or "").strip().lower()
            if status != "available":
                status_label = status or "locked"
                await ctx.send(embed=self._build_embed(
                    "Project Locked",
                    f"`{project_id}` is not available yet (status: {status_label}).",
                    discord.Color.red(),
                ))
                return False
            return True
        except Exception as e:
            print(f"[firebase_sync] project check failed: {e}")
            await ctx.send(embed=self._build_embed(
                "Project Check Failed",
                "Could not verify project status. Try again later or contact an admin.",
                discord.Color.red(),
            ))
            return False


    async def _get_linked_github(self, discord_user_id: int) -> Optional[str]:
        try:
            if not self.db:
                return None
            student = await self.db.get_student(int(discord_user_id))
            if not student:
                return None
            return (student.get("github_username") or "").strip() or None
        except Exception:
            return None

    def _build_embed(self, title: str, description: str, color: discord.Color) -> discord.Embed:
        embed = discord.Embed(title=title, description=description, color=color)
        embed.set_footer(text=f"PIXEL | {datetime.now(timezone.utc).isoformat(timespec='seconds')}")
        return embed

    def _repo_full_name_from_url(self, repo_url: str) -> Optional[str]:
        u = (repo_url or "").strip()
        if not u:
            return None
        try:
            parsed = urllib.parse.urlparse(u)
            if parsed.netloc.lower().endswith("github.com"):
                parts = [p for p in parsed.path.split("/") if p]
                if len(parts) >= 2:
                    name = parts[1]
                    if name.endswith(".git"):
                        name = name[:-4]
                    return f"{parts[0]}/{name}"
        except Exception:
            pass
        try:
            if u.startswith("git@github.com:"):
                rest = u.split("git@github.com:", 1)[1]
                if rest.endswith(".git"):
                    rest = rest[:-4]
                if "/" in rest:
                    return rest
        except Exception:
            pass
        return None

    @commands.command(name="init")
    async def init(self, ctx, module_name: str):
        print(f"[github_commands] init received: module_name={module_name}")
        if not self._student_commands_enabled(ctx):
            await ctx.send(embed=self._build_embed("Paused", "Student commands are currently paused. Ask the founder to run !start.", discord.Color.red()))
            return

        requested = str(module_name).strip()
        if not re.match(r"^[A-Za-z0-9_-]+$", requested):
            await ctx.send(embed=self._build_embed(
                "Invalid Project Name",
                "Project names can only use letters, numbers, '-' and '_'",
                discord.Color.red(),
            ))
            return
        # Channel guard: only allow inside #init
        try:
            if not isinstance(ctx.channel, discord.TextChannel) or getattr(ctx.channel, "name", "").lower() != "init":
                err = (
                    "You can only use `!init` inside the #init channel. "
                    "Navigate to #init and try again."
                )
                await ctx.send(embed=self._build_embed("Wrong Channel", err, discord.Color.red()))
                return
        except Exception:
            await ctx.send(embed=self._build_embed("Wrong Channel", "Use !init inside #init.", discord.Color.red()))
            return

        # Validate project availability (accept subject as PDF or image)
        try:
            base_subjects = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "subjects"))
            # Fuzzy matcher: allow prefix names (e.g., MAP -> MAP00) and suggest options
            module_dir = os.path.join(base_subjects, requested)
            # Permissions check
            if not os.path.isdir(module_dir):
                # Try to find candidates by prefix
                try:
                    names = [d for d in os.listdir(base_subjects) if os.path.isdir(os.path.join(base_subjects, d))]
                except Exception:
                    names = []
                cand = [n for n in names if n.lower().startswith(requested.lower())]
                if len(cand) == 1:
                    module_name = cand[0]
                    module_dir = os.path.join(base_subjects, module_name)
                elif len(cand) > 1:
                    # Prefer {requested}00 if present; otherwise show suggestions
                    preferred = requested + "00"
                    if preferred in cand:
                        module_name = preferred
                        module_dir = os.path.join(base_subjects, module_name)
                    else:
                        opts = ", ".join(cand[:10])
                        await ctx.send(embed=self._build_embed("Project Ambiguous", f"Multiple projects match '{requested}': {opts}. Please use a specific name (e.g., MAP00).", discord.Color.red()))
                        return
                else:
                    await ctx.send(embed=self._build_embed("Project Not Found", f"'{requested}' is not available on the server.", discord.Color.red()))
                    return
            project_id = str(module_name or requested).strip().upper()
            ok = await self._check_project_management(ctx, project_id)
            if not ok:
                return
            try:
                can_read_base = os.access(base_subjects, os.R_OK)
                can_read_module = os.access(module_dir, os.R_OK)
            except Exception:
                can_read_base = True
                can_read_module = True
            if not (can_read_base and can_read_module):
                await ctx.send(embed=self._build_embed(
                    "Permission Denied",
                    "Bot lacks read access to the project files on the server.",
                    discord.Color.red()
                ))
                return
            subj_pdf = os.path.join(module_dir, "subject.pdf")
            subj_jpg = os.path.join(module_dir, f"{module_name}.jpg")
            subj_jpeg = os.path.join(module_dir, f"{module_name}.jpeg")
            subj_png = os.path.join(module_dir, f"{module_name}.png")
            subj_img_default = [os.path.join(module_dir, f"subject.{ext}") for ext in ("jpg", "jpeg", "png")]
            candidates = [p for p in [subj_pdf, subj_jpg, subj_jpeg, subj_png] if os.path.exists(p)]
            if not candidates:
                candidates = [p for p in subj_img_default if os.path.exists(p)]
            if not candidates:
                await ctx.send(embed=self._build_embed(
                    "Subject Missing",
                    "No subject file found. Accepted formats: PDF or image (JPG/JPEG/PNG).",
                    discord.Color.red()
                ))
                return
            subject_path = candidates[0]
            # If image, perform header validation; do not block submission on size
            if subject_path.lower().endswith((".jpg", ".jpeg", ".png")):
                try:
                    with open(subject_path, "rb") as f:
                        header = f.read(8)
                    is_jpeg = header[:3] == b"\xFF\xD8\xFF"
                    is_png = header[:8] == b"\x89PNG\r\n\x1a\n"
                    if not (is_jpeg or is_png):
                        await ctx.send(embed=self._build_embed(
                            "Invalid Subject Format",
                            "Subject image must be valid JPG/JPEG or PNG.",
                            discord.Color.red()
                        ))
                        ctx.bot.config["_last_subject_path"] = None
                    else:
                        ctx.bot.config["_last_subject_path"] = subject_path
                except Exception as e:
                    await ctx.send(embed=self._build_embed(
                        "Subject Validation Error",
                        f"Failed to validate subject image: {type(e).__name__}: {e}",
                        discord.Color.red()
                    ))
                    ctx.bot.config["_last_subject_path"] = None
            else:
                ctx.bot.config["_last_subject_path"] = subject_path
        except Exception as e:
            ts = datetime.now(timezone.utc).isoformat(timespec="seconds")
            print(f"[subjects] access error at {ts}: {e} | base={os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'subjects'))} | module={module_name}")
            await ctx.send(embed=self._build_embed("System Unavailable", "Subjects are temporarily unavailable on the server.", discord.Color.red()))
            return

        # Confirmation prompt before proceeding
        warning_text = (
            "Confirm your init using the buttons below."
        )
        embed = discord.Embed(title="Confirm Init", color=discord.Color.orange())
        embed.add_field(name="Module", value=f"`{module_name}`", inline=True)
        embed.description = warning_text

        class ConfirmView(discord.ui.View):
            def __init__(self, author_id: int):
                super().__init__(timeout=60)
                self.author_id = author_id
                self.value: Optional[bool] = None
            @discord.ui.button(label="Confirm", style=discord.ButtonStyle.success)
            async def confirm(self, interaction: discord.Interaction, button: discord.ui.Button):
                if interaction.user.id != self.author_id:
                    await interaction.response.send_message("Only the initializer can confirm.", ephemeral=True)
                    return
                self.value = True
                await interaction.response.edit_message(embed=embed, view=None)
                self.stop()
            @discord.ui.button(label="Cancel", style=discord.ButtonStyle.secondary)
            async def cancel(self, interaction: discord.Interaction, button: discord.ui.Button):
                if interaction.user.id != self.author_id:
                    await interaction.response.send_message("Only the initializer can cancel.", ephemeral=True)
                    return
                self.value = False
                await interaction.response.edit_message(content="init canceled.", view=None)
                self.stop()


        view = ConfirmView(ctx.author.id)
        await ctx.send(embed=embed, view=view)
        await view.wait()
        if not view.value:
            await ctx.send("init canceled.")
            return

        # Availability already validated above

        # Ensure token/org configured
        token = os.getenv("GITHUB_TOKEN") or os.getenv("GH_TOKEN") or ""
        org_name = os.getenv("GITHUB_ORG") or os.getenv("GH_ORG") or "ALLOY-MAP-HUB"
        if not token or not org_name:
            await ctx.send("❌ GitHub configuration missing. Set `GITHUB_TOKEN` and `GITHUB_ORG` in environment.")
            print("[github_commands] Missing GITHUB_TOKEN or GITHUB_ORG env vars")
            return
        # Student registration/upsert
        try:
            full_name = getattr(ctx.author, "display_name", ctx.author.name)
            student = await self.db.get_student(ctx.author.id) if self.db else None
            if not student:
                await self.db.upsert_student({
                    "user_id": ctx.author.id,
                    "full_name": full_name,
                    "total_xp": 0,
                    "projects_completed": [],
                    "current_project": None,
                    "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    "last_active": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                })
        except Exception as e:
            await ctx.send(embed=self._build_embed("Registration Error", f"Failed to register student: {e}", discord.Color.red()))
            return

        github_username = await self._get_linked_github(ctx.author.id)
        if not github_username:
            await ctx.send("❌ Your GitHub is not assigned yet. Ask an admin.")
            return

        # Cooldown check: block if pending exists or rejected within cooldown minutes
        try:
            import aiosqlite
            async with aiosqlite.connect(self.db.db.db_path) as sdb:
                sdb.row_factory = aiosqlite.Row
                async with sdb.execute(
                    """
                    SELECT id, status, phase, created_at, feedback FROM submissions
                        WHERE user_id = ? AND project_id = ?
                    ORDER BY created_at DESC LIMIT 1
                    """,
                    (ctx.author.id, module_name)
                ) as cur:
                    last = await cur.fetchone()
                if last:
                    last_status = str(last["status"] or "").lower()
                    last_phase = str(last["phase"] or "").lower()
                    if last_phase == "validated" or last_status == "approved":
                        await ctx.send(embed=self._build_embed(
                            "Already Validated",
                            "This project is already validated and cannot be resubmitted or re-initialized.",
                            discord.Color.green(),
                        ))
                        return
                    if last_status == "pending":
                        await ctx.send(embed=self._build_embed("Active Submission", "You already have a pending submission for this project.", discord.Color.orange()))
                        return
                    if last_status == "rejected":
                        fb = str(last["feedback"] if "feedback" in last.keys() else "")
                        if "Cancelled by admin" in fb:
                            # Admin cancellation removes cooldown
                            pass
                        else:
                            from datetime import datetime as dt
                            from datetime import timezone as tz
                            last_ts = dt.fromisoformat(str(last["created_at"]))
                            cooldown_minutes = int(os.getenv("REINIT_COOLDOWN_MINUTES", "1440"))
                            delta = dt.now(tz.utc) - last_ts.replace(tzinfo=tz.utc)
                            remain = cooldown_minutes - int(delta.total_seconds() // 60)
                            if remain > 0:
                                await ctx.send(embed=self._build_embed("Cooldown Active", f"Please wait {remain} minutes before reinitializing.", discord.Color.orange()))
                                return
                    try:
                        stu = await self.db.get_student(ctx.author.id)
                        can_ts = stu.get("can_re-init_at") if stu else None
                        if can_ts:
                            from datetime import datetime as dt
                            from datetime import timezone as tz
                            until = dt.fromisoformat(str(can_ts))
                            nowt = dt.now(tz.utc)
                            if nowt < until.replace(tzinfo=tz.utc):
                                remain_min = int((until.replace(tzinfo=tz.utc) - nowt).total_seconds() // 60)
                                await ctx.send(embed=self._build_embed("Cooldown Active", f"Please wait {remain_min} minutes before reinitializing.", discord.Color.orange()))
                                return
                    except Exception:
                        pass
        except Exception:
            pass

        # Timestamped repo name for uniqueness
        ts_name = datetime.now(timezone.utc).strftime("%Y-%m-%d-%H-%M-%S")
        repo_name = f"{module_name}-{github_username}-{ts_name}"

        # Create org repo and add collaborator
        try:
            gh = Github(token)
            org = gh.get_organization(org_name)
            # If repo exists, reuse; else create
            repo = None
            try:
                repo = org.get_repo(repo_name)
            except Exception:
                pass
            created_new_repo = False
            if repo is None:
                repo = org.create_repo(
                    name=repo_name,
                    private=True,
                    description=f"{module_name} submission by {github_username}",
                )
                created_new_repo = True
            # Add collaborator with push access (only the submitting student)
            try:
                repo.add_to_collaborators(github_username, permission="push")
            except Exception as e:
                # If already collaborator or pending invite, continue
                print(f"[github_commands] add collaborator warning: {e}")

            # Attach push webhook to the deployed bot endpoint
            try:
                webhook_url = os.getenv("WEBHOOK_URL") or os.getenv("GITHUB_WEBHOOK_URL") or ""
                webhook_secret = os.getenv("WEBHOOK_SECRET") or os.getenv("GITHUB_WEBHOOK_SECRET") or ""
                if webhook_url:
                    config = {"url": webhook_url, "content_type": "json"}
                    if webhook_secret:
                        config["secret"] = webhook_secret
                    existing_hooks = repo.get_hooks()
                    if not any(h.config.get("url") == webhook_url for h in existing_hooks):
                        repo.create_hook(name="web", config=config, events=["push"], active=True)
            except Exception as e:
                print(f"[github_commands] webhook create warn: {e}")

            # Create private thread under #init and post Repo Ready embed (pin)
            short_ts = datetime.now(timezone.utc).strftime("%H%M%S")
            thread_name = f"SUB-{module_name}-{github_username}-{short_ts}"
            thread = await ctx.channel.create_thread(
                name=thread_name,
                auto_archive_duration=10080,
                type=discord.ChannelType.private_thread,
                invitable=True,
            )
            try:
                await thread.add_user(ctx.author)
            except Exception:
                pass
            repo_link = getattr(repo, "html_url", repo.clone_url)
            embed_ready = discord.Embed(title="✅ Repository Ready", color=discord.Color.green())
            embed_ready.add_field(name="Project", value=f"`{module_name}`", inline=True)
            embed_ready.add_field(name="Repository", value=repo_link, inline=False)
            website_url = (os.getenv("WEBSITE_URL") or os.getenv("SITE_URL") or "https://alloy-hub.web.app").strip()
            if website_url:
                embed_ready.add_field(name="Website", value=website_url, inline=False)
            embed_ready.add_field(name="Next", value=f"Run `!push {module_name}` in this thread when you're done.", inline=False)
            embed_ready.set_footer(text=datetime.now(timezone.utc).isoformat(timespec="seconds"))
            msg = await thread.send(embed=embed_ready)
            try:
                await msg.pin()
            except Exception:
                pass
            if website_url:
                await thread.send(f"Subject is available on the website: {website_url}")
            # Persist submission row in SQLite persistence
            try:
                if self.db:
                    new_sub = await self.db.add_submission({
                        "user_id": ctx.author.id,
                        "project_id": module_name,
                        "repo_url": repo_link,
                        "commit_hash": "",
                        "status": "pending",
                        "phase": "waiting_for_push",
                        "thread_id": thread.id,
                        "feedback": f"thread_id={thread.id}",
                        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    })
                    try:
                        firebase_sync = getattr(self.bot, "firebase_sync", None)
                        sync_fn = getattr(firebase_sync, "_sync_submission_doc", None)
                        if firebase_sync and callable(sync_fn):
                            await sync_fn(int(new_sub.get("id") or 0))
                    except Exception as e:
                        print(f"[firebase_sync] submission push warn: {e}")
            except Exception as e:
                print(f"[persistence] add_submission failed: {e}")
            try:
                pass
            except Exception as e:
                print(f"[evaluation] create failed: {e}")
        except Exception as e:
            await ctx.send(f"❌ GitHub operation failed: {e}")
            print(f"[github_commands] GitHub operation failed: {e}")

    @commands.command(name="push")
    async def push(self, ctx, module_name: str):
        if not self._student_commands_enabled(ctx):
            await ctx.send(embed=self._build_embed("Paused", "Student commands are currently paused. Ask the founder to run !start.", discord.Color.red()))
            return
        if not isinstance(ctx.channel, discord.Thread):
            await ctx.send(embed=self._build_embed("Wrong Channel", "Use `!push` inside your submission thread.", discord.Color.red()))
            return
        if not self.db:
            await ctx.send(embed=self._build_embed("System Unavailable", "Database is not available.", discord.Color.red()))
            return

        thread = ctx.channel
        sub = await self.db.get_submission_by_thread(thread.id)
        if not sub:
            await ctx.send(embed=self._build_embed("Wrong Thread", "Use `!push` inside your submission thread.", discord.Color.red()))
            return

        sub_module = str(sub.get("project_id") or "")
        if sub_module.lower() != str(module_name).lower():
            await ctx.send(embed=self._build_embed("Wrong Project", f"Use `!push {sub_module}` for this thread.", discord.Color.red()))
            return

        is_admin = bool(getattr(ctx.author, "guild_permissions", None) and ctx.author.guild_permissions.administrator)
        if int(ctx.author.id) != int(sub.get("user_id") or 0) and not is_admin:
            await ctx.send(embed=self._build_embed("Permission Denied", "Only the submitter can use `!push` here.", discord.Color.red()))
            return

        phase = str(sub.get("phase") or "")
        if phase in ("waiting_for_peer_reviews", "validated"):
            await ctx.send(embed=self._build_embed("Already Started", "Peer review is already active for this submission.", discord.Color.orange()))
            return

        embed = discord.Embed(title="Confirm push", color=discord.Color.orange())
        embed.description = (
            "Click **Confirm** to close your GitHub repo access and proceed to Itch link.\n"
            "Click **Cancel** if you are not ready."
        )

        class ConfirmCloseView(discord.ui.View):
            def __init__(self, author_id: int):
                super().__init__(timeout=60)
                self.author_id = int(author_id)
                self.value: Optional[bool] = None

            @discord.ui.button(label="Confirm", style=discord.ButtonStyle.danger)
            async def confirm(self, interaction: discord.Interaction, button: discord.ui.Button):
                if int(interaction.user.id) != self.author_id:
                    await interaction.response.send_message("Only the submitter can confirm.", ephemeral=True)
                    return
                self.value = True
                await interaction.response.edit_message(embed=embed, view=None)
                self.stop()

            @discord.ui.button(label="Cancel", style=discord.ButtonStyle.secondary)
            async def cancel(self, interaction: discord.Interaction, button: discord.ui.Button):
                if int(interaction.user.id) != self.author_id:
                    await interaction.response.send_message("Only the submitter can cancel.", ephemeral=True)
                    return
                self.value = False
                await interaction.response.edit_message(content="Push canceled.", embed=None, view=None)
                self.stop()

        v = ConfirmCloseView(int(sub.get("user_id") or ctx.author.id))
        await ctx.send(embed=embed, view=v)
        await v.wait()
        if v.value is not True:
            return

        token = os.getenv("GITHUB_TOKEN") or os.getenv("GH_TOKEN") or ""
        if token:
            try:
                repo_full_name = self._repo_full_name_from_url(str(sub.get("repo_url") or ""))
                if repo_full_name:
                    gh = Github(token)
                    repo = gh.get_repo(repo_full_name)
                    try:
                        github_username = await self._get_linked_github(int(sub.get("user_id") or 0))
                        if github_username:
                            try:
                                repo.remove_from_collaborators(github_username)
                            except Exception:
                                pass
                    except Exception:
                        pass
            except Exception as e:
                print(f"[github_commands] repo close warn: {e}")

        try:
            await self.db.set_submission_phase(int(sub["id"]), "code_submitted_waiting_for_itch")
        except Exception:
            pass

        try:
            firebase_sync = getattr(self.bot, "firebase_sync", None)
            sync_fn = getattr(firebase_sync, "_sync_submission_doc", None)
            if firebase_sync and callable(sync_fn):
                await sync_fn(int(sub.get("id") or 0))
        except Exception as e:
            print(f"[firebase_sync] submission push warn: {e}")

        await post_itch_link_cta(thread, self.db, int(sub.get("user_id") or 0), sub_module)

    async def _offer_corrector_selection(self, thread: discord.Thread, submitter_id: int, module_name: str, repo_url: str):
        await post_itch_link_cta(thread, self.db, submitter_id, module_name)

# Dashboard data helpers (local JSON under MAP-Dashboard/data)
def _dashboard_data_dir() -> str:
    base = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "MAP-Dashboard", "data"))
    try:
        os.makedirs(base, exist_ok=True)
    except Exception:
        pass
    return base

def _path(filename: str) -> str:
    return os.path.join(_dashboard_data_dir(), filename)

def load_json(filename: str) -> dict:
    path = _path(filename)
    if not os.path.exists(path):
        if filename == "students.json":
            data = {"students": []}
        elif filename == "projects.json":
            data = {"projects": []}
        elif filename == "command_logs.json":
            data = {"logs": []}
        else:
            data = {}
        try:
            with open(path, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=2)
        except Exception:
            pass
        return data
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}

def save_json(filename: str, data: dict) -> None:
    path = _path(filename)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)

def add_student(discord_id: str, name: str, github_username: str) -> None:
    doc = load_json("students.json")
    students = doc.get("students", [])
    existing = next((s for s in students if s.get("discord_id") == str(discord_id)), None)
    if existing:
        existing["discord_name"] = name
        existing["github_username"] = github_username
    else:
        students.append({
            "discord_id": str(discord_id),
            "discord_name": name,
            "github_username": github_username,
            "destiny": 0
        })
    doc["students"] = students
    save_json("students.json", doc)

def add_project(student_id: str, name: str, project_name: str, repo_url: str, repo_name: Optional[str] = None) -> dict:
    doc = load_json("projects.json")
    projects = doc.get("projects", [])
    existing = next((p for p in projects if p.get("student_discord_id") == str(student_id) and p.get("project_name") == project_name and (repo_name and p.get("repo_name") == repo_name)), None)
    if existing:
        existing["student_name"] = name
        existing["repo_url"] = repo_url
        existing["repo_name"] = repo_name or existing.get("repo_name", "")
        project = existing
    else:
        project = {
            "student_discord_id": str(student_id),
            "student_name": name,
            "project_name": project_name,
            "repo_url": repo_url,
            "repo_name": repo_name or "",
            "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "push_count": 0,
            "commits": []
        }
        projects.append(project)
    doc["projects"] = projects
    save_json("projects.json", doc)
    return project

def add_command_log(discord_id: str, name: str, command: str) -> None:
    doc = load_json("command_logs.json")
    logs = doc.get("logs", [])
    logs.append({
        "discord_id": str(discord_id),
        "discord_name": name,
        "command": command,
        "timestamp": datetime.now(timezone.utc).isoformat(timespec="seconds")
    })
    doc["logs"] = logs[-500:]  # keep last 500
    save_json("command_logs.json", doc)

def _rotation_path() -> str:
    return _path("rotation.json")

def load_rotation() -> dict:
    p = _rotation_path()
    try:
        if not os.path.exists(p):
            return {"order": [], "index": 0}
        with open(p, "r", encoding="utf-8") as f:
            return json.load(f) or {"order": [], "index": 0}
    except Exception:
        return {"order": [], "index": 0}

def save_rotation(data: dict) -> None:
    try:
        with open(_rotation_path(), "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)
    except Exception:
        pass

def next_correctors(pool_ids: list, exclude_ids: list, count: int = 3) -> list:
    rot = load_rotation()
    order = [i for i in rot.get("order", []) if i in pool_ids]
    if not order:
        order = pool_ids[:]
        rot["order"] = order
        rot["index"] = 0
    idx = int(rot.get("index", 0))
    chosen = []
    seen = set(exclude_ids or [])
    n = len(order)
    for _ in range(n):
        cid = order[idx % n]
        idx += 1
        if cid in seen:
            continue
        chosen.append(cid)
        if len(chosen) >= count:
            break
    rot["index"] = idx % n if n > 0 else 0
    save_rotation(rot)
    return chosen

def update_student_destiny(discord_id: str, destiny_amount: int) -> int:
    doc = load_json("students.json")
    students = doc.get("students", [])
    existing = next((s for s in students if s.get("discord_id") == str(discord_id)), None)
    if not existing:
        existing = {"discord_id": str(discord_id), "discord_name": str(discord_id), "github_username": "", "destiny": 0}
        students.append(existing)
    current = int(existing.get("destiny", 0))
    existing["destiny"] = current + int(destiny_amount)
    doc["students"] = students
    save_json("students.json", doc)
    return existing["destiny"]

def increment_push_count(repo_url: str) -> None:
    doc = load_json("projects.json")
    projects = doc.get("projects", [])
    for p in projects:
        if p.get("repo_url") == repo_url:
            p["push_count"] = int(p.get("push_count", 0)) + 1
            break
    save_json("projects.json", doc)

def _compute_leaderboard(students: list) -> list:
    sorted_students = sorted(students, key=lambda s: int(s.get("destiny", 0)), reverse=True)
    leaderboard = []
    for i, s in enumerate(sorted_students[:50], start=1):
        leaderboard.append({
            "rank": i,
            "name": s.get("discord_name"),
            "github": s.get("github_username"),
            "destiny": int(s.get("destiny", 0))
        })
    return leaderboard

def generate_dashboard_json() -> dict:
    students_doc = load_json("students.json")
    projects_doc = load_json("projects.json")
    logs_doc = load_json("command_logs.json")
    students = students_doc.get("students", [])
    projects = projects_doc.get("projects", [])
    logs = logs_doc.get("logs", [])
    total_destiny = sum(int(s.get("destiny", 0)) for s in students)
    return {
        "last_updated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "total_students": len(students),
        "total_projects": len(projects),
        "total_destiny": total_destiny,
        "students": students,
        "projects": projects,
        "leaderboard": _compute_leaderboard(students),
        "recent_activity": logs[-15:]
    }

def push_dashboard_to_github() -> Optional[str]:
    token = os.getenv("GITHUB_TOKEN") or os.getenv("GH_TOKEN") or ""
    repo_full = os.getenv("DASHBOARD_REPO") or ""
    if not token or not repo_full:
        print("[dashboard] Missing GITHUB_TOKEN or DASHBOARD_REPO")
        return None
    gh = Github(token)
    try:
        repo = gh.get_repo(repo_full)
        content = json.dumps(generate_dashboard_json(), indent=2)
        path = "data/dashboard.json"
        sha = None
        try:
            existing = repo.get_contents(path)
            sha = existing.sha
        except Exception:
            sha = None
        if sha:
            res = repo.update_file(path=path, message="chore: update dashboard", content=content, sha=sha)
        else:
            res = repo.create_file(path=path, message="chore: add dashboard", content=content)
        return res.get("content").path if isinstance(res, dict) else path
    except Exception as e:
        print(f"[dashboard] push failed: {e}")
        return None

def setup(bot):
    """Add the GitHub commands cog to the bot."""
    persistence = getattr(bot, "persistence", None) or getattr(bot, "db", None)
    if persistence is None:
        try:
            from storage.persistence import Persistence
            base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "data"))
            os.makedirs(base_dir, exist_ok=True)
            persistence = Persistence(os.path.join(base_dir, "pixel.db"))
            try:
                bot.loop.create_task(persistence.ensure_initialized())
            except Exception:
                pass
        except Exception:
            persistence = None
    bot.add_cog(GitHubCommands(bot, persistence))
