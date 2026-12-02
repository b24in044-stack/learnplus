from collections import Counter, defaultdict
from itertools import groupby

from ai_service.app.student_profile import references

WEIGHTS = {"Easy": 1.0, "Medium": 1.25, "Hard": 1.5}


def estimate_mastery(rows, thresholds=(40, 70, 90)):
    groups = defaultdict(list)
    for row in rows:
        if row.topic_id is not None:
            groups[(row.course_id, row.subject_id, row.topic_id)].append(row)
    concepts = []
    for (course, subject, topic), group in sorted(groups.items()):
        ordered = sorted(group, key=lambda r: (r.completed_at, r.assignment_number, r.assignment_id, r.question_id))
        alpha = beta = 2.0
        history = []
        answered = correct = incorrect = 0
        observed = set()
        incorrect_attempts = set()
        for assignment, batch in groupby(ordered, key=lambda r: r.assignment_id):
            batch = list(batch)
            previous = round(100 * alpha / (alpha + beta), 2) if answered else None
            for row in batch:
                if row.student_response is None:
                    continue
                observed.add(assignment)
                answered += 1
                if row.correct:
                    correct += 1
                    alpha += WEIGHTS[row.difficulty]
                else:
                    incorrect += 1
                    incorrect_attempts.add(assignment)
                    beta += WEIGHTS[row.difficulty]
            current = round(100 * alpha / (alpha + beta), 2) if answered else None
            history.append({"assignmentId": str(assignment), "previous": previous, "estimate": current,
                            "completedAt": batch[0].completed_at.isoformat(), "evidenceRefs": references(batch)})
        score = history[-1]["estimate"]
        previous = history[-1]["previous"]
        sufficient = answered >= 3 and len(observed) >= 2
        if score is None:
            classification = "NOT_STARTED"
        elif score < thresholds[0]:
            classification = "WEAK"
        elif score < thresholds[1]:
            classification = "DEVELOPING"
        elif score < thresholds[2] or not sufficient:
            classification = "PROFICIENT"
        else:
            classification = "MASTERED"
        # Option letters in generated questions are not comparable distractor identities.
        difficulty_signal = ("RECURRING_DIFFICULTY" if len(incorrect_attempts) >= 2 and incorrect >= 2
                             else "SUSPECTED_DIFFICULTY" if incorrect else None)
        concepts.append({
            "courseId": str(course), "subjectId": str(subject), "topicId": topic,
            "estimate": score, "previous": previous,
            "change": round(score - previous, 2) if score is not None and previous is not None else None,
            "classification": classification, "sufficient": sufficient, "evidenceCount": len(group),
            "correct": correct, "incorrect": incorrect, "unanswered": len(group) - answered,
            "difficultyCounts": dict(Counter(row.difficulty for row in group)),
            "difficultySignal": difficulty_signal, "lastAssessmentAt": ordered[-1].completed_at.isoformat(),
            "evidenceRefs": references(group), "history": history,
        })
    return {"calculationVersion": 1, "method": "weighted_beta_2_2", "concepts": concepts,
            "limitations": "Practice estimate. Difficulty weights are heuristic. Option letters cannot verify misconceptions."}
