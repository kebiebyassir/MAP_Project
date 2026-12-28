# type: ignore
from __future__ import annotations
import os
import asyncio

import discord
from discord.ext import commands
from dotenv import load_dotenv

from storage.persistence import Persistence
from cogs.core import CoreCog


def get_env_int(name: str, default: int = 0) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except Exception:
        return default


async def heartbeat(bot: commands.Bot):
    await bot.wait_until_ready()
    while not bot.is_closed():
        await asyncio.sleep(60)


def create_bot() -> commands.Bot:
    load_dotenv(override=True)

    intents = discord.Intents.default()
    intents.message_content = True
    intents.members = True
    intents.presences = True
    bot = commands.Bot(command_prefix="!", intents=intents)
    try:
        bot.remove_command("help")
    except Exception:
        pass
    admin_user_id = get_env_int("ADMIN_USER_ID", 0) or get_env_int("DISCORD_ID", 0)
    admin_role_id = get_env_int("ADMIN_ROLE_ID", 0)
    general_channel_id = get_env_int("GENERAL_CHANNEL_ID", 0)
    bot.config = {
        "admin_user_id": admin_user_id,
        "admin_role_id": admin_role_id,
        "general_channel_id": general_channel_id,
        "daily_messages": 0,
        "student_commands_enabled": True,
        "required_reviews": 2,
        "role_mapping": {
            "super_admin": get_env_int("SUPER_ADMIN_ROLE_ID", 0),
            "admin": get_env_int("ADMIN_ROLE_ID", 0),
            "moderator": get_env_int("MODERATOR_ROLE_ID", 0),
            "reviewer": get_env_int("REVIEWER_ROLE_ID", 0),
        }
    }
    # ✅ Ensure DB folder exists
    db_folder = os.path.join(os.path.dirname(__file__), "..", "data")
    os.makedirs(db_folder, exist_ok=True)
    db = Persistence(os.path.join(db_folder, "pixel.db"))
    bot.db = db
    bot.persistence = db

    # ---------------- EVENTS ---------------- #

    @bot.event
    async def on_ready():
        print(f"PIXEL is online as {bot.user}")

        # ✅ set your presence (you removed it before, I restore it properly)
        await bot.change_presence(
            activity=discord.Activity(
                type=discord.ActivityType.playing,
                name="he is eating at lydex"
            )
        )

    @bot.event
    async def on_message(message: discord.Message):
        if message.author.bot:
            return

        bot.config["daily_messages"] += 1
        await bot.process_commands(message)

    # ---------------- SETUP ---------------- #

    async def setup_hook():
        await db.ensure_initialized()

        try:
            await bot.add_cog(CoreCog(bot, db))
        except Exception as e:
            print(f"[CoreCog] Failed: {e}")

        from bot.github_commands import GitHubCommands
        await bot.add_cog(GitHubCommands(bot, db))

        from bot.itch_reviews import ItchReviewChecker
        bot.itch_review_checker = ItchReviewChecker(bot, db)
        asyncio.create_task(bot.itch_review_checker.run())

        asyncio.create_task(heartbeat(bot))

        # Firebase
        try:
            from bot.firebase_sync import FirebaseSync

            firebase_sync = FirebaseSync(bot, db)
            bot.firebase_sync = firebase_sync

            enabled = await firebase_sync.start()
            if enabled:
                print("[Firebase] Website sync enabled")
            else:
                print("[Firebase] Website sync disabled")
        except ImportError:
            print("[Firebase] Not installed")
        except Exception as e:
            print(f"[Firebase] Failed: {e}")

    bot.setup_hook = setup_hook  # type: ignore

    # ---------------- ERROR HANDLER ---------------- #

    @bot.event
    async def on_command_error(ctx: commands.Context, error: Exception):
        from discord.ext.commands import (
            CheckFailure,
            BadArgument,
            CommandInvokeError,
            MissingRequiredArgument,
            CommandNotFound,
        )
        import traceback

        if isinstance(error, CheckFailure):
            await ctx.send("Sorry, you're not authorized to use this command.")

        elif isinstance(error, MissingRequiredArgument):
            await ctx.send("You're missing required arguments. Check the command usage.")

        elif isinstance(error, BadArgument):
            await ctx.send("There was an issue with your arguments. Please try again.")

        elif isinstance(error, CommandNotFound):
            return

        elif isinstance(error, CommandInvokeError):
            print(f"CommandInvokeError in {ctx.command}: {error.original}")
            print(f"Traceback: {traceback.format_exception(type(error.original), error.original, error.original.__traceback__)}")
            await ctx.send("Something went wrong executing that command. Please try again.")

        else:
            print(f"Unexpected error in {ctx.command}: {error}")
            print(f"Traceback: {traceback.format_exception(type(error), error, error.__traceback__)}")
            await ctx.send("An unexpected error occurred. Please try again.")

    return bot


# ---------------- ENTRY ---------------- #

bot = None


def main():
    global bot

    load_dotenv(override=True)

    token = (os.getenv("DISCORD_BOT_TOKEN") or os.getenv("BOT_TOKEN") or "").strip()
    if not token:
        raise RuntimeError("DISCORD_BOT_TOKEN or BOT_TOKEN is not set.")

    bot = create_bot()
    bot.run(token)


if __name__ == "__main__":
    main()
