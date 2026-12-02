# Canonical agent registry

The authoritative roster is the immutable map in ai_service/app/agent_registry.py. AgentId validates telemetry identities. The registry supplies availability dependencies, names and workspace mappings to GET /api/v1/agents/status. Availability describes configured dependencies after authentication. Each execution reports its own outcome.

| Agent and identifier | Implementation and handler | Context, output and permissions | Groq |
| --- | --- | --- | --- |
| Coordinator Agent · coordinator | coordinator.py, handle, execute, faculty_assessment | Validated request and authenticated actor. Returns the assembled workflow or chat result. Delegates scoped reads and writes to services. | None |
| Tutor Agent · tutor | agents/tutor.py, answer. agents/specialists.py supplies workspace prompts. | Owned message history, authorized curriculum, limited learner evidence and permitted chunks. Returns bounded text and model usage. The API saves the owned result. | One completion per successful chat workflow, subject to bounded provider retries |
| Assessment Agent · assessment | agents/learning.py, generate, evaluate, generate_faculty_draft | Enrolled student or assigned faculty course. Generates validated questions and returns student-safe practice fields or a faculty review draft. Owns server-side practice grading and persistence. | Generation and descriptive grading. MCQ grading is deterministic. |
| Student Modeling Agent · student_modeling | agents/learning.py, build_profile | Reads the approved student's profile, enrollment, history and available evidence. Writes the same student's derived profile and returns enrolled courses and aggregates. | None |
| Knowledge Tracing Agent · knowledge_tracing | agents/learning.py, estimate, update_from_responses | Revalidates an explicitly scoped course. Reads owned mastery or writes through the existing RPC using graded practice responses. Returns estimates and evidence counts. | None |
| Learning Analytics Agent · learning_analytics | agents/learning.py, analyze | Reads scoped activity, marks, progress and practice. Accepts the prior tracing output in personalized learning and returns separately labeled summaries. | None |
| Knowledge Graph Agent · knowledge_graph | agents/learning.py, build | Reads enrolled course concepts and prerequisite metadata. Returns explicit concepts and relations. | None |
| Recommendation Agent · recommendation | agents/learning.py, recommend | Reads owned valid mastery, authorized graph and published materials. Returns course-matched revision suggestions. | None |
| Explainability Agent · explainability | agents/learning.py, explain | Receives result field names and evidence references and returns provenance and limitations. Performs no database access. | None |

## Workspace compatibility

| Workspace key | Agent mapping | Existing entry points |
| --- | --- | --- |
| assignment_generation | Assessment, Coordinator, Student Modeling, Knowledge Tracing, Recommendation | Structured generation and graded practice submission use Assessment. Tracing records scored responses, and modeling and recommendations can follow. Assignment assistance through /assignment uses the Tutor adapter. |
| learning | Student Modeling, Knowledge Tracing, Learning Analytics, Recommendation, Explainability | Personalized Learning invokes the structured composition. /learning uses a coaching prompt with available analytics and recommendations. |
| exam_preparation | Assessment, Tutor, Recommendation, Knowledge Tracing | /exam uses the revision Tutor prompt with available tracing and recommendation evidence. Structured exam-style practice uses the Assessment endpoints and existing practice follow-up. |
| performance | Learning Analytics, Student Modeling, Explainability, Recommendation | Insights returns analytics and provenance. /performance adds recommendations and a read-only engagement summary, then describes the provenance before tutoring. |
| tutor | Tutor, with optional Knowledge Tracing, Knowledge Graph and Recommendation | /tutor, /api/v1/agents/tutor and the existing chat aliases. |

Each mapping lists applicable roles across the workspace. A specific request executes the handlers selected by its route, scope and data. The research template executes as Coordinator under research_planning. It continues to label suspected sources as unverified and makes no completion call.

## Coordination and communication

- FastAPI validates HTTP request contracts and initializes ExecutionContext with the verified actor, correlation ID, task or workspace, course and optional topic. The context supports a subject identifier when one is resolved and stores retrieved chunk references and validated previous outputs privately. Agent calls receive only the arguments they need.
- Coordinator authorizes course context through Knowledge Graph before course-scoped retrieval or tutor generation. Personalized Learning passes the previously validated mastery list to Analytics. Structured responses are checked for the expected container and required field types. Existing practice/provider validation handles question details.
- Calls execute in fixed workflow order. The request-local guard rejects an active agent re-entry, including nested cycles. It permits sequential calls for distinct authorized courses. There is no model-driven agent loop.
- JSON logs record canonical agent ID, request ID, workflow ID, elapsed time, status and safe exception class. The response and persisted chat metadata include real steps in invocation order. Configured RAG is a separate capability. Existing chat history displays known legacy labels under canonical names. Fatal errors retain their HTTP contracts and have failure details in the structured logs.
- A failed optional database-dependent enrichment step can appear beside a successful Tutor response or a saved practice result. Authorization errors and provider failures on required steps propagate. Database-level practice evidence provenance remains unresolved.

```mermaid
flowchart TD
    UI["1. User Interface Layer"]
    INF["6. System Infrastructure Layer"]
    subgraph Coordination["2. Multi-Agent Coordination Layer"]
      C["Coordinator Agent"]
      T["Tutor Agent"]
      A["Assessment Agent"]
      SM["Student Modeling Agent"]
      KT["Knowledge Tracing Agent"]
      LA["Learning Analytics Agent"]
      KG["Knowledge Graph Agent"]
      R["Recommendation Agent"]
      E["Explainability Agent"]
      C --> T & A & SM & KT & LA & KG & R & E
      LA --> KT
      A --> KT
      R --> KG
    end
    LI["3. Learner Intelligence Layer<br/>Student Modeling · Knowledge Tracing · Learning Analytics"]
    LLM["4. LLM + RAG Layer"]
    DATA["5. Knowledge & Data Layer"]
    UI --> INF --> C
    SM & KT & LA --> LI --> DATA
    T & A --> LLM
    KG --> DATA
    LLM --> DATA
```

Local tests cover the exact roster, unknown identities, alias routing, scoped access, handoff validation, nested execution, partial failures and provider errors using test doubles. The live smoke uses synthetic input directly against Groq. Full hosted student workflows, live vector retrieval and database permission enforcement remain outside that smoke test.

### Phase 3 Assessment handler

The registry identifies generate_assignment as an Assessment handler. Coordinator wraps generation, submission and publication with canonical coordinator and assessment telemetry. Grading and status transitions are deterministic SQL operations. Assignment evidence is prepared after acknowledged publication for a future learner-intelligence consumer, outside the Phase 3 execution path. [Lifecycle and API](ARCHITECTURE.md) · [Database access controls](SECURITY_REMEDIATION_PLAN.md)

### Phase 4B Student Modeling contract

The canonical student_modeling handler build_profile retains legacy aggregates and provides a versioned assignmentProfile on the verified local assignment path. Trusted consumers can also call assignment_profile, assignment_performance, subject_profile, topic_performance, recent_assignment_history, strengths_and_weaknesses and profile_update_status. Inputs are authenticated student scope and optional assignment, subject or course/topic identifiers. Outputs are deterministic practice statistics, evidence references and a separate profile update status. Acknowledged assignment evidence triggers an actual student_modeling execution event after extraction. No Groq call, new agent identity or whole-analysis completion transition is introduced. [Calculation and security contracts](ARCHITECTURE.md#phase-4b-student-modeling)

## Trusted learning analysis routing

Canonical `coordinator` runs the `learning_analysis` workflow after evidence materialization. It invokes `student_modeling`, `knowledge_tracing`, `learning_analytics`, `recommendation` and `explainability` as needed to build the current revision. The evidence storage stage has no agent identity. The workflow does not call Groq.

## Document retrieval fallback

Tutor and Assessment reuse the existing retrieval boundary for keyword fallback. Tutor citations record the retrieval mode. The canonical registry still contains nine agents. This change does not alter Knowledge Graph persistence or add functional health telemetry.

