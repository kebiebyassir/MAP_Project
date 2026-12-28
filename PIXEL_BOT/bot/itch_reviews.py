from __future__ import annotations

import asyncio
import os
from datetime import datetime, timezone
from typing import Optional

import discord


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except Exception:
        return default


def _default_destiny_reward() -> int:
    return _env_int("DEFAULT_DESTINY_REWARD", 100)


def _looks_like_itch_url(url: str) -> bool:
    u = (url or "").strip()
    if not u:
        return False
    if not (u.startswith("http://") or u.startswith("https://")):
        return False
    return "itch.io" in u.lower()


async def _get_thread(client: discord.Client, thread_id: int) -> Optional[discord.abc.GuildChannel]:
    try:
        ch = client.get_channel(int(thread_id))
        if ch:
            return ch
    except Exception:
        pass
    try:
        return await client.fetch_channel(int(thread_id))
    except Exception:
        return None


async def _validate_submission(client: discord.Client, persistence, submission: dict, review_count: int) -> None:
    reward = _default_destiny_reward()
    try:
        firebase_sync = getattr(client, "firebase_sync", None)
        if firebase_sync and hasattr(firebase_sync, "get_project_destiny_reward"):
            reward = await firebase_sync.get_project_destiny_reward(str(submission.get("project_id") or ""))
    except Exception:
        reward = _default_destiny_reward()
    awarded_now = False
    try:
        claimed = await persistence.mark_destiny_awarded(int(submission["id"]))
        if claimed:
            await persistence.award_destiny(
                int(submission.get("user_id") or 0),
                reward,
                "peer_review_validated",
                str(submission.get("project_id") or ""),
                int(submission["id"]),
            )
            awarded_now = True
    except Exception:
        pass

    if awarded_now:
        try:
            firebase_sync = getattr(client, "firebase_sync", None)
            sync_student = getattr(firebase_sync, "sync_student_doc", None)
            if firebase_sync and callable(sync_student):
                await sync_student(int(submission.get("user_id") or 0))
        except Exception:
            pass

    try:
        student = await persistence.get_student(int(submission.get("user_id") or 0))
        if student:
            completed = list(student.get("projects_completed") or [])
            project_id = str(submission.get("project_id") or '').strip()
            if project_id and project_id not in completed:
                completed.append(project_id)
                updated_student = dict(student)
                updated_student['projects_completed'] = completed
                await persistence.upsert_student(updated_student)
    except Exception:
        pass

    await persistence.set_submission_phase(int(submission["id"]), "validated")
    try:
        firebase_sync = getattr(client, "firebase_sync", None)
        sync_fn = getattr(firebase_sync, "_sync_submission_doc", None)
        if firebase_sync and callable(sync_fn):
            await sync_fn(int(submission.get("id") or 0))
    except Exception:
        pass
    thread_id = int(submission.get("thread_id") or 0)
    if thread_id:
        thread = await _get_thread(client, thread_id)
        if isinstance(thread, discord.Thread):
            try:
                await thread.send(f"✅ Submission validated ({review_count} peer reviews).")
            except Exception:
                pass

    rid = int(submission.get("review_message_id") or 0)
    review_channel_id = _env_int("REVIEW_CHANNEL_ID", 0)
    if rid and review_channel_id:
        try:
            channel = client.get_channel(review_channel_id) or await client.fetch_channel(review_channel_id)
            if isinstance(channel, (discord.TextChannel, discord.Thread)):
                msg = await channel.fetch_message(rid)
                if msg:
                    try:
                        await msg.reply(f"✅ Validated ({review_count} peer reviews).")
                    except Exception:
                        pass
        except Exception:
            pass

    validated_channel_id = _env_int("VALIDATED_CHANNEL_ID", 0)
    if validated_channel_id:
        try:
            channel = client.get_channel(validated_channel_id) or await client.fetch_channel(validated_channel_id)
            if isinstance(channel, discord.TextChannel):
                project_id = str(submission.get("project_id") or "").strip()
                user_id = int(submission.get("user_id") or 0)
                embed = discord.Embed(title="Project validated", color=discord.Color.green())
                if user_id and project_id:
                    embed.description = f"Congrats <@{user_id}>! `{project_id}` has been validated."
                elif user_id:
                    embed.description = f"Congrats <@{user_id}>! Your project has been validated."
                elif project_id:
                    embed.description = f"`{project_id}` has been validated."
                if project_id:
                    embed.add_field(name="Project", value=f"`{project_id}`", inline=True)
                if user_id:
                    embed.add_field(name="Student", value=f"<@{user_id}>", inline=True)
                itch_url = (submission.get("itch_url") or "").strip()
                if itch_url:
                    embed.add_field(name="Itch link", value=itch_url, inline=False)
                embed.add_field(name="Destiny", value=str(int(reward)), inline=True)
                embed.set_footer(text=datetime.now(timezone.utc).isoformat(timespec="seconds"))
                await channel.send(embed=embed)
        except Exception:
            pass


class ItchLinkModal(discord.ui.Modal):
    def __init__(self, persistence, submission_id: int, project_id: str):
        super().__init__(title="Submit Itch link")
        self.persistence = persistence
        self.submission_id = int(submission_id)
        self.project_id = project_id
        self.itch_url = discord.ui.TextInput(
            label="Itch project URL",
            placeholder="https://username.itch.io/project",
            required=True,
            max_length=200,
        )
        self.add_item(self.itch_url)

    async def on_submit(self, interaction: discord.Interaction):
        url = str(self.itch_url.value or "").strip()
        if not _looks_like_itch_url(url):
            await interaction.response.send_message("❌ Invalid Itch URL.", ephemeral=True)
            return

        await self.persistence.set_submission_itch_url(self.submission_id, url)
        await self.persistence.set_submission_phase(self.submission_id, "waiting_for_peer_reviews")
        await interaction.response.send_message("✅ Itch link saved. Posting for peer reviews.", ephemeral=True)

        try:
            firebase_sync = getattr(interaction.client, "firebase_sync", None)
            sync_fn = getattr(firebase_sync, "_sync_submission_doc", None)
            if firebase_sync and callable(sync_fn):
                await sync_fn(int(self.submission_id))
        except Exception:
            pass

        try:
            await announce_submission_for_reviews(
                interaction.client,
                self.persistence,
                self.submission_id,
            )
        except Exception:
            pass


class ItchLinkCTAView(discord.ui.View):
    def __init__(self, persistence, submission_id: int, submitter_id: int, project_id: str):
        super().__init__(timeout=3600)
        self.persistence = persistence
        self.submission_id = int(submission_id)
        self.submitter_id = int(submitter_id)
        self.project_id = project_id

    @discord.ui.button(label="Submit Itch link", style=discord.ButtonStyle.primary)
    async def add_itch(self, interaction: discord.Interaction, button: discord.ui.Button):
        if int(interaction.user.id) != self.submitter_id:
            await interaction.response.send_message("Only the submitter can add the Itch link.", ephemeral=True)
            return
        await interaction.response.send_modal(ItchLinkModal(self.persistence, self.submission_id, self.project_id))


class PeerReviewModal(discord.ui.Modal):
    def __init__(self, persistence, submission_id: int):
        super().__init__(title="Submit review proof")
        self.persistence = persistence
        self.submission_id = int(submission_id)
        self.review_url = discord.ui.TextInput(
            label="Review URL (Itch)",
            placeholder="Paste the URL to your review/comment",
            required=False,
            max_length=200,
        )
        self.add_item(self.review_url)

    async def on_submit(self, interaction: discord.Interaction):
        sub = await self.persistence.db.get_submission(self.submission_id)
        if not sub:
            await interaction.response.send_message("❌ Submission not found.", ephemeral=True)
            return
        if str(sub.get("phase")) != "waiting_for_peer_reviews":
            await interaction.response.send_message("❌ This submission is not accepting reviews.", ephemeral=True)
            return
        if int(sub.get("user_id") or 0) == int(interaction.user.id):
            await interaction.response.send_message("❌ You can't review your own submission.", ephemeral=True)
            return

        reviewer = await self.persistence.get_student(int(interaction.user.id))
        if not reviewer:
            await interaction.response.send_message("❌ Only registered students can submit peer reviews.", ephemeral=True)
            return

        url = str(self.review_url.value or "").strip()
        if url and not _looks_like_itch_url(url):
            await interaction.response.send_message("❌ Invalid Itch URL.", ephemeral=True)
            return

        inserted = await self.persistence.add_peer_review_proof(self.submission_id, int(interaction.user.id), url)
        if not inserted:
            await interaction.response.send_message("You already submitted a review proof for this.", ephemeral=True)
            return

        count = await self.persistence.count_peer_review_proofs(self.submission_id)
        required = _env_int("ITCH_REQUIRED_REVIEWS", 2)
        await interaction.response.send_message(f"✅ Review registered ({count}/{required}).", ephemeral=True)

        if count >= required:
            await _validate_submission(interaction.client, self.persistence, sub, count)


class PeerReviewButton(discord.ui.Button):
    def __init__(self, persistence, submission_id: int):
        super().__init__(
            label="Submit review",
            style=discord.ButtonStyle.primary,
            custom_id=f"peer_review:{int(submission_id)}",
        )
        self.persistence = persistence
        self.submission_id = int(submission_id)

    async def callback(self, interaction: discord.Interaction):
        await interaction.response.send_modal(PeerReviewModal(self.persistence, self.submission_id))


class ReviewPostView(discord.ui.View):
    def __init__(self, persistence, submission_id: int):
        super().__init__(timeout=None)
        self.add_item(PeerReviewButton(persistence, submission_id))


async def announce_submission_for_reviews(client: discord.Client, persistence, submission_id: int) -> None:
    sub = await persistence.db.get_submission(int(submission_id))
    if not sub:
        return

    review_channel_id = _env_int("REVIEW_CHANNEL_ID", 0)
    if not review_channel_id:
        return

    channel = client.get_channel(review_channel_id) or await client.fetch_channel(review_channel_id)
    if not isinstance(channel, discord.TextChannel):
        return

    role_id = _env_int("ALLOYER_ROLE_ID", 0)
    mention = f"<@&{role_id}>" if role_id else ""
    required = _env_int("ITCH_REQUIRED_REVIEWS", 2)

    embed = discord.Embed(title="New submission for peer reviews", color=discord.Color.blurple())
    embed.add_field(name="Project", value=f"`{sub.get('project_id')}`", inline=True)
    embed.add_field(name="Student", value=f"<@{int(sub.get('user_id'))}>", inline=True)
    itch_url = (sub.get("itch_url") or "").strip()
    if itch_url:
        embed.add_field(name="Itch link", value=itch_url, inline=False)
    embed.add_field(name="Goal", value=f"{required} unique reviews", inline=False)
    embed.add_field(name="Review", value="Be serious and logical. Low-effort reviews will be ignored.", inline=False)
    embed.set_footer(text=datetime.now(timezone.utc).isoformat(timespec="seconds"))

    msg = await channel.send(content=mention, embed=embed, view=ReviewPostView(persistence, int(sub["id"])))
    await persistence.set_review_message_id(int(sub["id"]), int(msg.id))
    try:
        client.add_view(ReviewPostView(persistence, int(sub["id"])), message_id=int(msg.id))
    except Exception:
        pass


async def post_itch_link_cta(thread: discord.Thread, persistence, submitter_id: int, project_id: str) -> None:
    sub = None
    try:
        sub = await persistence.get_submission_by_thread(int(thread.id))
    except Exception:
        sub = None
    if not sub:
        try:
            sub = await persistence.get_latest_submission_for_user_project(int(submitter_id), str(project_id))
        except Exception:
            sub = None
        if not sub:
            return
    try:
        if int(sub.get("thread_id") or 0) != int(thread.id):
            await persistence.set_submission_thread(int(sub["id"]), int(thread.id))
    except Exception:
        pass
    await thread.send("Submit your Itch link:", view=ItchLinkCTAView(persistence, int(sub["id"]), int(submitter_id), project_id))


class ItchReviewChecker:
    def __init__(self, bot: discord.Client, persistence):
        self.bot = bot
        self.persistence = persistence
        self.period = _env_int("ITCH_CHECK_PERIOD_SECONDS", 600)

    async def run(self):
        await self.bot.wait_until_ready()
        while not self.bot.is_closed():
            try:
                await self._register_review_views()
            except Exception as e:
                print(f"[itch_reviews] register views error: {e}")
            await asyncio.sleep(self.period)

    async def _register_review_views(self):
        subs = await self.persistence.list_submissions_by_phase("waiting_for_peer_reviews")
        for sub in subs:
            rid = int(sub.get("review_message_id") or 0)
            if not rid:
                continue
            try:
                self.bot.add_view(ReviewPostView(self.persistence, int(sub["id"])), message_id=rid)
            except Exception:
                pass
