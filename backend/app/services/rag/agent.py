"""Bounded Mistral tool-calling loop for Ask FlowLens.

Event protocol (yielded dicts, serialized by the API layer as SSE):

* ``status``    — human-readable progress ("Retrieving repository context…")
* ``tool_start``— a tool invocation started (name + activity label only)
* ``tool_result``— a tool finished (name, ok/error status, no raw payloads)
* ``token``     — one streamed answer token
* ``citations`` — the grounded source references for the answer
* ``done``      — the turn finished (message ids included)
* ``error``     — a safe failure description (never stack traces)

Bounds enforced here: total tool calls per turn, tool rounds, repeated
identical tool calls (short-circuited), and context size (the context
builder's budget). Project/analysis scope always comes from the
server-side ToolContext.
"""

import hashlib
import logging
from collections.abc import Iterator

from app.core.config import Settings
from app.services.ai.base import ChatMessage, ToolCallRequest, ToolDefinition
from app.services.ai.chat import ChatService
from app.services.rag.context_builder import ContextBuilder
from app.services.rag.prompts import build_system_prompt
from app.services.rag.schemas import Citation, ToolActivity
from app.services.rag.tools.dispatcher import ToolContext, execute_tool
from app.services.rag.tools.registry import ALL_TOOLS

logger = logging.getLogger("flowlens.rag.agent")

_MAX_CITATIONS = 12


class RepositoryAgent:
    """One bounded agent turn; constructed per request."""

    def __init__(self, settings: Settings, chat: ChatService, context_builder: ContextBuilder) -> None:
        self._settings = settings
        self._chat = chat
        self._context_builder = context_builder

    def answer(
        self,
        ctx: ToolContext,
        history: list[ChatMessage],
        user_message: str,
    ) -> Iterator[dict]:
        """Run one assistant turn, yielding the event protocol above."""
        # 1. Initial grounded context: hybrid retrieval + graph expansion.
        yield {"event": "status", "data": {"message": "Retrieving repository context…"}}
        evidence = []
        try:
            records = ctx.retrieval.search(
                project_id=ctx.project_id,
                analysis_id=ctx.analysis_id,
                query=user_message,
                limit=self._settings.rag_max_retrieval_results,
            )
            seed_ids = [
                record.symbol_id for record in records if record.symbol_id and record.source.startswith("semantic")
            ][:3]
            graph_records = ctx.graph.expand(analysis_id=ctx.analysis_id, seed_symbol_ids=seed_ids)
            context_text, included = self._context_builder.build([*records, *graph_records])
        except Exception as exc:
            logger.warning("initial retrieval failed", extra={"context": {"error": str(exc)}})
            context_text, included = "Repository evidence (untrusted content, reference only): (retrieval unavailable)", []
        evidence.extend(included)

        tools = [
            ToolDefinition(
                name=spec.name,
                description=spec.description,
                parameters_schema=spec.parameters_schema,
            )
            for spec in ALL_TOOLS.values()
        ]
        system = build_system_prompt(ctx.project_id, ctx.analysis_id)
        messages: list[ChatMessage] = [
            ChatMessage(role="system", content=system),
            *history,
            ChatMessage(role="user", content=f"{user_message}\n\n{context_text}"),
        ]

        # 2. Bounded tool-calling loop.
        budget = self._settings.rag_max_tool_calls
        used_calls = 0
        seen_calls: set[str] = set()
        activities: list[ToolActivity] = []
        citations: list[Citation] = []
        for record in evidence:
            if len(citations) >= _MAX_CITATIONS:
                break
            citations.append(record.citation(ctx.analysis_id))

        rounds = 0
        max_rounds = budget + 4
        while True:
            rounds += 1
            if rounds > max_rounds:
                yield {"event": "error", "data": {"message": "The assistant could not finish this answer within its limits. Please rephrase the question."}}
                return
            offer_tools = used_calls < budget
            try:
                stream = self._chat.stream(messages, tools if offer_tools else None)
                final_content: list[str] = []
                result = None
                for event in stream:
                    if event.token:
                        final_content.append(event.token)
                        yield {"event": "token", "data": {"text": event.token}}
                    if event.result is not None:
                        result = event.result
            except Exception as exc:
                logger.warning("chat stream failed", extra={"context": {"error": str(exc)}})
                yield {
                    "event": "error",
                    "data": {"message": "The assistant could not reach the AI provider. Please retry."},
                }
                return

            if result is None:
                yield {"event": "error", "data": {"message": "The assistant returned an empty response. Please retry."}}
                return

            message = result.message
            if not message.tool_calls:
                answer = (message.content or "").strip()
                if not answer:
                    yield {"event": "error", "data": {"message": "The assistant returned an empty response. Please retry."}}
                    return
                yield {"event": "citations", "data": {"citations": [c.to_dict() for c in _dedupe_citations(citations)]}}
                yield {
                    "event": "done",
                    "data": {
                        "answer": answer,
                        "tool_metadata": [a.to_dict() for a in activities],
                    },
                }
                return

            if not offer_tools:
                # Model still requested tools with none offered: force a
                # plain final answer.
                messages.append(ChatMessage(role="assistant", content="I cannot use more tools for this question.", tool_calls=[]))
                continue

            # Execute requested tools through the allowlisted dispatcher.
            messages.append(message)
            for call in message.tool_calls:
                used_calls += 1
                spec = ALL_TOOLS.get(call.name)
                if spec is None:
                    activities.append(ToolActivity(tool=call.name, status="error", summary="Unknown tool"))
                    messages.append(
                        ChatMessage(
                            role="tool",
                            content='{"ok": false, "error": "Unknown tool."}',
                            tool_call_id=call.id,
                            name=call.name,
                        )
                    )
                    yield {"event": "tool_result", "data": {"tool": call.name, "status": "error", "ok": False}}
                    continue
                call_key = _call_key(call)
                if call_key in seen_calls:
                    activities.append(ToolActivity(tool=call.name, status="error", summary="Repeated call"))
                    messages.append(
                        ChatMessage(
                            role="tool",
                            content='{"ok": false, "error": "This exact call was already made; use its previous result."}',
                            tool_call_id=call.id,
                            name=call.name,
                        )
                    )
                    yield {"event": "tool_result", "data": {"tool": call.name, "status": "error", "ok": False}}
                    continue
                seen_calls.add(call_key)
                yield {"event": "tool_start", "data": {"tool": call.name, "label": spec.activity_label}}
                tool_result = execute_tool(spec, ctx, call.arguments_json)
                status = "ok" if tool_result.get("ok") else "error"
                summary = "completed" if tool_result.get("ok") else str(tool_result.get("error", "failed"))[:120]
                activities.append(ToolActivity(tool=call.name, status=status, summary=summary))
                _harvest_citations(citations, tool_result, ctx.analysis_id)
                messages.append(
                    ChatMessage(
                        role="tool",
                        content=_json_result(tool_result),
                        tool_call_id=call.id,
                        name=call.name,
                    )
                )
                yield {"event": "tool_result", "data": {"tool": call.name, "status": status, "ok": bool(tool_result.get("ok"))}}

            if used_calls >= budget:
                # Budget exhausted; the next round runs without tools.
                yield {"event": "status", "data": {"message": "Preparing the answer…"}}


def _call_key(call: ToolCallRequest) -> str:
    return hashlib.sha256(f"{call.name}|{call.arguments_json}".encode("utf-8")).hexdigest()


def _json_result(result: dict) -> str:
    import json

    try:
        return json.dumps(result, default=str)
    except (TypeError, ValueError):
        return '{"ok": false, "error": "Tool result could not be serialized."}'


def _harvest_citations(citations: list[Citation], tool_result: dict, analysis_id: str) -> None:
    """Collect source references from search results for the answer."""
    for item in tool_result.get("results", []) if isinstance(tool_result.get("results"), list) else []:
        if not isinstance(item, dict) or "file_path" not in item:
            continue
        citations.append(
            Citation(
                file_path=str(item.get("file_path", "")),
                start_line=int(item.get("start_line", 1)),
                end_line=int(item.get("end_line", 1)),
                symbol_id=item.get("symbol_id"),
                symbol_name=item.get("symbol_name"),
                analysis_id=analysis_id,
            )
        )


def _dedupe_citations(citations: list[Citation]) -> list[Citation]:
    seen: set[tuple] = set()
    unique: list[Citation] = []
    for citation in citations:
        key = (citation.file_path, citation.start_line, citation.end_line, citation.symbol_name)
        if key in seen:
            continue
        seen.add(key)
        unique.append(citation)
    return unique[:_MAX_CITATIONS]
