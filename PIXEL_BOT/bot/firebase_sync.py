"""
Firebase Sync Module for PIXEL Discord Bot
Handles communication between the website admin panel and Discord bot via Firebase Firestore
"""

import asyncio
import json
import os
import logging
import re
import time
from datetime import datetime, timezone
from typing import Any, Dict, Optional, Callable

try:
    import discord
except Exception:
    discord = None


# Firebase Admin SDK
try:
    import firebase_admin
    from firebase_admin import auth, credentials, firestore
    from google.cloud.firestore_v1 import AsyncClient, FieldFilter
    FIREBASE_AVAILABLE = True
except ImportError:
    FIREBASE_AVAILABLE = False
    print("[firebase_sync] Firebase Admin SDK not installed. Run: pip install firebase-admin")

try:
    from google.api_core import exceptions as gcloud_exceptions
except Exception:
    gcloud_exceptions = None

try:
    from google.auth import exceptions as auth_exceptions
except Exception:
    auth_exceptions = None


logger = logging.getLogger(__name__)


def to_timestamp(val) -> float:
    if val is None:
        return 0.0
    if isinstance(val, (int, float)):
        return float(val)
    if hasattr(val, 'timestamp'):
        try:
            return float(val.timestamp())
        except Exception:
            pass
    return 0.0


class FirebaseSync:
    """
    Handles Firebase Firestore operations for website-bot communication.

    The website writes commands to the 'commands' collection with status 'pending'.
    This bot watches for pending commands, executes them, and updates the status.
    """

    def __init__(self, bot, persistence):
        """
        Initialize Firebase sync.

        Args:
            bot: The Discord bot instance
            persistence: The persistence layer (for database operations)
        """
        self.bot = bot
        self.persistence = persistence
        self.db = None
        self._listener_task = None
        self._sync_task = None
        self._status_task = None
        self._channel_task = None
        self._running = False
        self.project_id: Optional[str] = None
        self._firebase_app = None
        self._last_reauth_ts = 0.0
        self._reauth_cooldown_seconds = int(os.getenv("FIREBASE_REAUTH_COOLDOWN_SECONDS", "60"))
        self._sync_backoff_seconds = 0
        self._status_backoff_seconds = 0
        self._channel_backoff_seconds = 0

        # Command handlers mapping
        self.command_handlers: Dict[str, Callable] = {
            'announcement': self._handle_announcement,
            'dm': self._handle_dm,
            'bulk_dm': self._handle_bulk_dm,
            'student_notification': self._handle_student_notification,
            'add_student': self._handle_add_student,
            'remove_student': self._handle_remove_student,
            'give_destiny': self._handle_give_destiny,
            'approve_submission': self._handle_approve_submission,
            'unvalidate_submission': self._handle_unvalidate_submission,
            'reject_submission': self._handle_reject_submission,
            'cancel_submission': self._handle_cancel_submission,
            'delete_submission': self._handle_delete_submission,
            'assign_accounts': self._handle_assign_accounts,
            'toggle_system': self._handle_toggle_system,
        }

    async def initialize(self, force_reinit: bool = False) -> bool:
        """
        Initialize Firebase connection.

        Returns:
            True if initialization successful, False otherwise
        """
        if not FIREBASE_AVAILABLE:
            logger.error("Firebase Admin SDK not available")
            return False

        try:
            cred_obj = None

            service_account_json = (os.getenv("FIREBASE_SERVICE_ACCOUNT_JSON") or "").strip()
            if service_account_json:
                try:
                    sa = json.loads(service_account_json)
                    self.project_id = sa.get("project_id") or self.project_id
                    cred_obj = credentials.Certificate(sa)
                except Exception as e:
                    logger.error(f"Invalid FIREBASE_SERVICE_ACCOUNT_JSON: {e}")
                    return False
            else:
                cred_path = os.getenv('FIREBASE_CREDENTIALS', 'firebase-service-account.json')
                if not os.path.isabs(cred_path):
                    repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
                    cred_path = os.path.join(repo_root, cred_path)

                if not os.path.exists(cred_path):
                    logger.error(f"Firebase credentials file not found: {cred_path}")
                    logger.info("Set FIREBASE_CREDENTIALS to your service account json path, or set FIREBASE_SERVICE_ACCOUNT_JSON.")
                    return False

                try:
                    with open(cred_path, "r", encoding="utf-8") as f:
                        sa = json.load(f)
                    self.project_id = sa.get("project_id") or self.project_id
                except Exception:
                    pass
                cred_obj = credentials.Certificate(cred_path)

            expected_project_id = (os.getenv("EXPECTED_FIREBASE_PROJECT_ID") or "alloy-hub").strip()
            if self.project_id and expected_project_id and self.project_id != expected_project_id:
                logger.error(f"Firebase project mismatch: credentials={self.project_id} expected={expected_project_id}")
                return False

            # Initialize Firebase app if not already done
            if force_reinit and firebase_admin._apps:
                try:
                    if self._firebase_app:
                        firebase_admin.delete_app(self._firebase_app)
                    else:
                        firebase_admin.delete_app(firebase_admin.get_app())
                except Exception:
                    pass
                self._firebase_app = None

            if not firebase_admin._apps:
                self._firebase_app = firebase_admin.initialize_app(cred_obj)
            else:
                try:
                    self._firebase_app = firebase_admin.get_app()
                except Exception:
                    self._firebase_app = None

            self.db = firestore.client()
            logger.info("Firebase initialized successfully")

            admin_email = (os.getenv("ALLOY_ADMIN_EMAIL") or "").strip()
            if admin_email:
                try:
                    user = auth.get_user_by_email(admin_email)
                    existing = (user.custom_claims or {}).get("admin") is True
                    if not existing:
                        auth.set_custom_user_claims(user.uid, {"admin": True})
                        logger.info(f"Set Firebase custom claim admin=true for {admin_email}")
                except Exception as e:
                    logger.warning(f"Could not set admin custom claim for {admin_email}: {e}")

            return True

        except Exception as e:
            logger.error(f"Failed to initialize Firebase: {e}")
            return False

    def _is_auth_error(self, err: Exception) -> bool:
        if gcloud_exceptions and isinstance(err, getattr(gcloud_exceptions, "Unauthenticated", ())):
            return True
        if auth_exceptions and isinstance(err, getattr(auth_exceptions, "RefreshError", ())):
            return True
        msg = str(err).lower()
        return (
            "access_token_expired" in msg
            or "invalid authentication credentials" in msg
            or "unauthenticated" in msg
            or "401" in msg
        )

    def _is_quota_error(self, err: Exception) -> bool:
        if gcloud_exceptions and isinstance(err, getattr(gcloud_exceptions, "ResourceExhausted", ())):
            return True
        msg = str(err).lower()
        return (
            "quota exceeded" in msg
            or "resource exhausted" in msg
            or "rate limit" in msg
            or "429" in msg
        )

    def _bump_backoff(self, current: int, base: int, max_backoff: int) -> int:
        base = max(5, int(base))
        max_backoff = max(base, int(max_backoff))
        if current <= 0:
            return min(max_backoff, max(base * 2, 30))
        return min(max_backoff, current * 2)

    async def _maybe_reinit_firestore(self, err: Exception) -> bool:
        if not self._is_auth_error(err):
            return False
        now = time.time()
        cooldown = max(10, int(self._reauth_cooldown_seconds))
        if now - self._last_reauth_ts < cooldown:
            return False
        self._last_reauth_ts = now
        logger.warning("Firebase auth error detected; reinitializing app")
        self.db = None
        return await self.initialize(force_reinit=True)

    async def start(self) -> bool:
        """Start the Firebase sync service."""
        if not self.db:
            success = await self.initialize()
            if not success:
                logger.warning("Firebase not initialized, sync disabled")
                return False

        self._running = True

        # Start command watcher
        self._listener_task = asyncio.create_task(self._watch_commands())

        # Start periodic sync
        self._sync_task = asyncio.create_task(self._periodic_sync())

        # Keep bot status fresh even if full sync is slow
        self._status_task = asyncio.create_task(self._status_heartbeat())

        # Keep Discord channel list fresh
        self._channel_task = asyncio.create_task(self._channel_heartbeat())

        logger.info("Firebase sync started")
        return True

    async def stop(self):
        """Stop the Firebase sync service."""
        self._running = False

        if self._listener_task:
            self._listener_task.cancel()
        if self._sync_task:
            self._sync_task.cancel()
        if self._status_task:
            self._status_task.cancel()
        if self._channel_task:
            self._channel_task.cancel()

        logger.info("Firebase sync stopped")

    def _default_destiny_reward(self) -> int:
        try:
            return max(0, int(os.getenv("DEFAULT_DESTINY_REWARD", "100")))
        except Exception:
            return 100

    async def get_project_destiny_reward(self, project_id: str) -> int:
        reward = self._default_destiny_reward()
        if not self.db:
            return reward
        pid = str(project_id or "").strip().upper()
        if not pid:
            return reward
        try:
            doc_ref = self.db.collection("projects").document(pid)
            snap = await asyncio.to_thread(lambda: doc_ref.get())
            if not snap.exists:
                return reward
            data = snap.to_dict() or {}
            raw = data.get("destinyReward")
            if raw is None:
                return reward
            return max(0, int(raw))
        except Exception:
            return reward

    async def sync_student_doc(self, user_id: int) -> None:
        if not self.db or not user_id:
            return
        try:
            student = await self.persistence.get_student(int(user_id))
            if not student:
                return

            uid_str = str(user_id)
            doc_ref = self.db.collection("students").document(uid_str)
            snap = await asyncio.to_thread(lambda: doc_ref.get())
            if snap.exists:
                fs_data = snap.to_dict() or {}
                fs_updated_at = fs_data.get('updatedAt')
                fs_synced_at = fs_data.get('syncedAt')

                should_update_sqlite = False
                if fs_updated_at:
                    t_up = to_timestamp(fs_updated_at)
                    t_sync = to_timestamp(fs_synced_at)
                    if t_up > t_sync:
                        should_update_sqlite = True

                if should_update_sqlite:
                    fs_github = fs_data.get('githubUsername')
                    fs_itch = fs_data.get('itchUsername')
                    if fs_github != student.get('github_username') or fs_itch != student.get('itch_username'):
                        logger.info(f"Student {uid_str} updated profile on website. Syncing to SQLite: GitHub={fs_github}, Itch={fs_itch}")
                        await self.persistence.db.set_student_accounts(int(user_id), fs_github, fs_itch)
                        student = await self.persistence.get_student(int(user_id))
                        if not student:
                            return

            await asyncio.to_thread(lambda: doc_ref.set({
                "destinyBalance": student.get("destiny_balance", 0),
                "githubUsername": student.get("github_username"),
                "itchUsername": student.get("itch_username"),
                "lastActive": student.get("last_active"),
                "syncedAt": firestore.SERVER_TIMESTAMP
            }, merge=True))
        except Exception as e:
            logger.error(f"Error in sync_student_doc for {user_id}: {e}")
            return

    async def _watch_commands(self):
        """Watch for pending commands from the website."""
        logger.info("Watching for commands from website...")

        while self._running:
            try:
                # Query pending commands
                commands_ref = self.db.collection('commands')
                docs = await asyncio.to_thread(
                    lambda: list(commands_ref.where(filter=FieldFilter("status", "==", "pending")).stream())
                )

                def sort_key(doc_snap):
                    try:
                        data = doc_snap.to_dict() or {}
                        created_at = data.get("createdAt")
                        if hasattr(created_at, "timestamp"):
                            return float(created_at.timestamp())
                        if isinstance(created_at, datetime):
                            return float(created_at.timestamp())
                        return 0.0
                    except Exception:
                        return 0.0

                docs.sort(key=sort_key)

                for doc in docs:
                    if not self._running:
                        break

                    claimed = await self._claim_command(doc.id)
                    if not claimed:
                        continue

                    command = doc.to_dict() or {}
                    command['_id'] = doc.id

                    # Execute the command
                    await self._execute_command(doc.id, command)

                # Wait before checking again
                await asyncio.sleep(2)

            except Exception as e:
                logger.error(f"Error watching commands: {e}")
                await self._maybe_reinit_firestore(e)
                await asyncio.sleep(5)

    async def _claim_command(self, doc_id: str) -> bool:
        if not self.db:
            return False

        doc_ref = self.db.collection("commands").document(doc_id)

        def claim_sync() -> bool:
            transaction = self.db.transaction()

            @firestore.transactional
            def _claim(transaction):
                snap = doc_ref.get(transaction=transaction)
                if not snap.exists:
                    return False
                data = snap.to_dict() or {}
                if data.get("status") != "pending":
                    return False
                transaction.update(doc_ref, {
                    "status": "processing",
                    "processingAt": firestore.SERVER_TIMESTAMP,
                    "worker": {
                        "pid": os.getpid(),
                        "projectId": self.project_id
                    }
                })
                return True

            return bool(_claim(transaction))

        return await asyncio.to_thread(claim_sync)

    async def _execute_command(self, doc_id: str, command: Dict[str, Any]):
        """
        Execute a command from the website.

        Args:
            doc_id: The Firestore document ID
            command: The command data
        """
        cmd_type = command.get('type')
        payload = command.get('payload', {})

        logger.info(f"Executing command: {cmd_type} (ID: {doc_id})")

        try:
            # Get the handler
            handler = self.command_handlers.get(cmd_type)

            if not handler:
                raise ValueError(f"Unknown command type: {cmd_type}")

            # Execute the handler
            result = await handler(payload)

            # Update status to completed
            await asyncio.to_thread(lambda: self.db.collection('commands').document(doc_id).update({
                'status': 'completed',
                'executedAt': firestore.SERVER_TIMESTAMP,
                'result': result
            }))

            logger.info(f"Command completed: {cmd_type} - {result.get('message', 'Success')}")
            await self._notify_admin(doc_id, cmd_type, True, payload, result.get("message", "Success"))

        except Exception as e:
            logger.error(f"Command failed: {cmd_type} - {e}")

            # Update status to failed
            await asyncio.to_thread(lambda: self.db.collection('commands').document(doc_id).update({
                'status': 'failed',
                'executedAt': firestore.SERVER_TIMESTAMP,
                'result': {
                    'success': False,
                    'message': str(e)
                }
            }))
            await self._notify_admin(doc_id, cmd_type, False, payload, str(e))

    async def _notify_admin(self, doc_id: str, cmd_type: str, success: bool, payload: Dict[str, Any], message: str):
        try:
            admin_user_id = int((getattr(self.bot, "config", {}) or {}).get("admin_user_id", 0) or 0)
            if not admin_user_id:
                return
            user = await self.bot.fetch_user(admin_user_id)
            if not user:
                return

            status = "SUCCESS" if success else "FAILED"
            color = None
            if discord:
                color = discord.Color.green() if success else discord.Color.red()

            def clip(v: Any, n: int = 256) -> str:
                s = "" if v is None else str(v)
                s = s.replace("\r", " ").strip()
                return s if len(s) <= n else (s[: n - 3] + "...")

            details: Dict[str, str] = {}
            if cmd_type == "announcement":
                details["Channel"] = clip(payload.get("channelId"))
                details["Ping everyone"] = "Yes" if payload.get("pingEveryone") else "No"
                details["Content"] = clip(payload.get("content"), 180)
            elif cmd_type == "dm":
                details["User ID"] = clip(payload.get("userId"))
                details["Content"] = clip(payload.get("content"), 180)
            elif cmd_type == "bulk_dm":
                details["Users"] = clip(", ".join([str(x) for x in (payload.get("userIds") or [])]) , 180)
                details["Content"] = clip(payload.get("content"), 180)
            elif cmd_type == "give_destiny":
                details["User ID"] = clip(payload.get("userId"))
                details["Amount"] = clip(payload.get("amount"))
                details["Reason"] = clip(payload.get("reason"), 180)
            elif cmd_type == "assign_accounts":
                details["User ID"] = clip(payload.get("userId"))
                details["GitHub"] = clip(payload.get("githubUsername"))
                details["Itch"] = clip(payload.get("itchUsername"))
            elif cmd_type == "toggle_system":
                details["Enabled"] = "Yes" if payload.get("enabled") else "No"
            elif cmd_type == "add_student":
                details["User ID"] = clip(payload.get("userId"))
                details["Full name"] = clip(payload.get("fullName"), 180)
                if payload.get("githubUsername"):
                    details["GitHub"] = clip(payload.get("githubUsername"))
                if payload.get("itchUsername"):
                    details["Itch"] = clip(payload.get("itchUsername"))
            elif cmd_type == "remove_student":
                details["User ID"] = clip(payload.get("userId"))

            if discord:
                embed = discord.Embed(
                    title=f"WEB COMMAND {status}",
                    color=color,
                    timestamp=datetime.now(timezone.utc)
                )
                embed.add_field(name="Type", value=f"`{clip(cmd_type, 64)}`", inline=True)
                embed.add_field(name="Command ID", value=f"`{clip(doc_id, 80)}`", inline=False)
                if self.project_id:
                    embed.add_field(name="Firebase Project", value=f"`{clip(self.project_id, 64)}`", inline=True)
                for k, v in details.items():
                    embed.add_field(name=k, value=v or "-", inline=False)
                embed.add_field(name="Result", value=clip(message, 512) or "-", inline=False)
                await user.send(embed=embed)
            else:
                lines = [f"[WEB COMMAND {status}] {cmd_type} (id={doc_id})", clip(message, 512)]
                for k, v in details.items():
                    lines.append(f"{k}: {v}")
                await user.send("\n".join([l for l in lines if l]))
        except Exception:
            return

    # ==================== Command Handlers ====================

    def _normalize_handle(self, raw: str) -> str:
        return re.sub(r"[^a-z0-9_]", "", (raw or "").strip().lower())

    def _replace_simple_mentions(self, guild, content: str) -> str:
        if not guild or not content:
            return content

        tokens = set(re.findall(r"(?<!<)@([A-Za-z0-9_]{2,32})", content))
        tokens = {t for t in tokens if t and t.lower() not in {"everyone", "here"}}
        if not tokens:
            return content

        members = list(getattr(guild, "members", []) or [])
        for token in sorted(tokens, key=len, reverse=True):
            key = self._normalize_handle(token)
            if not key:
                continue

            matches = []
            for m in members:
                try:
                    name = self._normalize_handle(getattr(m, "name", ""))
                    disp = self._normalize_handle(getattr(m, "display_name", ""))
                    if key and (name == key or disp == key):
                        matches.append(m)
                except Exception:
                    continue

            if len(matches) == 1:
                m = matches[0]
                content = re.sub(rf"(?<!<)@{re.escape(token)}\b", str(getattr(m, "mention", f"<@{getattr(m, 'id', 0)}>")), content)

        return content

    async def _ensure_student(self, user_id: int) -> Optional[Dict[str, Any]]:
        if not user_id:
            return None

        student = await self.persistence.get_student(int(user_id))
        if student:
            return student

        full_name = str(user_id)
        try:
            user = self.bot.get_user(int(user_id))
            if not user:
                user = await self.bot.fetch_user(int(user_id))
            if user:
                full_name = str(getattr(user, "display_name", "") or getattr(user, "name", "") or full_name)
        except Exception:
            pass

        await self.persistence.upsert_student({
            "user_id": int(user_id),
            "full_name": full_name,
            "total_xp": 0,
            "current_project": None,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "last_active": datetime.now(timezone.utc).isoformat(),
        })
        return await self.persistence.get_student(int(user_id))

    async def _handle_announcement(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Send an announcement to a Discord channel."""
        channel_ref = str(payload.get('channelId', '') or '').strip()
        content = payload.get('content', '')
        ping_everyone = payload.get('pingEveryone', False)
        reply_to = str(payload.get('replyToMessageId', '') or '').strip()

        if not channel_ref or not content:
            raise ValueError("Missing channelId or content")

        channel = None
        if channel_ref.isdigit():
            channel_id = int(channel_ref)
            channel = self.bot.get_channel(channel_id)
            if not channel:
                channel = await self.bot.fetch_channel(channel_id)
        else:
            needle = channel_ref.lstrip('#').strip().lower()
            for guild in self.bot.guilds:
                for ch in guild.text_channels:
                    if (ch.name or '').lower() == needle:
                        channel = ch
                        break
                if channel:
                    break

        if not channel:
            raise ValueError(f"Channel not found: {channel_ref}")

        # Prepend @everyone if requested
        if ping_everyone:
            content = f"@everyone\n{content}"

        guild = getattr(channel, "guild", None)
        content = self._replace_simple_mentions(guild, content)

        allowed_mentions = None
        if discord:
            allowed_mentions = discord.AllowedMentions(everyone=bool(ping_everyone), users=True, roles=True)

        reference = None
        if reply_to and reply_to.isdigit():
            try:
                reference = await channel.fetch_message(int(reply_to))
            except Exception:
                reference = None

        if reference:
            await channel.send(content, reference=reference, mention_author=False, allowed_mentions=allowed_mentions)
        else:
            await channel.send(content, allowed_mentions=allowed_mentions)

        return {
            'success': True,
            'message': f'Announcement sent to #{channel.name}'
        }

    async def _handle_student_notification(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        title = str(payload.get("title", "") or "").strip()
        body = str(payload.get("body", "") or "").strip()
        if not title or not body:
            raise ValueError("Missing title or body")

        if not self.db:
            raise ValueError("Firestore not initialized")

        await asyncio.to_thread(lambda: self.db.collection("notifications").add({
            "title": title,
            "body": body,
            "active": True,
            "createdAt": firestore.SERVER_TIMESTAMP
        }))

        return {
            "success": True,
            "message": "Notification created"
        }

    async def _handle_dm(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Send a direct message to a Discord user."""
        user_id = int(payload.get('userId', 0))
        content = payload.get('content', '')

        if not user_id or not content:
            raise ValueError("Missing userId or content")

        user = await self.bot.fetch_user(user_id)
        if not user:
            raise ValueError(f"User not found: {user_id}")

        await user.send(content)

        return {
            'success': True,
            'message': f'DM sent to {user.name}'
        }

    async def _handle_bulk_dm(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Send direct messages to multiple users."""
        user_ids = payload.get('userIds', [])
        content = payload.get('content', '')

        if not user_ids or not content:
            raise ValueError("Missing userIds or content")

        sent = 0
        failed = 0

        for uid in user_ids:
            try:
                user = await self.bot.fetch_user(int(uid))
                if user:
                    await user.send(content)
                    sent += 1
            except Exception:
                failed += 1

            # Rate limiting
            await asyncio.sleep(0.5)

        return {
            'success': True,
            'message': f'Sent {sent} DMs, {failed} failed'
        }

    async def _handle_add_student(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        user_id = int(payload.get("userId", 0))
        full_name = str(payload.get("fullName", "") or "").strip()
        github = str(payload.get("githubUsername", "") or "").strip()
        itch = str(payload.get("itchUsername", "") or "").strip()

        if not user_id or not full_name or not github or not itch:
            raise ValueError("Missing userId, fullName, githubUsername, or itchUsername")

        try:
            await self.persistence.upsert_student({
                "user_id": user_id,
                "full_name": full_name,
                "total_xp": 0,
                "current_project": None,
                "created_at": datetime.now(timezone.utc).isoformat(),
                "last_active": datetime.now(timezone.utc).isoformat(),
            })
        except Exception as e:
            if "no such column: current_project" in str(e).lower():
                await self.persistence.ensure_initialized()
                await self.persistence.upsert_student({
                    "user_id": user_id,
                    "full_name": full_name,
                    "total_xp": 0,
                    "current_project": None,
                    "created_at": datetime.now(timezone.utc).isoformat(),
                    "last_active": datetime.now(timezone.utc).isoformat(),
                })
            else:
                raise

        await self.persistence.db.set_student_accounts(user_id, github, itch)

        student = await self.persistence.get_student(user_id)
        if student and self.db:
            await asyncio.to_thread(lambda: self.db.collection("students").document(str(user_id)).set({
                "discordId": str(user_id),
                "fullName": student.get("full_name", full_name),
                "destinyBalance": student.get("destiny_balance", 0),
                "githubUsername": student.get("github_username") or github,
                "itchUsername": student.get("itch_username") or itch,
                "currentProject": student.get("current_project"),
                "projectsCompleted": student.get("projects_completed", []),
                "lastActive": student.get("last_active"),
                "syncedAt": firestore.SERVER_TIMESTAMP
            }, merge=True))

        return {
            "success": True,
            "message": f"Student {user_id} saved"
        }

    async def _handle_remove_student(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        user_id = int(payload.get("userId", 0))
        if not user_id:
            raise ValueError("Missing userId")

        removed = await self.persistence.delete_student(user_id)

        if self.db:
            await asyncio.to_thread(lambda: self.db.collection("students").document(str(user_id)).delete())

        if not removed:
            return {
                "success": True,
                "message": f"Student {user_id} not found (nothing to delete)"
            }

        return {
            "success": True,
            "message": f"Student {user_id} deleted"
        }

    async def _handle_give_destiny(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Award or deduct destiny points from a student."""
        user_id = int(payload.get('userId', 0))
        amount = int(payload.get('amount', 0))
        reason = payload.get('reason', 'Admin adjustment')

        if not user_id:
            raise ValueError("Missing userId")

        await self._ensure_student(user_id)

        # Use persistence to award destiny
        await self.persistence.award_destiny(user_id, amount, reason, '', 0)

        if self.db:
            student = await self.persistence.get_student(user_id)
            if student:
                await asyncio.to_thread(lambda: self.db.collection("students").document(str(user_id)).set({
                    "destinyBalance": student.get("destiny_balance", 0),
                    "githubUsername": student.get("github_username"),
                    "itchUsername": student.get("itch_username"),
                    "lastActive": student.get("last_active"),
                    "syncedAt": firestore.SERVER_TIMESTAMP
                }, merge=True))

        return {
            'success': True,
            'message': f'{"Awarded" if amount > 0 else "Deducted"} {abs(amount)} destiny'
        }

    async def _handle_approve_submission(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Approve and validate a student submission, then award destiny once."""
        submission_id = int(payload.get('submissionId', 0))
        feedback = payload.get('feedback', 'Approved by admin')

        if not submission_id:
            raise ValueError("Missing submissionId")

        # Get submission
        submission = await self.persistence.db.get_submission(submission_id)
        if not submission:
            raise ValueError(f"Submission not found: {submission_id}")

        # Keep approval and validation in sync.
        await self.persistence.db.update_submission({
            'id': submission_id,
            'status': 'approved',
            'phase': 'validated',
            'feedback': feedback
        })

        destiny_awarded_now = False
        reward = await self.get_project_destiny_reward(str(submission.get('project_id') or ''))
        user_id = int(submission.get('user_id') or 0)
        if user_id:
            student = await self.persistence.get_student(user_id)
            if student:
                completed = list(student.get('projects_completed') or [])
                project_id = str(submission.get('project_id') or '').strip()
                if project_id and project_id not in completed:
                    completed.append(project_id)
                    updated_student = dict(student)
                    updated_student['projects_completed'] = completed
                    await self.persistence.upsert_student(updated_student)

            # Award destiny once per submission.
            claimed = await self.persistence.mark_destiny_awarded(submission_id)
            if claimed:
                await self.persistence.award_destiny(
                    user_id,
                    reward,
                    'admin_validated',
                    str(submission.get('project_id') or ''),
                    submission_id,
                )
                destiny_awarded_now = True

        # Push immediate updates to Firestore for UI freshness.
        try:
            await self._sync_submission_doc(submission_id)
        except Exception:
            pass

        if user_id:
            await self.sync_student_doc(user_id)

        # Notify student in thread if exists.
        thread_id = submission.get('thread_id')
        if thread_id:
            try:
                thread = await self.bot.fetch_channel(int(thread_id))
                if thread:
                    if destiny_awarded_now:
                        bonus_line = f"\n\nYou earned {reward} Destiny." if reward > 0 else ""
                        await thread.send(f"✅ Your submission has been approved and validated!\n\n**Feedback:** {feedback}{bonus_line}")
                    else:
                        await thread.send(f"✅ Your submission has been approved and validated!\n\n**Feedback:** {feedback}")
            except Exception:
                pass

        return {
            'success': True,
            'message': f"Submission {submission_id} approved{' and awarded destiny' if destiny_awarded_now else ''}"
        }

    async def _handle_unvalidate_submission(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Remove validation from a student submission and update student completions."""
        submission_id = int(payload.get('submissionId', 0))
        reason = str(payload.get('reason') or payload.get('feedback') or '').strip()

        if not submission_id:
            raise ValueError("Missing submissionId")

        submission = await self.persistence.db.get_submission(submission_id)
        if not submission:
            raise ValueError(f"Submission not found: {submission_id}")

        status = str(submission.get('status') or '').strip().lower()
        phase = str(submission.get('phase') or '').strip().lower()
        if status != 'approved' and phase != 'validated':
            raise ValueError(f"Submission {submission_id} is not validated")

        project_id = str(submission.get('project_id') or '').strip()
        user_id = int(submission.get('user_id') or 0)
        destiny_awarded = int(submission.get('destiny_awarded') or 0)

        repo_url = str(submission.get('repo_url') or '').strip()
        itch_url = str(submission.get('itch_url') or '').strip()
        if itch_url:
            new_phase = 'waiting_for_peer_reviews'
        elif repo_url:
            new_phase = 'code_submitted_waiting_for_itch'
        else:
            new_phase = 'waiting_for_push'

        update_payload = {
            'id': submission_id,
            'status': 'pending',
            'phase': new_phase
        }
        if reason:
            update_payload['feedback'] = reason
        if destiny_awarded:
            update_payload['destiny_awarded'] = 0

        await self.persistence.db.update_submission(update_payload)

        reclaimed = False
        reward = 0
        if destiny_awarded and user_id:
            reward = await self.get_project_destiny_reward(project_id)
            if reward:
                await self.persistence.award_destiny(
                    user_id,
                    -int(reward),
                    'validation_revoked',
                    project_id,
                    submission_id,
                )
                reclaimed = True

        if user_id:
            student = await self.persistence.get_student(user_id)
            if student:
                remaining = await self.persistence.count_validated_submissions_for_user_project(
                    user_id,
                    project_id,
                    submission_id,
                )
                if remaining == 0:
                    completed = list(student.get('projects_completed') or [])
                    if project_id and project_id in completed:
                        updated_student = dict(student)
                        updated_student['projects_completed'] = [p for p in completed if p != project_id]
                        await self.persistence.upsert_student(updated_student)


        try:
            await self._sync_submission_doc(submission_id)
        except Exception:
            pass

        if user_id:
            await self.sync_student_doc(user_id)

        thread_id = submission.get('thread_id')
        if thread_id:
            try:
                thread = await self.bot.fetch_channel(int(thread_id))
                if thread:
                    note = f"\n\n**Reason:** {reason}" if reason else ""
                    await thread.send(f"⚠️ Validation has been removed for this submission.{note}")
            except Exception:
                pass

        message = f"Submission {submission_id} validation removed"
        if reclaimed and reward:
            message += f"; reclaimed {reward} destiny"
        return {
            'success': True,
            'message': message
        }

    async def _handle_reject_submission(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Reject a student submission."""
        submission_id = int(payload.get('submissionId', 0))
        feedback = payload.get('feedback', 'Rejected by admin')

        if not submission_id:
            raise ValueError("Missing submissionId")

        # Get submission
        submission = await self.persistence.db.get_submission(submission_id)
        if not submission:
            raise ValueError(f"Submission not found: {submission_id}")

        # Update submission status
        await self.persistence.db.update_submission({
            'id': submission_id,
            'status': 'rejected',
            'feedback': feedback
        })

        # Push immediate update to Firestore for UI freshness
        try:
            await self._sync_submission_doc(submission_id)
        except Exception:
            pass

        # Notify student in thread if exists
        thread_id = submission.get('thread_id')
        if thread_id:
            try:
                thread = await self.bot.fetch_channel(int(thread_id))
                if thread:
                    await thread.send(f"❌ Your submission has been rejected.\n\n**Feedback:** {feedback}")
            except Exception:
                pass

        return {
            'success': True,
            'message': f'Submission {submission_id} rejected'
        }

    async def _handle_cancel_submission(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Cancel a student submission."""
        submission_id = int(payload.get('submissionId', 0))

        if not submission_id:
            raise ValueError("Missing submissionId")

        # Update submission status
        await self.persistence.db.update_submission({
            'id': submission_id,
            'status': 'cancelled',
            'feedback': 'Cancelled by admin'
        })

        # Push immediate update to Firestore for UI freshness
        try:
            await self._sync_submission_doc(submission_id)
        except Exception:
            pass

        return {
            'success': True,
            'message': f'Submission {submission_id} cancelled'
        }

    async def _handle_delete_submission(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Delete a submission from the database and Firestore."""
        submission_id = int(payload.get('submissionId', 0))

        if not submission_id:
            raise ValueError("Missing submissionId")

        submission = await self.persistence.db.get_submission(submission_id)
        if not submission:
            raise ValueError(f"Submission not found: {submission_id}")

        # Best-effort: delete review request message
        try:
            rid = int(submission.get("review_message_id") or 0)
            review_channel_id = int(os.getenv("REVIEW_CHANNEL_ID", "0") or 0)
            if rid and review_channel_id and discord is not None:
                channel = self.bot.get_channel(review_channel_id) or await self.bot.fetch_channel(review_channel_id)
                if isinstance(channel, (discord.TextChannel, discord.Thread)):
                    msg = await channel.fetch_message(rid)
                    if msg:
                        await msg.delete()
        except Exception:
            pass

        # Best-effort: delete submission thread
        try:
            thread_id = int(submission.get("thread_id") or 0)
            if thread_id and discord is not None:
                ch = self.bot.get_channel(thread_id) or await self.bot.fetch_channel(thread_id)
                if isinstance(ch, discord.Thread):
                    await ch.delete()
        except Exception:
            pass

        await self.persistence.db.delete_submission(submission_id)

        if self.db:
            try:
                doc_ref = self.db.collection('submissions').document(str(submission_id))
                await asyncio.to_thread(lambda: doc_ref.delete())
            except Exception:
                pass

        return {
            'success': True,
            'message': f'Submission {submission_id} deleted'
        }

    async def _sync_submission_doc(self, submission_id: int) -> None:
        if not self.db:
            return
        sub = await self.persistence.db.get_submission(int(submission_id))
        if not sub:
            return
        doc_ref = self.db.collection('submissions').document(str(sub.get('id')))
        payload = {
            'id': sub.get('id'),
            'userId': sub.get('user_id'),
            'userIdStr': str(sub.get('user_id') or ''),
            'projectId': sub.get('project_id'),
            'repoUrl': sub.get('repo_url'),
            'status': sub.get('status', 'pending'),
            'phase': sub.get('phase', 'waiting_for_push'),
            'itchUrl': sub.get('itch_url'),
            'feedback': sub.get('feedback'),
            'createdAt': sub.get('created_at'),
            'syncedAt': firestore.SERVER_TIMESTAMP
        }
        await asyncio.to_thread(lambda: doc_ref.set(payload, merge=True))

    async def _handle_assign_accounts(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Assign GitHub/Itch accounts to a student."""
        user_id = int(payload.get('userId', 0))
        github = payload.get('githubUsername', '')
        itch = payload.get('itchUsername', '')

        if not user_id:
            raise ValueError("Missing userId")

        await self._ensure_student(user_id)

        # Update student accounts
        await self.persistence.db.set_student_accounts(user_id, github, itch)

        if self.db:
            student = await self.persistence.get_student(user_id)
            if student:
                await asyncio.to_thread(lambda: self.db.collection("students").document(str(user_id)).set({
                    "githubUsername": student.get("github_username"),
                    "itchUsername": student.get("itch_username"),
                    "lastActive": student.get("last_active"),
                    "syncedAt": firestore.SERVER_TIMESTAMP
                }, merge=True))

        return {
            'success': True,
            'message': f'Accounts updated for user {user_id}'
        }

    async def _handle_toggle_system(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Toggle student commands on/off."""
        enabled = payload.get('enabled', True)

        # Update bot config
        if hasattr(self.bot, 'config'):
            self.bot.config['student_commands_enabled'] = enabled

        if self.db:
            cfg = getattr(self.bot, 'config', {}) or {}
            await asyncio.to_thread(lambda: self.db.collection('config').document('system').set({
                'studentCommandsEnabled': bool(enabled),
                'requiredReviews': cfg.get('required_reviews', 2),
                'syncedAt': firestore.SERVER_TIMESTAMP
            }, merge=True))

        return {
            'success': True,
            'message': f'Student commands {"enabled" if enabled else "disabled"}'
        }

    # ==================== Data Sync ====================

    async def _periodic_sync(self):
        """Periodically sync data from SQLite to Firebase."""
        sync_enabled = str(os.getenv("FIREBASE_SYNC_ENABLED", "true")).strip().lower() in {
            "1",
            "true",
            "yes",
            "y",
            "on",
        }
        if not sync_enabled:
            logger.info("Firebase periodic sync disabled via FIREBASE_SYNC_ENABLED")
            return

        base_interval = max(15, int(os.getenv("FIREBASE_SYNC_SECONDS", "300")))
        max_backoff = max(base_interval, int(os.getenv("FIREBASE_SYNC_MAX_BACKOFF_SECONDS", "1800")))
        while self._running:
            try:
                await self.sync_students()
                await self.sync_submissions()
                await self.sync_config()

                logger.debug("Data synced to Firebase")
                self._sync_backoff_seconds = 0

            except Exception as e:
                logger.error(f"Sync error: {e}")
                if self._is_quota_error(e):
                    self._sync_backoff_seconds = self._bump_backoff(
                        self._sync_backoff_seconds,
                        base_interval,
                        max_backoff,
                    )
                else:
                    self._sync_backoff_seconds = 0
                await self._maybe_reinit_firestore(e)

            await asyncio.sleep(self._sync_backoff_seconds or base_interval)

    async def _status_heartbeat(self):
        status_enabled = str(os.getenv("FIREBASE_STATUS_ENABLED", "true")).strip().lower() in {
            "1",
            "true",
            "yes",
            "y",
            "on",
        }
        if not status_enabled:
            logger.info("Firebase status sync disabled via FIREBASE_STATUS_ENABLED")
            return

        base_interval = max(15, int(os.getenv("FIREBASE_STATUS_SECONDS", "300")))
        max_backoff = max(base_interval, int(os.getenv("FIREBASE_STATUS_MAX_BACKOFF_SECONDS", "1800")))
        while self._running:
            try:
                await self.sync_bot_status()
                self._status_backoff_seconds = 0
            except Exception as e:
                logger.error(f"Error syncing bot status: {e}")
                if self._is_quota_error(e):
                    self._status_backoff_seconds = self._bump_backoff(
                        self._status_backoff_seconds,
                        base_interval,
                        max_backoff,
                    )
                else:
                    self._status_backoff_seconds = 0
                await self._maybe_reinit_firestore(e)
            await asyncio.sleep(self._status_backoff_seconds or base_interval)

    async def _channel_heartbeat(self):
        channel_enabled = str(os.getenv("DISCORD_CHANNEL_SYNC_ENABLED", "true")).strip().lower() in {
            "1",
            "true",
            "yes",
            "y",
            "on",
        }
        if not channel_enabled:
            logger.info("Discord channel sync disabled via DISCORD_CHANNEL_SYNC_ENABLED")
            return

        interval = max(15, int(os.getenv("DISCORD_CHANNEL_SYNC_SECONDS", "1800")))
        max_backoff = max(interval, int(os.getenv("DISCORD_CHANNEL_SYNC_MAX_BACKOFF_SECONDS", "3600")))
        await self.bot.wait_until_ready()
        while self._running:
            try:
                await self.sync_discord_channels()
                self._channel_backoff_seconds = 0
            except Exception as e:
                logger.error(f"Error syncing channels: {e}")
                if self._is_quota_error(e):
                    self._channel_backoff_seconds = self._bump_backoff(
                        self._channel_backoff_seconds,
                        interval,
                        max_backoff,
                    )
                else:
                    self._channel_backoff_seconds = 0
                await self._maybe_reinit_firestore(e)
            await asyncio.sleep(self._channel_backoff_seconds or interval)

    async def sync_students(self):
        """Sync all students from SQLite to Firestore."""
        if not self.db:
            return

        role_sync_enabled = str(os.getenv("DISCORD_ROLE_SYNC_ENABLED", "true")).strip().lower() in {
            "1",
            "true",
            "yes",
            "y",
            "on",
        }

        try:
            alloyer_ids = set()
            alloyer_names: Dict[int, str] = {}
            if role_sync_enabled:
                try:
                    for guild in getattr(self.bot, "guilds", []) or []:
                        try:
                            await guild.chunk(cache=True)
                        except Exception:
                            pass
                        role = None
                        for r in getattr(guild, "roles", []) or []:
                            if (getattr(r, "name", "") or "").strip().lower() == "alloyer":
                                role = r
                                break
                        if role:
                            members = list(getattr(role, "members", []) or [])
                            if not members:
                                try:
                                    members = [m for m in (getattr(guild, "members", []) or []) if role in (getattr(m, "roles", []) or [])]
                                except Exception:
                                    members = []
                            if not members:
                                try:
                                    fetched = []
                                    async for m in guild.fetch_members(limit=None):
                                        fetched.append(m)
                                    members = [m for m in fetched if role in (getattr(m, "roles", []) or [])]
                                except Exception:
                                    members = []
                            for m in members:
                                mid = int(getattr(m, "id", 0) or 0)
                                if not mid:
                                    continue
                                alloyer_ids.add(mid)
                                name = str(getattr(m, "display_name", "") or getattr(m, "name", "") or "").strip()
                                if name:
                                    alloyer_names[mid] = name
                except Exception:
                    alloyer_ids = set()
                    alloyer_names = {}

            # Get all students from Firestore first to check for profile changes made on the website
            firestore_docs = await asyncio.to_thread(
                lambda: list(self.db.collection('students').stream())
            )
            firestore_dict = {}
            for doc_snap in firestore_docs:
                firestore_dict[doc_snap.id] = doc_snap.to_dict() or {}

            # Get all students from SQLite
            students = await self.persistence.get_all_students()
            seen_ids = set()

            batch = self.db.batch()
            count = 0

            for student in students:
                uid = int(student.get('user_id') or 0)
                uid_str = str(uid)
                if uid:
                    seen_ids.add(uid)

                # Check if there is a newer update from the website
                fs_data = firestore_dict.get(uid_str)
                if fs_data:
                    fs_updated_at = fs_data.get('updatedAt')
                    fs_synced_at = fs_data.get('syncedAt')

                    should_update_sqlite = False
                    if fs_updated_at:
                        t_up = to_timestamp(fs_updated_at)
                        t_sync = to_timestamp(fs_synced_at)
                        if t_up > t_sync:
                            should_update_sqlite = True

                    if should_update_sqlite:
                        fs_github = fs_data.get('githubUsername')
                        fs_itch = fs_data.get('itchUsername')
                        if fs_github != student.get('github_username') or fs_itch != student.get('itch_username'):
                            logger.info(f"Student {uid_str} updated profile on website. Syncing to SQLite: GitHub={fs_github}, Itch={fs_itch}")
                            await self.persistence.db.set_student_accounts(uid, fs_github, fs_itch)
                            student['github_username'] = fs_github
                            student['itch_username'] = fs_itch

                doc_ref = self.db.collection('students').document(uid_str)

                payload = {
                    'discordId': str(student.get('user_id')),
                    'fullName': student.get('full_name', 'Unknown'),
                    'destinyBalance': student.get('destiny_balance', 0),
                    'githubUsername': student.get('github_username'),
                    'itchUsername': student.get('itch_username'),
                    'currentProject': student.get('current_project'),
                    'projectsCompleted': student.get('projects_completed', []),
                    'lastActive': student.get('last_active'),
                    'syncedAt': firestore.SERVER_TIMESTAMP
                }
                if role_sync_enabled:
                    payload['isAlloyer'] = int(student.get('user_id') or 0) in alloyer_ids

                batch.set(doc_ref, payload, merge=True)

                count += 1

                # Commit in batches of 500
                if count >= 500:
                    await asyncio.to_thread(batch.commit)
                    batch = self.db.batch()
                    count = 0

            if count > 0:
                await asyncio.to_thread(batch.commit)

            if role_sync_enabled:
                missing = [mid for mid in alloyer_ids if mid not in seen_ids]
                if missing:
                    batch2 = self.db.batch()
                    count2 = 0
                    for mid in missing:
                        doc_ref = self.db.collection('students').document(str(mid))
                        batch2.set(doc_ref, {
                            'discordId': str(mid),
                            'fullName': alloyer_names.get(mid) or 'Unknown',
                            'destinyBalance': 0,
                            'githubUsername': None,
                            'itchUsername': None,
                            'currentProject': None,
                            'projectsCompleted': [],
                            'isAlloyer': True,
                            'lastActive': None,
                            'syncedAt': firestore.SERVER_TIMESTAMP
                        }, merge=True)
                        count2 += 1
                        if count2 >= 450:
                            await asyncio.to_thread(batch2.commit)
                            batch2 = self.db.batch()
                            count2 = 0
                    if count2 > 0:
                        await asyncio.to_thread(batch2.commit)

        except Exception as e:
            if self._is_quota_error(e):
                raise
            logger.error(f"Error syncing students: {e}")
            await self._maybe_reinit_firestore(e)

    async def sync_submissions(self):
        """Sync all submissions from SQLite to Firestore."""
        if not self.db:
            return

        try:
            # Get recent submissions
            submissions = await self.persistence.get_recent_submissions(limit=100)

            batch = self.db.batch()
            count = 0

            for sub in submissions:
                doc_ref = self.db.collection('submissions').document(str(sub.get('id')))

                batch.set(doc_ref, {
                    'id': sub.get('id'),
                    'userId': sub.get('user_id'),
                    'userIdStr': str(sub.get('user_id') or ''),
                    'projectId': sub.get('project_id'),
                    'repoUrl': sub.get('repo_url'),
                    'status': sub.get('status', 'pending'),
                    'phase': sub.get('phase', 'waiting_for_push'),
                    'itchUrl': sub.get('itch_url'),
                    'feedback': sub.get('feedback'),
                    'createdAt': sub.get('created_at'),
                    'syncedAt': firestore.SERVER_TIMESTAMP
                }, merge=True)

                count += 1

                if count >= 500:
                    await asyncio.to_thread(batch.commit)
                    batch = self.db.batch()
                    count = 0

            if count > 0:
                await asyncio.to_thread(batch.commit)

        except Exception as e:
            if self._is_quota_error(e):
                raise
            logger.error(f"Error syncing submissions: {e}")
            await self._maybe_reinit_firestore(e)

    async def sync_config(self):
        """Sync system config to Firestore."""
        if not self.db:
            return

        try:
            config = getattr(self.bot, 'config', {})

            await asyncio.to_thread(lambda: self.db.collection('config').document('system').set({
                'studentCommandsEnabled': config.get('student_commands_enabled', True),
                'requiredReviews': config.get('required_reviews', 2),
                'syncedAt': firestore.SERVER_TIMESTAMP
            }, merge=True))

        except Exception as e:
            if self._is_quota_error(e):
                raise
            logger.error(f"Error syncing config: {e}")
            await self._maybe_reinit_firestore(e)

    async def sync_discord_channels(self):
        """Sync Discord channel list to Firestore for website dropdown."""
        if not self.db:
            return

        try:
            channels = []
            seen_channel_ids = set()
            successful_guild_syncs = 0

            for guild in self.bot.guilds:
                try:
                    fetched = await guild.fetch_channels()
                except Exception:
                    fetched = [
                        *list(getattr(guild, "text_channels", []) or []),
                        *list(getattr(guild, "news_channels", []) or []),
                    ]
                else:
                    successful_guild_syncs += 1

                for channel in fetched:
                    channel_type = getattr(channel, "type", None)
                    channel_type_name = getattr(channel_type, "name", str(channel_type))
                    if channel_type_name not in {"text", "news", "forum"}:
                        continue
                    if not getattr(channel, "id", None) or not getattr(channel, "name", None):
                        continue
                    channel_id = str(channel.id)
                    if channel_id in seen_channel_ids:
                        continue
                    seen_channel_ids.add(channel_id)
                    channels.append({
                        'id': channel_id,
                        'name': channel.name,
                        'guild': guild.name
                    })

            channels.sort(key=lambda channel: (channel['guild'].casefold(), channel['name'].casefold()))
            if self.bot.guilds and successful_guild_syncs == 0:
                logger.warning("Could not sync Discord channels from any guild; keeping existing Firestore list")
                return
            await asyncio.to_thread(lambda: self.db.collection('config').document('discord').set({
                'channels': channels,
                'syncedAt': firestore.SERVER_TIMESTAMP
            }, merge=True))

        except Exception as e:
            if self._is_quota_error(e):
                raise
            logger.error(f"Error syncing channels: {e}")
            await self._maybe_reinit_firestore(e)

    async def sync_bot_status(self):
        if not self.db:
            return

        try:
            guilds = []
            for guild in self.bot.guilds:
                guilds.append({
                    "id": str(guild.id),
                    "name": guild.name
                })

            await asyncio.to_thread(lambda: self.db.collection("config").document("botStatus").set({
                "online": True,
                "name": str(getattr(self.bot.user, "name", "PIXEL")),
                "discriminator": str(getattr(self.bot.user, "discriminator", "")),
                "guildCount": len(self.bot.guilds),
                "guilds": guilds,
                "projectId": self.project_id,
                "lastSeenAt": firestore.SERVER_TIMESTAMP
            }, merge=True))
        except Exception as e:
            if self._is_quota_error(e):
                raise
            logger.error(f"Error syncing bot status: {e}")
            await self._maybe_reinit_firestore(e)
