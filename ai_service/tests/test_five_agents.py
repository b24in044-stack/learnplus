from types import SimpleNamespace
import pytest
from ai_service.app.agents.tutor import TutorAgent
from ai_service.app.agents.specialists import LearningAgent, AssignmentAgent, ExamAgent, PerformanceAgent
from ai_service.app.config import Settings
from ai_service.app.coordinator import Coordinator
from ai_service.app.providers.base import Generation

class Provider:
    name = 'fake'
    async def generate(self, messages, max_tokens):
        self.messages = messages
        return Generation('Test response', 10, 5, 'fake-model')

class Analytics:
    async def analyze(self, course_id):
        assert course_id == 'course-1'
        return {'verifiedAcademicMarks': [{'score': 42}], 'aiPractice': {'attemptCount': 2}}

class Recommendations:
    async def recommend(self, course_id):
        return {'recommendations': [{'topic': 'Arrays'}]}


class Modeling:
    async def build_profile(self, course_id, *, persist):
        assert persist is False
        return {'enrolledCourses': [], 'learningActivityCount': 3}


class Explainability:
    async def explain(self, output, evidence):
        assert all(value is None for value in output.values())
        return {'evidence': evidence, 'provenance': {}}


def services_for(analytics):
    return SimpleNamespace(
        learning_analytics=analytics, recommendation=Recommendations(),
        student_modeling=Modeling(), explainability=Explainability(),
    )

@pytest.mark.asyncio
@pytest.mark.parametrize('message,expected', [('/tutor Explain arrays', 'tutor'), ('/learning Plan my studies', 'learning'), ('Review my assignment', 'assignment'), ('Generate a quiz with five questions', 'exam'), ('Show my learning progress report', 'performance'), ('/assignment Prepare exam homework', 'assignment')])
async def test_routes_and_calls_provider(message, expected):
    provider = Provider()
    settings = Settings(_env_file=None)
    specialists = {cls.name: cls(provider, settings) for cls in (LearningAgent, AssignmentAgent, ExamAgent, PerformanceAgent)}
    services = services_for(Analytics())
    result = await Coordinator(TutorAgent(provider, settings), services, specialists).handle([], message, learning_context={'courseId': 'course-1'})
    assert result.agent_id == 'tutor'
    assert result.workflow_id == {'assignment': 'assignment_generation', 'exam': 'exam_preparation'}.get(expected, expected)
    expected_agents = ['coordinator', 'learning_analytics']
    if expected in {'learning', 'exam', 'performance'}:
        expected_agents.append('recommendation')
    if expected == 'performance':
        expected_agents.extend(['student_modeling', 'explainability'])
    assert [step.agent_id for step in result.agent_steps] == [*expected_agents, 'tutor']
    assert result.content == 'Test response'
    if expected in {'learning', 'performance'}:
        assert '42' in provider.messages[-1]['content']
    if expected != 'tutor':
        assert provider.messages[0]['content'] == specialists[expected].system_prompt

@pytest.mark.asyncio
@pytest.mark.parametrize('agent_id', ['tutor','learning','assignment','exam','performance'])
async def test_all_agents_receive_updated_mastery(agent_id):
    class UpdatedAnalytics:
        score = 35
        async def analyze(self, course_id):
            return {'estimatedConceptMastery': [{'concept':'Inheritance','mastery':self.score,'evidenceCount':4}]}
    analytics = UpdatedAnalytics()
    provider = Provider()
    settings = Settings(_env_file=None)
    specialists = {cls.name: cls(provider, settings) for cls in (LearningAgent, AssignmentAgent, ExamAgent, PerformanceAgent)}
    coordinator = Coordinator(TutorAgent(provider, settings), services_for(analytics), specialists)
    await coordinator.handle([], f'/{agent_id} help')
    assert 'Inheritance' in provider.messages[-1]['content']
    assert '"next": "tutor"' in provider.messages[-1]['content']
    analytics.score = 85
    await coordinator.handle([], f'/{agent_id} help')
    assert '"focus": []' in provider.messages[-1]['content']
    assert '"next": "exam"' in provider.messages[-1]['content']
