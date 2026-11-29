"""Vector store adapters for the Ask FlowLens assistant.

Qdrant stores only embedding vectors and their filter payloads; the
relational database remains authoritative for application data. Filtering
by ``project_id``/``analysis_id`` is mandatory on every search and delete
so one project's query can never retrieve another project's chunks.
"""
