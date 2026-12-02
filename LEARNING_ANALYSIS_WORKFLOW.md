# Learning analysis workflow

```mermaid
flowchart TD
    A[Assignment Generation workspace] --> B[Assessment Agent]
    B --> C[Trusted deterministic grading]
    C --> D[Publish and render results]
    D --> E[Record result display acknowledgement]
    E --> F[Commit immutable assignment evidence]
    F --> G[Coordinator Agent claims evidence revision]
    G --> H[Student Modeling Agent]
    H --> I[Knowledge Tracing Agent]
    I --> J[Learning Analytics Agent]
    J --> K[Recommendation Agent]
    K --> L[Explainability Agent]
    L --> M[Persist completed analysis revision]
    M --> N[Learning Agent dashboard]
```

The run key includes the authenticated student and a digest of the scoped evidence, authorized courses, recorded preferences and calculation settings. The database serializes each learner's snapshot and claim. Each successful stage persists independently under an expiring token. A replacement worker skips saved stages and the old token can no longer publish changes. All six stages must succeed before the run becomes COMPLETE. A newly eligible assignment or scope change invalidates the old revision. The original grade remains in the independent assignment record.

The existing acknowledgement callback schedules processing. The workspace polls reads when work is pending and exposes an explicit retry action. Local operators can use `python -m ai_service.evidence_worker <student-id>` for recovery.

## Dashboard refresh

Acknowledgement remains the sole automatic write trigger after results render. The workspace and home dashboard read revision status while evidence or analysis is pending, with five-second polling and a 90-second budget per visit. The Learning workspace offers manual refresh and trusted retry. History uses an independent descending assignment-number cursor and the home dashboard keeps institutional marks separate.

