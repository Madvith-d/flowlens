"""Registered read-only tools for the Ask FlowLens agent.

Every tool is registered in an explicit allowlist; the dispatcher never
executes arbitrary function names. Project and analysis scope always come
from the server-side ToolContext — never from model-supplied arguments.
Argument payloads are validated against strict Pydantic schemas before
any tool code runs.

The tools are strictly read-only: no shell, no Python execution, no file
writes, no git, no HTTP, no database mutation, no environment access.
"""
