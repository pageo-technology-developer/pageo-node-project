# PAGEO Automated Email Outreach — Client Guide

This document explains how PAGEO finds leads, prepares them in HubSpot, creates the first sales email, waits for replies, and continues the conversation — including the documents and language features built into the system.

---

## 1. Big picture (end-to-end)

```
HubSpot contacts
      │
      ▼
① Backfill / enrichment
      │  (markets, language, agent, score)
      ▼
② First email draft created in Outlook
      │  (assigned sales engineer’s mailbox)
      ▼
③ Agent reviews & sends
      │
      ▼
④ Customer receives email (+ datasheet / presentation if applicable)
      │
      ▼
⑤ System watches for replies (all agent mailboxes)
      │
      ▼
⑥ AI prepares next reply draft in the same thread
      │
      ▼
⑦ Agent reviews & sends again → wait for next reply …
```

**Human control:** The system prepares Outlook drafts. A PAGEO sales engineer always reviews and sends. Emails are not auto-sent without review.

---

## 2. Stage ① — Backfill (prepare the lead)

### Purpose
Fill missing CRM information so PAGEO knows **who** the lead is, **what** they care about, **which language** to use, and **which sales engineer** owns the conversation.

### Who is selected
Contacts in HubSpot that still need enrichment, typically where:

- Market areas are missing, and  
- Backfill has not been marked complete yet  

(Processed newest first.)

### What the system does
1. Loads the contact and related company from HubSpot.
2. Runs the AI enrichment pipeline using **existing CRM data** (no extra external enrichment cost during backfill).
3. Writes results back to HubSpot, for example:
   - Market areas, services, products of interest  
   - Preferred language (`hs_language`)  
   - Lead score  
   - Assigned sales engineer (`email_agente_assegnato_contatti`)  
   - Backfill status = complete  
   - Internal note for the team  

### How the sales engineer is chosen
The system assigns an agent in the format:

> **Full Name - email@pageotech.com**

Priority:

1. Country / region of the contact  
2. Otherwise language preference  
3. Otherwise a default PAGEO agent  

The agent field is only set if it is still empty (existing assignments are respected).

### When the first email is triggered after backfill
A first outreach draft is started only when **all** of these are true:

| Condition | Requirement |
|-----------|-------------|
| Lead score | Score ≥ 60 |
| Assigned agent | Agent email is set |
| Lead source | Source is Happierleads |
| Language | Preferred language is set |

If any condition fails, enrichment still completes — but no first email draft is created yet.

---

## 3. Stage ② — First email draft

### Purpose
Create a personalized first outreach email in the **assigned agent’s Outlook mailbox**, ready for human review.

### What the system does
1. Loads the contact from HubSpot (products viewed, language, score, agent, company).
2. Generates a personalized email with AI using:
   - CRM / company context  
   - Matching WordPress products  
   - Assigned agent’s name, role, and signature  
   - Contact language  
3. Resolves the correct **sender mailbox** from the assigned agent field (extracts the email from `Name - email@…`).
4. Decides content type based on score / qualification:
   - **Score ≥ 60:** full product outreach (with attachments when useful)  
   - **Lower / not a fit:** polite thank-you only (no sales attachments), and the contact can be flagged for news/updates later  
5. Creates an **Outlook draft** (not sent yet).
6. Saves an internal conversation thread so later replies stay connected.

### Attachments (when product outreach applies)
Up to **2 documents**, chosen by priority:

1. **Product Datasheet (PDF)** — preferred when a specific product is identified  
2. **Presentation (PowerPoint)** — company or product presentation when relevant  

Documents are generated in the **customer’s language**.

### Datasheet sections (localized headings)
Section titles appear in the customer language, including:

- **Applications**  
- **Technical Specifications**  
- **Business Benefits**  
- **Complementary Products** (related / complementary items )  
- **Next Steps**  

Product applications text for the main product (`primaryProductSlug`) is also translated into the customer language. Technical specification values stay as product/source data.

### What the agent sees
- A draft in their Outlook mailbox (with open link when available)  
- Thread listed in PAGEO’s email review UI under their name / company / contact  

### What the customer sees
Nothing yet — until the agent sends.

---

## 4. Stage ③ — Agent reviews and sends the first email

### Purpose
Keep quality and brand control with a human before anything goes to the customer.

### Steps for the agent
1. Open the draft in Outlook or in the PAGEO email UI.  
2. Edit wording if needed.  
3. Approve / send via the system (`Send` on the thread).  

### What happens on send
- Outlook sends from the **assigned agent mailbox**.  
- The email is logged on the HubSpot contact timeline.  
- Thread status becomes **Waiting for reply**.  
- (Optional) The system learns from meaningful edits the agent made, to improve future drafts — without blocking the send.

### What the customer sees
The personalized email from their PAGEO sales engineer, with datasheet / presentation attached when included.

---

## 5. Stage ④ — Waiting for the customer reply

### Purpose
Detect when the customer answers, without relying on a single shared mailbox.

### How reply detection works
- A background poller runs on a schedule (typically every few minutes).  
- It checks **multiple Outlook mailboxes**:
  - Any configured default mailbox, **and**  
  - Every agent mailbox that has an open tracked conversation  
- Only emails that belong to a known PAGEO conversation thread are processed.

### When a reply arrives
1. The reply is stored against the same conversation thread.  
2. Thread status becomes **Replied**.  
3. Conversation memory is updated (summary, open questions, next action).  
4. The reply is logged as an email engagement on HubSpot.  
5. The thread appears in **Action required** for the team.

### What the agent sees
- Customer reply in Outlook (same conversation)  
- Thread flagged as needing a follow-up draft  

---

## 6. Stage ⑤ — Next email draft (after reply)

### Purpose
Continue the **same email thread** with a smart, context-aware reply draft.

### Steps
1. Agent (or UI) requests **Generate draft** on that thread.  
2. The system finds the customer’s latest reply as the parent message.  
3. AI writes a follow-up using this priority of context:
   1. Latest customer email  
   2. Thread memory (what was already discussed / promised)  
   3. Recent messages in the thread  
   4. Writing preferences learned from previous agent edits  
   5. Company / CRM context  
   6. Product catalog  
4. A **reply draft** is created in Outlook on the **same conversation** (not a new thread).  
5. Sender stays the thread’s assigned agent mailbox (so replies don’t split).

### What the agent sees
A reply draft under the original Outlook conversation, ready to review.

### What the customer sees
Nothing until the agent sends.

---

## 7. Stage ⑥ — Send follow-up and continue

Same send process as the first email:

1. Agent reviews / edits.  
2. Send from assigned mailbox.  
3. HubSpot timeline updated.  
4. Status returns to **Waiting for reply**.  

The cycle repeats: poll → reply → next draft → send.

---

## 8. Status meanings (simple)

| Status | Meaning |
|--------|---------|
| **Draft** | Outlook draft ready for agent review |
| **Waiting for reply** | Email was sent; waiting on the customer |
| **Replied** | Customer replied; next draft should be prepared |

---

## 9. Roles at a glance

| Role | Responsibility |
|------|----------------|
| **System** | Enrich leads, draft emails/docs, detect replies, keep threads together |
| **Sales engineer** | Review, edit, and send every outbound email |
| **Customer** | Receives professional, localized outreach and replies in the same thread |
| **HubSpot** | Source of truth for contact data, assignment, score, and activity history |
| **Outlook** | Where drafts live and emails are actually |

---

## 11. Typical happy path (example)

1. A Happierleads contact enters HubSpot.  
2. Backfill enriches markets, language (e.g. Italian), and assigns the Italian-market engineer.  
3. Score is 72 → system creates a first outreach draft with an Italian datasheet.  
4. Engineer reviews, small edits, sends from their mailbox.  
5. Customer replies asking about mounting options.  
6. Poller finds the reply in that engineer’s inbox and marks the thread.  
7. Engineer clicks **Generate draft** → AI prepares a threaded reply using the customer’s question.  
8. Engineer sends → conversation continues.

---

## 12. What this achieves for PAGEO

- Faster, consistent first outreach for qualified leads  
- Correct local language and local sales owner from day one  
- Professional attachments that match the product and language  
- No lost replies across many agent mailboxes  
- Human quality control on every outbound message  
- Continuity: follow-ups stay in one email thread the customer already knows  

---

*Document version: August 2026 — describes the implemented PAGEO email outreach flow (backfill → first draft → send → reply poll → next draft → send).*
