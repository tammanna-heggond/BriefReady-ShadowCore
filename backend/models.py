"""
Pydantic v2 request and response models for the BriefReady FastAPI backend.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator


class AnalyzeRequest(BaseModel):
    request_text: str = Field(
        ...,
        min_length=3,
        max_length=20000,
        description="Unstructured client project request text.",
    )

    @field_validator("request_text")
    @classmethod
    def strip_and_validate(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 3:
            raise ValueError("Please paste a client project request (at least 3 characters).")
        return cleaned


class ConfirmedRequirement(BaseModel):
    id: str = Field(default="")
    category: str = Field(..., min_length=1)
    requirement: str = Field(..., min_length=1)
    evidence: str = Field(..., min_length=1)


class UnclearRequirement(BaseModel):
    id: str = Field(default="")
    term_or_phrase: str = Field(..., min_length=1)
    issue_type: Literal["vague", "ambiguous", "contradictory", "needs_clarification"]
    explanation: str = Field(..., min_length=1)
    evidence: str = Field(..., min_length=1)


class ContradictionItem(BaseModel):
    id: str = Field(default="")
    description: str = Field(..., min_length=1)
    evidence_a: str = Field(..., min_length=1)
    evidence_b: str = Field(..., min_length=1)


class MissingDecision(BaseModel):
    id: str = Field(default="")
    area: str = Field(..., min_length=1)
    description: str = Field(..., min_length=1)
    why_it_matters: str = Field(..., min_length=1)
    priority: Literal["High", "Medium", "Low"]


class ProjectBrief(BaseModel):
    project_title: str = Field(..., min_length=1)
    project_summary: str = Field(..., min_length=1)
    target_audience: str = Field(..., min_length=1)
    platform_and_scope: str = Field(..., min_length=1)
    confirmed_features: list[str] = Field(default_factory=list)
    timeline_and_deadline: str = Field(..., min_length=1)
    budget: str = Field(..., min_length=1)
    content_and_assets: str = Field(..., min_length=1)
    responsibilities: str = Field(..., min_length=1)
    acceptance_criteria: str = Field(..., min_length=1)


class DeliverableItem(BaseModel):
    id: str = Field(default="")
    title: str = Field(..., min_length=1)
    details: str = Field(default="")
    evidence: str = Field(..., min_length=1)
    checked: bool = Field(default=False)


class ClientQuestion(BaseModel):
    id: str = Field(default="")
    priority: Literal["High", "Medium", "Low"]
    category: str = Field(..., min_length=1)
    question: str = Field(..., min_length=1)
    reason: str = Field(default="")


class AnalysisResult(BaseModel):
    sufficient_detail: bool
    sufficiency_note: str = Field(..., min_length=1)
    confirmed_requirements: list[ConfirmedRequirement] = Field(default_factory=list)
    unclear_requirements: list[UnclearRequirement] = Field(default_factory=list)
    contradictions: list[ContradictionItem] = Field(default_factory=list)
    missing_decisions: list[MissingDecision] = Field(default_factory=list)
    project_brief: ProjectBrief
    deliverables_checklist: list[DeliverableItem] = Field(default_factory=list)
    client_questions: list[ClientQuestion] = Field(default_factory=list)


class AnalysisMeta(BaseModel):
    analyzed_at: str
    model: str
    character_count: int


class AnalyzeResponse(BaseModel):
    analysis: AnalysisResult
    meta: AnalysisMeta


class HealthResponse(BaseModel):
    status: Literal["ok"]
    service: str
    runtime: str
    model: str
    gemini_configured: bool
    model_warning: str | None = None


class ErrorResponse(BaseModel):
    error: str
    code: str
