from ai_service.app.agents.adaptive import adaptive_plan

def test_weakest_first():
    plan = adaptive_plan({'estimatedConceptMastery': [
        {'concept':'Arrays','mastery':55,'evidenceCount':3},
        {'concept':'Loops','mastery':30,'evidenceCount':2},
        {'concept':'Trees','mastery':20,'evidenceCount':0},
        {'concept':'Lists','mastery':85,'evidenceCount':4}]})
    assert [x['topic'] for x in plan['focus']] == ['Loops','Arrays']
    assert plan['next'] == 'tutor'

def test_no_evidence():
    assert adaptive_plan({})['next'] == 'exam'
    assert adaptive_plan({})['focus'] == []
