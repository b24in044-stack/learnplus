# Read-only catalog comparison

Definition hashes compare catalog text. A differing hash requires review for semantic equivalence.

## Ledger

Hosted-only 4, local-only 20, different 1.

- Hosted-only `202611150001` with 9 recorded statements and label `practice_assignment_lifecycle`.
- Hosted-only `202611150002` with 10 recorded statements and label `attendance_workflow`.
- Hosted-only `202611150003` with 13 recorded statements and label `fix_project_rls_recursion`.
- Hosted-only `202611150004` with 1 recorded statements and label `course_storage_path_execute_grant`.
- Local-only `202611260001`
- Local-only `202611280001`
- Local-only `202611280002`
- Local-only `202611280003`
- Local-only `202611280004`
- Local-only `202611280005`
- Local-only `202611280006`
- Local-only `202611280007`
- Local-only `202611280008`
- Local-only `202611290001`
- Local-only `202611290002`
- Local-only `202611290003`
- Local-only `202611290004`
- Local-only `202611290005`
- Local-only `202611290006`
- Local-only `202611290007`
- Local-only `202611290008`
- Local-only `202611290009`
- Local-only `202611300001`
- Local-only `202611300002`
- Different definition `202611080001`

## Tables

Hosted-only 8, local-only 83, different 2.

- Hosted-only `public.attendance_corrections.changed_by`
- Hosted-only `public.attendance_corrections.created_at`
- Hosted-only `public.attendance_corrections.id`
- Hosted-only `public.attendance_corrections.new_status`
- Hosted-only `public.attendance_corrections.previous_status`
- Hosted-only `public.attendance_corrections.reason`
- Hosted-only `public.attendance_corrections.session_id`
- Hosted-only `public.attendance_corrections.student_id`
- Local-only `private.assignment_evidence_claims.assignment_record_id`
- Local-only `private.assignment_evidence_claims.attempts`
- Local-only `private.assignment_evidence_claims.leased_until`
- Local-only `private.assignment_evidence_claims.token`
- Local-only `private.assignment_learning_evidence.assignment_id`
- Local-only `private.assignment_learning_evidence.assignment_number`
- Local-only `private.assignment_learning_evidence.assignment_record_id`
- Local-only `private.assignment_learning_evidence.completed_at`
- Local-only `private.assignment_learning_evidence.correct`
- Local-only `private.assignment_learning_evidence.course_id`
- Local-only `private.assignment_learning_evidence.difficulty`
- Local-only `private.assignment_learning_evidence.maximum_marks`
- Local-only `private.assignment_learning_evidence.obtained_marks`
- Local-only `private.assignment_learning_evidence.provenance`
- Local-only `private.assignment_learning_evidence.question_id`
- Local-only `private.assignment_learning_evidence.source`
- Local-only `private.assignment_learning_evidence.student_id`
- Local-only `private.assignment_learning_evidence.student_response`
- Local-only `private.assignment_learning_evidence.subject_id`
- Local-only `private.assignment_learning_evidence.topic_id`
- Local-only `private.knowledge_graph_edges.course_id`
- Local-only `private.knowledge_graph_edges.from_concept_id`
- Local-only `private.knowledge_graph_edges.metadata`
- Local-only `private.knowledge_graph_edges.relation`
- Local-only `private.knowledge_graph_edges.source`
- Local-only `private.knowledge_graph_edges.to_concept_id`
- Local-only `private.knowledge_graph_edges.updated_at`
- Local-only `private.knowledge_graph_nodes.concept_id`
- Local-only `private.knowledge_graph_nodes.course_id`
- Local-only `private.knowledge_graph_nodes.metadata`
- Local-only `private.knowledge_graph_nodes.source`
- Local-only `private.knowledge_graph_nodes.title`
- Local-only `private.knowledge_graph_nodes.updated_at`
- Local-only `private.learning_analysis_runs.expires_at`
- Local-only `private.learning_analysis_runs.revision`
- Local-only `private.learning_analysis_runs.stages`
- Local-only `private.learning_analysis_runs.status`
- Local-only `private.learning_analysis_runs.student_id`
- Local-only `private.learning_analysis_runs.token`
- Local-only `private.learning_analysis_runs.updated_at`
- Local-only `public.coding_problems.constraints`
- Local-only `public.coding_problems.course_id`
- Local-only `public.coding_problems.created_at`
- Local-only `public.coding_problems.description`
- Local-only `public.coding_problems.difficulty`
- Local-only `public.coding_problems.examples`
- Local-only `public.coding_problems.hints`
- Local-only `public.coding_problems.id`
- Local-only `public.coding_problems.slug`
- Local-only `public.coding_problems.solution_templates`
- Local-only `public.coding_problems.starter_code`
- Local-only `public.coding_problems.status`
- Local-only `public.coding_problems.title`
- Local-only `public.coding_problems.topic_tag`
- Local-only `public.coding_problems.updated_at`
- Local-only `public.coding_submissions.created_at`
- Local-only `public.coding_submissions.id`
- Local-only `public.coding_submissions.language`
- Local-only `public.coding_submissions.problem_id`
- Local-only `public.coding_submissions.result`
- Local-only `public.coding_submissions.source_code`
- Local-only `public.coding_submissions.status`
- Local-only `public.coding_submissions.student_id`
- Local-only `public.coding_test_cases.created_at`
- Local-only `public.coding_test_cases.expected`
- Local-only `public.coding_test_cases.id`
- Local-only `public.coding_test_cases.input`
- Local-only `public.coding_test_cases.is_hidden`
- Local-only `public.coding_test_cases.problem_id`
- Local-only `public.profiles.academic_year_id`
- Local-only `public.profiles.avatar_url`
- Local-only `public.profiles.created_at`
- Local-only `public.profiles.current_semester_id`
- Local-only `public.profiles.employee_id`
- Local-only `public.profiles.enrolled_since`
- Local-only `public.profiles.full_name`
- Local-only `public.profiles.is_active`
- Local-only `public.profiles.legacy_data`
- Local-only `public.profiles.metadata`
- Local-only `public.profiles.regulation_id`
- Local-only `public.profiles.roll_number`
- Local-only `public.profiles.student_id`
- Local-only `public.profiles.updated_at`
- Different definition `public.document_chunks.embedding`
- Different definition `public.profiles.email`

## Functions

Hosted-only 8, local-only 20, different 1.

- Hosted-only `private.can_access_project(target_project_id uuid)`
- Hosted-only `private.can_access_project_member(target_project_id uuid, target_student_id uuid)`
- Hosted-only `private.can_add_project_member(target_project_id uuid, target_student_id uuid)`
- Hosted-only `public.create_practice_assessment(target_owner_id uuid, target_assessment_id text, target_course_id uuid, assessment_payload jsonb)`
- Hosted-only `public.handle_new_user()`
- Hosted-only `public.match_document_chunks(query_embedding extensions.vector, result_limit integer, target_course_id uuid, target_embedding_model text)`
- Hosted-only `public.save_attendance_session(target_course_id uuid, target_session_date date, target_title text, target_records jsonb, target_session_id uuid, correction_reason text)`
- Hosted-only `public.transition_practice_assessment_state(target_owner_id uuid, target_assessment_id text, expected_statuses text[], next_status text, payload_patch jsonb)`
- Local-only `private.assignment_course_access(actor uuid, target uuid)`
- Local-only `private.assignment_evidence_eligible(p jsonb)`
- Local-only `private.assignment_summary(r student_agent_records)`
- Local-only `private.assignment_view(r student_agent_records)`
- Local-only `private.enforce_project_guide()`
- Local-only `private.is_current_project_member(project uuid)`
- Local-only `private.lock_student_assignment_model()`
- Local-only `private.secure_assignment(actor uuid, action text, assignment uuid, target_course uuid, content jsonb)`
- Local-only `public.assign_project_guide(target_project uuid, target_guide uuid)`
- Local-only `public.assignment_learning_evidence(actor uuid, action text, assignment uuid, claim_token uuid, subject uuid, topic text, after_number bigint)`
- Local-only `public.learning_analysis_run(actor uuid, operation text, calculation_key text, revision_id text, claim_token uuid, stage_name text, stage_output jsonb)`
- Local-only `public.match_document_chunks(query_embedding vector, result_limit integer, target_course_id uuid, target_embedding_model text)`
- Local-only `public.provision_profile(target_user_id uuid, trusted_role text, profile_name text)`
- Local-only `public.read_legacy_agent_records(kind text, max_rows integer)`
- Local-only `public.search_document_chunks(search_text text, result_limit integer, target_course_id uuid)`
- Local-only `public.secure_assignment(actor uuid, action text, assignment uuid, target_course uuid, content jsonb)`
- Local-only `public.secure_assignment_history(actor uuid, before_number bigint, page_size integer, subject_id uuid, evidence_status text)`
- Local-only `public.set_course_material_publication(target_document uuid, next_published boolean)`
- Local-only `public.student_assignment_model(actor uuid, operation text, calculation_key text, expected_revision text, calculated_profile jsonb)`
- Local-only `public.sync_knowledge_graph(target_course_id uuid, concepts jsonb, relationships jsonb)`
- Different definition `public.handle_new_auth_user()`

## Policies

Hosted-only 5, local-only 4, different 3.

- Hosted-only `public.attendance_corrections.attendance_corrections_authorized_read`
- Hosted-only `public.student_agent_records.practice_assessments_backend_delete_only`
- Hosted-only `public.student_agent_records.practice_assessments_backend_insert_only`
- Hosted-only `public.student_agent_records.practice_assessments_backend_update_only`
- Hosted-only `public.student_agent_records.student_agent_records_owner_access`
- Local-only `public.coding_problems.coding_problems_read`
- Local-only `public.coding_submissions.coding_submissions_owner`
- Local-only `public.coding_test_cases.coding_test_cases_read`
- Local-only `public.profiles.profiles_select_faculty_roster`
- Different definition `public.project_members.project_members_access`
- Different definition `public.projects.projects_access`
- Different definition `public.research_workspaces.research_workspace_access`

## Indexes

Hosted-only 2, local-only 18, different 2.

- Hosted-only `public.attendance_corrections_pkey`
- Hosted-only `public.attendance_corrections_session_created_idx`
- Local-only `private.assignment_evidence_claims_pkey`
- Local-only `private.assignment_evidence_topic_idx`
- Local-only `private.assignment_learning_evidence_pkey`
- Local-only `private.knowledge_graph_edges_course_idx`
- Local-only `private.knowledge_graph_edges_pkey`
- Local-only `private.knowledge_graph_nodes_pkey`
- Local-only `private.learning_analysis_runs_pkey`
- Local-only `public.coding_problems_pkey`
- Local-only `public.coding_problems_slug_key`
- Local-only `public.coding_problems_status_difficulty_idx`
- Local-only `public.coding_submissions_pkey`
- Local-only `public.coding_submissions_student_created_idx`
- Local-only `public.coding_test_cases_pkey`
- Local-only `public.document_chunks_english_search_idx`
- Local-only `public.profiles_institution_employee_id_unique`
- Local-only `public.profiles_institution_roll_number_unique`
- Local-only `public.secure_assignment_history_cursor`
- Local-only `public.secure_assignment_owner_number_idx`
- Different definition `public.document_chunks_embedding_idx`
- Different definition `public.notifications_event_dedupe_idx`
