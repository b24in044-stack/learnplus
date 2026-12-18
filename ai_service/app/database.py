import asyncio
from collections import OrderedDict
from threading import RLock
from typing import Any
from uuid import UUID, uuid4

import httpx
from postgrest.exceptions import APIError

from ai_service.app.config import Settings
from ai_service.app.errors import ConversationNotFoundError, ServiceUnavailableError
from ai_service.app.supabase_client import create_user_supabase_client, optional_row, response_data, response_rows


class InMemoryConversationStore:
    _conversations: OrderedDict[str, tuple[str, list[dict[str, str]]]] = OrderedDict()
    _lock = RLock()
    _max_sessions = 100
    _max_messages_per_session = 20

    def __init__(
        self,
        settings: Settings,
        access_token: str,
        authenticated_user_id: str | UUID,
    ) -> None:
        self._user_id = str(authenticated_user_id)

    async def get_history(self, session_id: UUID, user_id: str | UUID, limit: int) -> list[dict[str, str]]:
        user = str(user_id)
        if user != self._user_id:
            raise ConversationNotFoundError("Conversation was not found or is not accessible.")
        key = str(session_id)
        with self._lock:
            entry = self._conversations.get(key)
            if entry is None:
                self._conversations[key] = (user, [])
                if len(self._conversations) > self._max_sessions:
                    self._conversations.popitem(last=False)
                entry = self._conversations[key]
            elif entry[0] != user:
                raise ConversationNotFoundError("Conversation was not found or is not accessible.")
            self._conversations.move_to_end(key)
            return [dict(message) for message in entry[1][-limit:]] if limit else []

    async def save_turn(
        self,
        session_id: UUID,
        user_content: str,
        assistant_content: str,
        metadata: dict[str, Any],
    ) -> UUID:
        key = str(session_id)
        with self._lock:
            entry = self._conversations.get(key)
            if entry is None:
                self._conversations[key] = (self._user_id, [])
                entry = self._conversations[key]
            elif entry[0] != self._user_id:
                raise ConversationNotFoundError("Conversation was not found or is not accessible.")
            messages = [
                *entry[1],
                {"role": "user", "content": user_content},
                {"role": "assistant", "content": assistant_content},
            ][-self._max_messages_per_session:]
            self._conversations[key] = (self._user_id, messages)
            self._conversations.move_to_end(key)
            if len(self._conversations) > self._max_sessions:
                self._conversations.popitem(last=False)
        return uuid4()


class SupabaseConversationStore:
    def __init__(
        self,
        settings: Settings,
        access_token: str,
        authenticated_user_id: str | UUID,
        client: Any = None,
    ) -> None:
        self._settings = settings
        self._access_token = access_token
        self._user_id = str(authenticated_user_id)
        self._client = client

    def _supabase(self):
        return self._client or create_user_supabase_client(self._settings, self._access_token)

    def _get_conversation(self, session_id: UUID) -> dict[str, Any]:
        response = (
            self._supabase()
            .table("conversations")
            .select("id, owner_id")
            .eq("id", str(session_id))
            .maybe_single()
            .execute()
        )
        conversation = optional_row(response)
        if not isinstance(conversation, dict):
            raise ConversationNotFoundError("Conversation was not found or is not accessible.")
        if conversation.get("owner_id") != self._user_id:
            raise ConversationNotFoundError("Conversation was not found or is not accessible.")
        return conversation

    def _get_history(self, session_id: UUID, limit: int) -> list[dict[str, str]]:
        self._get_conversation(session_id)
        response = (
            self._supabase()
            .table("messages")
            .select("role, content")
            .eq("conversation_id", str(session_id))
            .order("created_at", desc=True)
            .limit(limit)
            .execute()
        )
        rows = response_rows(response)
        rows.reverse()
        return [
            {"role": item["role"], "content": item["content"]}
            for item in rows
            if isinstance(item, dict)
            and item.get("role") in {"user", "assistant"}
            and isinstance(item.get("content"), str)
        ]

    async def get_history(self, session_id: UUID, user_id: str | UUID, limit: int) -> list[dict[str, str]]:
        if str(user_id) != self._user_id:
            raise ConversationNotFoundError("Conversation was not found or is not accessible.")
        try:
            return await asyncio.to_thread(self._get_history, session_id, limit)
        except ConversationNotFoundError:
            raise
        except (APIError, httpx.RequestError) as error:
            raise ServiceUnavailableError("Supabase conversation history is unavailable.") from error

    def _save_turn(
        self,
        session_id: UUID,
        user_content: str,
        assistant_content: str,
        metadata: dict[str, Any],
    ) -> UUID:
        self._get_conversation(session_id)
        response = (
            self._supabase()
            .rpc(
                "append_conversation_turn",
                {
                    "target_conversation_id": str(session_id),
                    "user_content": user_content,
                    "assistant_content": assistant_content,
                    "turn_metadata": metadata,
                },
            )
            .execute()
        )
        return UUID(str(response_data(response)))

    async def save_turn(
        self,
        session_id: UUID,
        user_content: str,
        assistant_content: str,
        metadata: dict[str, Any],
    ) -> UUID:
        try:
            return await asyncio.to_thread(
                self._save_turn,
                session_id,
                user_content,
                assistant_content,
                metadata,
            )
        except ConversationNotFoundError:
            raise
        except (APIError, httpx.RequestError, TypeError, ValueError) as error:
            raise ServiceUnavailableError(
                "The generated response could not be persisted to Supabase."
            ) from error
