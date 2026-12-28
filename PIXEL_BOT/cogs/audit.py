from __future__ import annotations
import os
from datetime import datetime, timezone
import logging
from logging.handlers import TimedRotatingFileHandler
from collections import deque

import discord
from discord.ext import commands


def _ensure_dir(path: str) -> None:
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
    except Exception:
        pass


# Set up command history logger
_history_log_path = os.path.join("data", "command_history.log")
_ensure_dir(_history_log_path)
command_logger = logging.getLogger("pixel_command_history")
if not command_logger.handlers:
    handler = TimedRotatingFileHandler(_history_log_path, when="midnight", backupCount=30, encoding="utf-8")
    handler.setFormatter(logging.Formatter('%(asctime)s | %(message)s'))
    command_logger.addHandler(handler)
    command_logger.setLevel(logging.INFO)


class AuditCog(commands.Cog):
    """Audit and DM notifications for every command usage."""

    def __init__(self, bot: commands.Bot):
        self.bot = bot
        # Founder-only recipient ID (CHIKI)
        self.founder_id = int(getattr(bot, "config", {}).get("admin_user_id", 390833811203686410) or 390833811203686410)
        # Deduplication: track message IDs already notified (bounded)
        self._dm_seen_ids: set[int] = set()
        self._dm_seen_queue: deque[int] = deque(maxlen=1000)

    def _now_iso(self) -> str:
        return datetime.now(timezone.utc).isoformat(timespec="seconds")

    def _channel_context(self, ctx: commands.Context) -> str:
        try:
            if isinstance(ctx.channel, discord.DMChannel):
                return f"DM (channel_id={ctx.channel.id})"
            guild_name = ctx.guild.name if ctx.guild else "UnknownGuild"
            channel_name = getattr(ctx.channel, "name", str(ctx.channel.id))
            return f"#{channel_name} @ {guild_name} (channel_id={ctx.channel.id})"
        except Exception:
            return "UnknownChannel"

    def _build_embed(self, ctx: commands.Context, status: str, error: str | None = None) -> discord.Embed:
        user = ctx.author
        cmd_name = ctx.command.qualified_name if ctx.command else ctx.invoked_with
        content = ctx.message.content
        ts = self._now_iso()
        channel_info = self._channel_context(ctx)

        # Color coding and title emoji
        color = discord.Color.orange()
        title = "🟠 COMMAND TRIGGERED"
        if status == "success":
            color = discord.Color.green()
            title = "🟢 COMMAND SUCCESS"
        elif status == "failed":
            color = discord.Color.red()
            title = "🔴 COMMAND FAILURE"

        # Professional, creative layout using dividers and emphasis
        embed = discord.Embed(title=title, color=color)
        embed.description = (
            "━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n"
            f"**👤 USER:** {user.mention} (ID: {user.id})\n"
            f"**🛠 COMMAND:** `{cmd_name}`\n"
            f"**📌 INPUT:** {content or "(none)"}\n"
            f"**⏱ TIMESTAMP:** {ts}\n"
            f"**📌 CONTEXT:** {channel_info}\n"
            "━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
        )
        result_text = "Succeeded" if status == "success" else ("Failed" if status == "failed" else "Triggered")
        embed.add_field(name="Result", value=f"**{result_text}**", inline=True)
        if error:
            embed.add_field(name="❌ ERROR DETAILS", value=str(error), inline=False)
            embed.add_field(name="⚠️ ACTION REQUIRED", value="Please resubmit with all required parameters.", inline=False)
            embed.description = embed.description + "\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
        embed.set_footer(text="PIXEL Command History")
        return embed

    async def _dm_founder(self, message: str | None = None, embed: discord.Embed | None = None) -> None:
        try:
            user = self.bot.get_user(self.founder_id) or await self.bot.fetch_user(self.founder_id)
            if user:
                if embed is not None:
                    await user.send(content=message or None, embed=embed)
                elif message is not None:
                    await user.send(message)
        except Exception:
            # Swallow DM errors; file logging serves as backup
            pass

    def _log_file(self, payload: str) -> None:
        try:
            command_logger.info(payload)
        except Exception:
            pass

    @commands.Cog.listener()
    async def on_command(self, ctx: commands.Context):
        """Triggered immediately when any command is invoked. File-log only to reduce DM noise."""
        try:
            payload = f"event=command_triggered | message_id={ctx.message.id} | user_id={ctx.author.id} | username={getattr(ctx.author, 'display_name', ctx.author.name)} | command={ctx.command.qualified_name if ctx.command else ctx.invoked_with} | content={ctx.message.content} | channel={self._channel_context(ctx)} | ts={self._now_iso()}"
            self._log_file(payload)
        except Exception:
            pass

    @commands.Cog.listener()
    async def on_command_completion(self, ctx: commands.Context):
        """Called when a command completes successfully."""
        try:
            # Deduplicate DM by message ID
            if ctx.message and ctx.message.id in self._dm_seen_ids:
                return
            self._dm_seen_ids.add(ctx.message.id)
            self._dm_seen_queue.append(ctx.message.id)
            # keep set in sync with deque (bounded)
            if len(self._dm_seen_ids) > self._dm_seen_queue.maxlen:
                # remove oldest excess ids
                while len(self._dm_seen_ids) > self._dm_seen_queue.maxlen:
                    oldest = self._dm_seen_queue.popleft()
                    self._dm_seen_ids.discard(oldest)

            payload = f"event=command_success | message_id={ctx.message.id} | user_id={ctx.author.id} | username={getattr(ctx.author, 'display_name', ctx.author.name)} | command={ctx.command.qualified_name if ctx.command else ctx.invoked_with} | content={ctx.message.content} | channel={self._channel_context(ctx)} | ts={self._now_iso()}"
            self._log_file(payload)
            await self._dm_founder(embed=self._build_embed(ctx, status="success"))
        except Exception:
            pass

    @commands.Cog.listener()
    async def on_command_error(self, ctx: commands.Context, error: Exception):
        """Called when a command raises an error."""
        try:
            # Deduplicate DM by message ID
            if ctx.message and ctx.message.id in self._dm_seen_ids:
                return
            self._dm_seen_ids.add(ctx.message.id)
            self._dm_seen_queue.append(ctx.message.id)
            if len(self._dm_seen_ids) > self._dm_seen_queue.maxlen:
                while len(self._dm_seen_ids) > self._dm_seen_queue.maxlen:
                    oldest = self._dm_seen_queue.popleft()
                    self._dm_seen_ids.discard(oldest)

            payload = f"event=command_failed | message_id={ctx.message.id} | user_id={ctx.author.id} | username={getattr(ctx.author, 'display_name', ctx.author.name)} | command={ctx.command.qualified_name if ctx.command else ctx.invoked_with} | content={ctx.message.content} | channel={self._channel_context(ctx)} | ts={self._now_iso()} | error={error}"
            self._log_file(payload)
            await self._dm_founder(embed=self._build_embed(ctx, status="failed", error=str(error)))
        except Exception:
            pass


def setup(bot):
    bot.add_cog(AuditCog(bot))