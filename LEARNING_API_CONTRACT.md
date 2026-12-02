# Learning analysis API

All routes require a validated Supabase bearer token and the existing local secure assignment gate. Browser requests pass through the Express agent proxy.

| Method | Path | Response |
| --- | --- | --- |
| GET | `/api/v1/agents/learning-analysis` | Authorized revision, aggregate status, persisted stage statuses and outputs when available, authorized curriculum catalog and assignment history. |
| GET | `/api/v1/agents/learning-analysis/{assignment_id}` | Selected assignment's eligible evidence references, statistics, topic estimates, next steps and published results. Returns 403 when eligible authorized evidence is unavailable. |
| POST | `/api/v1/agents/learning-analysis/retry` | Attempts recoverable evidence and learning work for the authenticated student and returns the resulting run status. Takes no grading or actor arguments. |

Aggregate states are NOT_ELIGIBLE, PENDING, PROCESSING, FAILED and COMPLETED. STALE indicates a concurrent revision or lease change. A published assignment's existing analysisStatus describes evidence materialization. The aggregate status describes the complete learner analysis. Individual result endpoints remain available when learner analysis fails. Refresh reads the current revision without starting analysis.

## Chart and dashboard contracts

- GET /api/v1/agents/learning-analysis/history returns items and nextBefore. The default limit is 25 and the maximum is 100. The optional before parameter is an exclusive assignment-number cursor. Subject and status filters apply before the limit. Every request checks current course authorization and student ownership.
- GET /api/v1/agents/learning-analysis?compact=true returns revision, status, pendingEvidence and performance for the home dashboard. It contains no question-level results.
- The existing full overview still contains legacy assignment summaries for compatibility. Chart data comes from the published analytics, tracing and profile stages. Changing history pages does not change the aggregate evidence set. Individual topic bars use the selected assignment endpoint.

