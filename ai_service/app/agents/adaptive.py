"""Evidence-based handoffs, computed from existing student-owned practice records."""
import math


def adaptive_plan(analytics):
    concepts = []
    for item in analytics.get('estimatedConceptMastery', []):
        score = item.get('mastery')
        if (isinstance(score, (int, float)) and math.isfinite(score)
                and 0 <= score < 60 and item.get('evidenceCount', 0) > 0):
            concepts.append(item)
    concepts.sort(key=lambda item: item['mastery'])
    focus = [{'topic': str(item.get('concept', ''))[:100],
              'mastery': item['mastery'], 'responses': item['evidenceCount'],
              'courseId': item.get('courseId')} for item in concepts[:3]]
    return {'focus': focus, 'estimated': True,
            'next': 'tutor' if focus else 'exam',
            'sequence': ['learning', 'tutor', 'assignment', 'exam', 'performance'],
            'instruction': ('Revise weakest evidenced concepts, practice, then submit a graded practice assessment.'
                            if focus else 'No weak concept established; offer diagnostic practice, not a claim of mastery.'),
            'practiceScores': analytics.get('aiPractice', {}).get('scores', [])[-3:]}
