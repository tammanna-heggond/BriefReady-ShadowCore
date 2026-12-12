export interface ExampleRequest {
  id: string;
  label: string;
  scenario: string;
  text: string;
}

export const EXAMPLE_REQUESTS: ExampleRequest[] = [
  {
    id: 'vague-redesign',
    label: 'Vague Website Redesign',
    scenario: 'Contains vague terms like "modern", "simple", "fast", and "ASAP"',
    text: `Hi team, we need a modern and simple website for our dental clinic so patients can find us easily. It should look very professional, be super fast, and feel user-friendly on phones. We want online appointment booking and a contact form. Can we launch ASAP? Let us know what you think.`,
  },
  {
    id: 'missing-budget-deadline',
    label: 'Missing Budget & Deadline',
    scenario: 'Clear features listed, but missing budget, timeline, content owner, and audience details',
    text: `We are building a web portal for our regional logistics company. Dispatchers need to log in, create shipment entries with tracking IDs, update delivery status (Pending, In Transit, Delivered), and export weekly CSV reports. Customers should be able to enter a tracking ID on a public page to see their current shipment status without creating an account. It must work in desktop Chrome and mobile Safari.`,
  },
  {
    id: 'contradictory-request',
    label: 'Contradictory Scope',
    scenario: 'Contains conflicting requirements across timeline, accounts, and platform',
    text: `We want a simple one-page marketing site for our new coffee subscription box, launched in 5 days with a fixed budget of $1,500. No user accounts or login needed—keep checkout frictionless. Also, subscribers must have a personal dashboard where they log in to pause deliveries, manage saved credit cards, view past invoices, and accumulate loyalty points. Please build it as both a web app and native iOS/Android apps. Keep it ultra-minimal with just one landing page.`,
  },
  {
    id: 'detailed-spec',
    label: 'Detailed SaaS Request',
    scenario: 'Well-defined scope with concrete deliverables, budget, audience, and deadline',
    text: `Client: Northstar Property Management (residential landlords managing 5–50 units in the Midwest).
Goal: Build a web-only maintenance request tracker.
Confirmed features:
1. Tenant submission form with unit number, issue category (Plumbing, Electrical, HVAC, General), text description, and up to 3 photo uploads.
2. Manager inbox table with status filters (New, Assigned, Completed) and ability to assign a vendor name and target repair date.
3. Email notification to the tenant when status changes to Assigned or Completed.
Responsibilities: Northstar will provide brand logo, color palette, and email copy by May 4. Your team handles UI design, full-stack development, and deployment to our AWS account.
Timeline: Beta ready by June 15, final launch June 30.
Budget: $18,000 fixed.
Acceptance criteria: All 3 core workflows tested on desktop and mobile browsers with zero P1 bugs.`,
  },
  {
    id: 'almost-empty',
    label: 'Insufficient / Minimal',
    scenario: 'Very brief message with almost no concrete requirements',
    text: `Hey, we need an app for our business. Something nice and clean. Can you send a proposal?`,
  },
  {
    id: 'multi-project',
    label: 'Multi-Stream Request',
    scenario: 'Multiple separate initiatives bundled into one email',
    text: `Hi! For Q3 we have a few things we want your team to tackle together:
1. Redesign our main B2B website (currently 12 pages on Webflow) to improve lead capture with a HubSpot demo form.
2. Build an internal Chrome extension for our 15 sales reps that pulls LinkedIn profile URLs into our CRM.
3. Refresh our pitch deck template in Google Slides before our investor roadshow on September 10.
Our marketing lead Sarah will supply updated copy for the website, though the brand guidelines aren't finalized yet. Total budget across everything should stay reasonable, ideally under $25k if possible.`,
  },
];
