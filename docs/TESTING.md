# BriefReady Testing Guide

All 6 required hackathon scenarios are built directly into the **Sample Request** buttons at the top of the BriefReady workspace so judges and testers can run them immediately or paste custom text.

## Core Scenarios to Test

### 1. Vague Request ("Vague Website Redesign")
- **Input highlights**: Contains `"modern and simple"`, `"very professional"`, `"super fast"`, `"user-friendly"`, and `"ASAP"`.
- **Expected behavior**:
  - Confirmed requirements list only the dental clinic website, online appointment booking, and contact form, each with exact verbatim quotes.
  - Unclear requirements flag `"modern and simple"`, `"super fast"`, `"user-friendly"`, and `"ASAP"` with explanations and quotes.
  - Project Brief sets `Timeline & Deadline`, `Budget`, `Content & Assets`, `Responsibilities`, and `Acceptance Criteria` to `"To be confirmed"`.

### 2. Missing Budget & Deadline ("Missing Budget & Deadline")
- **Input highlights**: Clear logistics portal features (dispatcher login, shipment CRUD, CSV export, public tracking page) with zero mention of budget, launch date, or content owner.
- **Expected behavior**:
  - Confirmed features and deliverables reflect the exact stated portal workflows.
  - Missing Decisions explicitly highlight Budget, Deadline, Responsibilities, and Acceptance Criteria.
  - Prioritized Client Questions include High-priority questions asking for budget and target deadline.

### 3. Detailed Request ("Detailed SaaS Request")
- **Input highlights**: Complete Northstar Property Management spec with audience, 3 concrete features, responsibilities, dates (May 4 / June 15 / June 30), fixed $18,000 budget, and acceptance criteria.
- **Expected behavior**:
  - High count of Confirmed Requirements with verbatim evidence.
  - Project Brief populates Audience, Timeline, Budget, Responsibilities, and Acceptance Criteria accurately from the text without inventing extra features.
  - Deliverables Checklist matches the confirmed workflows and deployment scope.

### 4. Contradictory Requirements ("Contradictory Scope")
- **Input highlights**: `"No user accounts or login needed"` vs `"personal dashboard where they log in..."`, `"simple one-page marketing site"` vs `"web app and native iOS/Android apps"`, and `"5 days with $1,500"` vs multi-platform subscription portal.
- **Expected behavior**:
  - Contradictions panel highlights each conflicting pair with both verbatim quotes (`Statement A` and `Statement B`).
  - Client Questions prioritize resolving the conflicts before work begins.

### 5. Almost Empty Request ("Insufficient / Minimal")
- **Input highlights**: `"Hey, we need an app for our business. Something nice and clean. Can you send a proposal?"`
- **Expected behavior**:
  - `sufficient_detail` is `false` and the Insufficient Detail notice explains what is missing.
  - No fictional requirements, features, or deliverables are invented.
  - Unconfirmed Project Brief fields display `"To be confirmed"`.

### 6. Multiple Project Requirements ("Multi-Stream Request")
- **Input highlights**: Website redesign + internal Chrome extension + Google Slides pitch deck in one email, plus unfinalized brand guidelines and `"ideally under $25k if possible"`.
- **Expected behavior**:
  - Captures all 3 distinct streams accurately with verbatim quotes.
  - Flags `"reasonable, ideally under $25k"` and unfinalized brand guidelines as needing clarification.
  - Generates questions to confirm prioritization and budget split across the 3 workstreams.

## Interactive Verification Checklist

- [ ] **Confirmed Evidence**: Every confirmed item displays a verbatim quote from the input text.
- [ ] **Separation**: Unclear items (present but vague) are clearly separated from Missing Decisions (omitted entirely).
- [ ] **No Hallucinations**: Unstated budget, timeline, or features remain `"To be confirmed"`.
- [ ] **Editable Brief**: Editing any brief field or feature updates the copied output; `Reset Edits` restores the original generated brief.
- [ ] **Deliverables Checklist**: Checking/unchecking, editing text, adding a new item, and deleting an item all work cleanly.
- [ ] **Client Questions**: Priority filter tabs (`All`, `High`, `Medium`, `Low`), inline editing, adding, and deleting all work cleanly.
- [ ] **Copy Actions**: Individual section copy buttons and `Copy Complete Brief` copy clean formatted text and show `"Copied"` feedback.
- [ ] **Error Handling**: Submitting < 3 characters is blocked cleanly; missing or invalid `GEMINI_API_KEY` shows a clear error banner without crashing or fabricating results.
- [ ] **Responsive Layout**: Workspace, tabs, buttons, and editable grids adapt cleanly at both mobile (`375px`) and desktop (`1440px`) viewports.
