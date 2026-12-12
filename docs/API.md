# BriefReady API Documentation

Both the Python FastAPI backend (`backend/main.py`) and the integrated Express server (`server.ts`) implement this exact HTTP JSON contract.

---

## 1. Health Check

**`GET /api/health`**

Verifies that the backend server is reachable and reports whether `GEMINI_API_KEY` is configured (without ever exposing the key value).

### Response (`200 OK`)

```json
{
  "status": "ok",
  "service": "BriefReady API",
  "runtime": "python-fastapi",
  "model": "gemini-4-hydrogen",
  "gemini_configured": true
}
```

---

## 2. Analyze Client Request

**`POST /api/analyze`**

Sends an unstructured client request to Google Gemini with strict anti-hallucination rules, enforces structured JSON output, validates every field against the schema (Pydantic in FastAPI / Zod in Node), and returns the structured brief package.

### Request Headers

```http
Content-Type: application/json
```

### Request Body

```json
{
  "request_text": "We need a modern and simple website for our dental clinic with online appointment booking and a contact form. Can we launch ASAP?"
}
```

| Field          | Type   | Constraints          | Description                               |
| -------------- | ------ | -------------------- | ----------------------------------------- |
| `request_text` | string | 3 – 20,000 characters | Raw unstructured client project request. |

### Success Response (`200 OK`)

```json
{
  "analysis": {
    "sufficient_detail": true,
    "sufficiency_note": "The request confirms a website for a dental clinic with online booking and a contact form, but leaves visual expectations, timeline, budget, and content ownership undefined.",
    "confirmed_requirements": [
      {
        "id": "conf-1",
        "category": "Feature",
        "requirement": "Include online appointment booking functionality.",
        "evidence": "We want online appointment booking"
      }
    ],
    "unclear_requirements": [
      {
        "id": "unc-1",
        "term_or_phrase": "modern and simple",
        "issue_type": "vague",
        "explanation": "Subjective design descriptors with no reference examples, brand guidelines, or layout constraints.",
        "evidence": "we need a modern and simple website"
      }
    ],
    "contradictions": [],
    "missing_decisions": [
      {
        "id": "miss-1",
        "area": "Budget",
        "description": "No budget range or spending cap is stated.",
        "why_it_matters": "Determines whether custom booking workflows or off-the-shelf integrations fit the engagement.",
        "priority": "High"
      }
    ],
    "project_brief": {
      "project_title": "Dental Clinic Website",
      "project_summary": "A website for a dental clinic featuring online appointment booking and a contact form.",
      "target_audience": "Dental clinic patients",
      "platform_and_scope": "Website (mobile support mentioned; exact page list to be confirmed)",
      "confirmed_features": [
        "Online appointment booking",
        "Contact form"
      ],
      "timeline_and_deadline": "To be confirmed",
      "budget": "To be confirmed",
      "content_and_assets": "To be confirmed",
      "responsibilities": "To be confirmed",
      "acceptance_criteria": "To be confirmed"
    },
    "deliverables_checklist": [
      {
        "id": "del-1",
        "title": "Online appointment booking flow",
        "details": "Allow clinic patients to book appointments online.",
        "evidence": "We want online appointment booking",
        "checked": false
      }
    ],
    "client_questions": [
      {
        "id": "q-1",
        "priority": "High",
        "category": "Timeline",
        "question": "What specific launch date or milestone are you targeting instead of 'ASAP'?",
        "reason": "Clarifies scheduling and resource allocation."
      }
    ]
  },
  "meta": {
    "analyzed_at": "2026-12-09T20:00:00.000Z",
    "model": "gemini-4-hydrogen",
    "character_count": 212
  }
}
```

### Error Responses

All error responses return safe messages without leaking API keys or internal stack traces.

| HTTP Status | `code`                     | Meaning                                                        |
| ----------- | -------------------------- | -------------------------------------------------------------- |
| `400` / `422` | `VALIDATION_ERROR`       | Input text is empty, too short (< 3 chars), or exceeds 20,000 chars. |
| `403`       | `API_KEY_INVALID`          | Configured `GEMINI_API_KEY` was rejected by Google Gemini API. |
| `429`       | `RATE_LIMITED`             | Gemini API rate limit or quota exceeded.                       |
| `502`       | `SCHEMA_VALIDATION_FAILED` | Upstream model response failed strict JSON/schema validation.  |
| `503`       | `API_KEY_MISSING`          | `GEMINI_API_KEY` is not set in the server environment.         |
