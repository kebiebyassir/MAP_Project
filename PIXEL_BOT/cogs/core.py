from __future__ import annotations
import asyncio
import os
from typing import Optional
from datetime import datetime, timezone

import discord
from discord.ext import commands

from storage.persistence import Persistence, utcnow_iso
import logging
from logging.handlers import TimedRotatingFileHandler


def chunk_list(seq, n):
    for i in range(0, len(seq), n):
        yield seq[i:i+n]


student_logger = logging.getLogger('pixel_student_activity')
if not student_logger.handlers:
    os.makedirs('data', exist_ok=True)
    student_handler = TimedRotatingFileHandler('data/student_activity.log', when='midnight', backupCount=14, encoding='utf-8')
    student_handler.setFormatter(logging.Formatter('%(asctime)s | %(message)s'))
    student_logger.addHandler(student_handler)
    student_logger.setLevel(logging.INFO)

def log_student(user_id: int, action: str, details: str) -> None:
    student_logger.info(f"user_type=student | user_id={user_id} | action={action} | details={details}")


class CoreCog(commands.Cog):
    def __init__(self, bot: commands.Bot, persistence: Persistence) -> None:
        self.bot = bot
        self.db = persistence

    @commands.command(name="help")
    async def help(self, ctx: commands.Context):
        embed = discord.Embed(title="PIXEL Help", color=discord.Color.blurple())
        embed.description = (
            "Student commands.\n\n"
            "• `!init MAP00`\n"
            "  - Creates your private submission thread\n"
            "  - Creates your GitHub repo and posts the subject\n\n"
            "• `!push MAP00`\n"
            "  - Must be used inside your submission thread\n"
            "  - Shows confirm/cancel buttons to close your repo\n"
            "  - Then asks you for your Itch link\n\n"
            "After you submit the Itch link, PIXEL posts your project for peer reviews."
        )
        await ctx.send(embed=embed)
