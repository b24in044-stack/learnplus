from time import perf_counter
import tracemalloc

import pytest

from ai_service.app.learning_analysis import analytics, explanations, recommendations
from ai_service.app.trusted_tracing import estimate_mastery
from ai_service.tests.test_student_profile import COURSE, OTHER_COURSE, evidence, profile


def test_tracing_scopes_identical_topic_ids_and_excludes_blanks_from_estimate():
    rows = evidence(1, [True, None]) + evidence(2, [False], course=OTHER_COURSE)
    first, second = estimate_mastery(rows)["concepts"]
    assert (first["courseId"], first["estimate"], first["unanswered"]) == (str(COURSE), 60, 1)
    assert (second["courseId"], second["estimate"]) == (str(OTHER_COURSE), 40)
    assert not first["sufficient"] and first["classification"] != "MASTERED"
    assert second["difficultySignal"] == "SUSPECTED_DIFFICULTY"
    assert estimate_mastery(evidence(1, [None]))["concepts"][0]["classification"] == "NOT_STARTED"


def test_tracing_weights_difficulty_and_retains_chronological_changes():
    rows = evidence(1, [False], difficulty="Hard") + evidence(2, [False, True])
    concept, = estimate_mastery(rows[::-1])["concepts"]
    assert concept["difficultySignal"] == "RECURRING_DIFFICULTY"
    assert concept["history"][0]["estimate"] == 36.36
    assert concept["previous"] == 36.36 and concept["estimate"] == 40
    assert concept["change"] == 3.64 and concept["sufficient"]
    assert len(concept["evidenceRefs"]) == 3


def test_analytics_keeps_average_assignment_score_distinct_from_weighted_marks_and_accuracy():
    rows = evidence(1, [True], maximum=5) + evidence(2, [False, None])
    tracing = estimate_mastery(rows)
    result = analytics(rows, tracing, profile(rows))
    assert result["scoreDistribution"] == {"mean": 50, "median": 50, "min": 0, "max": 100, "populationStdDev": 50}
    assert result["performance"]["obtainedMarks"] == 5 and result["performance"]["maximumMarks"] == 7
    assert result["performance"]["accuracy"] == 33.33
    assert result["history"][0]["unanswered"] == 1
    assert analytics([], {}, {})["scoreDistribution"] is None
    assert analytics(rows[:1], {}, {})["scoreDistribution"]["populationStdDev"] is None


def test_plan_prioritizes_recurring_difficulty_and_explanations_reference_same_evidence():
    rows = evidence(1, [False, False]) + evidence(2, [False]) + evidence(3, [True], course=OTHER_COURSE)
    tracing = estimate_mastery(rows)
    model = profile(rows)
    plan = recommendations(tracing, model, analytics(rows, tracing, model))
    review, practice = plan["recommendations"]
    assert review["courseId"] == str(COURSE) and review["reason"] == "RECURRING_DIFFICULTY"
    assert practice["reason"] == "INSUFFICIENT_EVIDENCE"
    explanation, _ = explanations(plan)["explanations"]
    assert explanation["evidenceRefs"] == review["evidenceRefs"]
    assert explanation["correct"] == 0 and explanation["total"] == 3


@pytest.mark.parametrize("count", [100, 500, 1000])
def test_long_history_retains_all_assignment_metrics_and_mastery(count):
    rows = [row for i in range(1, count + 1) for row in evidence(i, [True, False, None])]
    tracemalloc.start()
    started = perf_counter()
    try:
        tracing = estimate_mastery(rows)
        result = analytics(rows, tracing, profile(rows))
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    print(f"Analytics and tracing for {count} assignments: {(perf_counter() - started) * 1000:.1f} ms, peak {peak / 1024:.0f} KiB")
    concept, = tracing["concepts"]
    assert concept["estimate"] == 50
    assert len(concept["history"]) == count
    assert len(result["history"]) == count
    assert result["performance"]["accuracy"] == 33.33
    assert result["performance"]["unanswered"] == count
