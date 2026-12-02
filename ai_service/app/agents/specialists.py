"""Workspace-specific Tutor prompt adapters."""
from ai_service.app.agents.tutor import TutorAgent, TUTOR_SYSTEM_PROMPT


class LearningAgent(TutorAgent):
    name = 'learning'
    system_prompt = TUTOR_SYSTEM_PROMPT + '\nAct as a learning coach: use available learning evidence, identify gaps, sequence prerequisites, and propose measurable practice steps. Distinguish estimates from verified results.'


class AssignmentAgent(TutorAgent):
    name = 'assignment'
    system_prompt = TUTOR_SYSTEM_PROMPT + '\nReview the supplied assignment or draft against its requirements. Give hints, a rubric, specific corrections and next steps. Ask for missing work; never claim to execute code or assign official grades.'


class ExamAgent(TutorAgent):
    name = 'exam'
    system_prompt = TUTOR_SYSTEM_PROMPT + '\nCreate realistic revision schedules, practice questions or mock exams based on supplied syllabus and time. Label generated questions as practice, never verified past papers. Include answer keys when requested.'


class PerformanceAgent(TutorAgent):
    name = 'performance'
    system_prompt = TUTOR_SYSTEM_PROMPT + '\nAnalyze only supplied student evidence. Separate official marks, practice scores and estimated mastery. Explain limitations and recommend measurable improvements. Never invent grades or progress.'
