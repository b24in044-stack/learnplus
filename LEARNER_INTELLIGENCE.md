# Learner Intelligence

The Learning Agent workspace displays AI-generated practice separately from institutional marks. Student Modeling, Knowledge Tracing and Learning Analytics use committed, eligible question evidence. Recommendation and Explainability use the corresponding authorized analysis revision.

## Calculations

- Accuracy is correct answers divided by all eligible questions. Unanswered questions count toward the denominator and have their own count. Attempted means answered.
- Weighted marks are summed before computing a marks percentage. Assignment score statistics describe the per-assignment marks percentages. The population standard deviation is available for two or more assignments.
- Each traced concept uses the key (student, course, subject, topic). Starting with alpha = beta = 2, add the question weight to alpha for a correct answer or to beta for an incorrect answer. The displayed estimate is 100 × alpha / (alpha + beta), rounded to two decimal places. Easy, Medium and Hard weights are 1, 1.25 and 1.5. Blanks leave both parameters unchanged.
- Default cutoffs are 40, 70 and 90 percent. Set TRACING_THRESHOLDS as a JSON array of three ordered integers to change them locally. Mastered also requires at least three answered questions across two assignments. An observed topic with zero answers is Not Started.
- Mastery history records previous and resulting estimates in completion order. The heuristic weights need calibration before use in high-stakes decisions. The estimate differs from raw practice accuracy. Different generated questions can use the same option letters for unrelated errors. A repeated selection therefore cannot identify a shared misconception.
- Student Modeling trends compare matching course, topic, difficulty and marks strata with sufficient support. The planner prioritizes recurring difficulty, declining estimates, insufficient evidence, further practice and maintenance. Rule-based explanations cite question evidence and observed counts. Study durations estimate the suggested activity.

The dashboard distinguishes insufficient support from low observed performance. Institutional marks, time spent studying and class rank are outside these calculations.

## Dashboard metrics and chart sources

Assignment lines use accuracy by assignment number and expose date, marks and accuracy. Subject bars use question-weighted aggregates. Topic bars show descriptive Student Modeling classifications and evidence counts. Individual topic bars derive counts and difficulties from the selected assignment. The mastery donut uses authorized curriculum and persisted tracing classifications. The mastery history chart plots persisted previous and current estimates with assignment and question evidence counts. Chart focus and pointer interactions reveal the related values. Large line series render in pages of 30 points.

