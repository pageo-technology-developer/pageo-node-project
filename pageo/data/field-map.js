const FIELD_MAP = {

    contact: {
  
      // ── Standard HubSpot fields (names are fixed) ──────────────
      firstname:   { type: 'text',   rule: 'set_if_empty' },
      lastname:    { type: 'text',   rule: 'set_if_empty' },
      email:       { type: 'email',  rule: 'never_overwrite' },
      jobtitle:    { type: 'text',   rule: 'set_if_empty' },
      phone:       { type: 'phone',  rule: 'set_if_empty' },
      city:        { type: 'text',   rule: 'set_if_empty' },
      country:     { type: 'text',   rule: 'set_if_empty' },
      company:     { type: 'text',   rule: 'set_if_empty' },
      hs_timezone: { type: 'text',   rule: 'set_if_empty' },
      zip: { type: 'text',   rule: 'set_if_empty' },
      apollo_person_id: { type: 'text',   rule: 'set_if_empty' },
      twitterhandle: { type: 'text',   rule: 'set_if_empty' },
      // ── Custom fields — VERIFY API names before use ────────────
      fonte_di_traffico_contatti: {
        type: 'dropdown',
        rule: 'set_if_empty',
        allowed: ['HappierLeads', 'ElevenLabs', 'Email', 'Aggiunta Manuale','Woocommerce']
      },
  
      hs_lead_status: {
        type: 'dropdown',
        rule: 'upgrade_only',  // see merger.js
        allowed: ['Nuovo', 'Non qualificato', 'Aperto', 'In Corso',
                  'Trattativa Aperta', 'Tentativo di Contatto',
                  'Connesso', 'Intervallo non Valido'],
        rank: {
          'Non qualificato': 0, 'Intervallo non Valido': 0,
          'Aperto': 1, 'Nuovo': 2, 'Tentativo di Contatto': 3,
          'Connesso': 4, 'In Corso': 5, 'Trattativa Aperta': 6
        }
      },
  
      hs_language: {
        type: 'text',
        rule: 'set_if_empty',
        // Claude must output one of the Italian locale strings from Section 3.7
        note: 'Values are Italian locale strings e.g. "Inglese", "Tedesco - Germania"'
      },
      
      email_agente_assegnato_contatti: {
        type: 'text',
        rule: 'set_if_empty',
        format: 'Full Name - email@pageotech.com'
      },
  
      market_areas_contatti: {
        type: 'multiselect',
        rule: 'merge_add_only',       // never remove existing, only add
        separator: ';',
        allowed: ['Aerospace', 'Motorsport', 'Transportation', 'Manufacturing', 'Automotive']
      },
  
      services_contatti: {
        type: 'multiselect',
        rule: 'merge_add_only',       
        separator: ';',
        allowed: ['Acoustics', 'Data Acquisition', 'Design', 'Engineering',
                  'Industry 4.0', 'Mechanical Design', 'NVH', 'Vehicle Dynamics']
      },
  
      prodotti_contatti: {
        type: 'multiselect',
        rule: 'merge_add_only',
        separator: ';',
      
      },
  
      url_visitati_contatto: {
        type: 'text',
        rule: 'append_only',  // append new URLs, never replace
        note: 'Free text — append new lines, never replace content'
      },
      hs_object_source_detail_1: {
        type: 'text',
        rule: 'set_if_empty',
      },
      contact_hubspot_type: {
        type: 'text',
        rule: 'set_if_empty', 
      },
      first_email_sent_at:{
         type: 'text',
        rule: 'set_if_empty',
      },
      first_email_sent: {
        type: 'text',
        rule: 'set_if_empty',
        note: 'yes after first outreach email is sent (not on draft generation)'
      },

      lead_review_status: {
        type: 'dropdown',
        rule: 'always_update',
        allowed: [
          'PENDING_REVIEW',
          'APPROVED',
          'DRAFT_GENERATED',
          'SENT',
          'REQUIRES_CORRECTION'
        ],
        note: 'Lead review workflow state for Mario UI'
      },

      pageo_agent_manual: {
        type: 'text',
        rule: 'always_update',
        format: 'Full Name - email@pageotech.com',
        note: 'Manual agent override from Lead Review UI'
      },

      pageo_language_manual: {
        type: 'text',
        rule: 'always_update',
        note: 'Manual language override from Lead Review UI'
      },
      last_email_sent_at: {
        type: 'date',
        rule: 'always_update',
        note: 'Updated on every successful outbound send — used for follow-up cadence'
      },
      last_email_subject: {
        type: 'text',
        rule: 'always_update'
      },
      last_email_message_id: {
        type: 'text',
        rule: 'always_update',
        note: 'Graph / internet message id of last sent email'
      },
      last_email_web_link: {
        type: 'url',
        rule: 'always_update',
        note: 'Outlook web link of last sent email'
      },
      last_email_thread_id: {
        type: 'text',
        rule: 'always_update',
        note: 'Internal PAGEO thread id for continuity'
      },
      email_sequence_step: {
        type: 'number',
        rule: 'always_update',
        note: 'Increments on each outbound send (1 = first outreach)'
      },
      next_email_due_at: {
        type: 'date',
        rule: 'always_update',
        note: 'Suggested follow-up date (default +EMAIL_FOLLOW_UP_DAYS, usually 7). Cleared when contact is marked not interested via Reply Review.'
      },
      // Courtesy thank-you path (shouldContact=false): contacted + nurture for news/updates
      news_updates_eligible_contatti: {
        type: 'boolean',
        rule: 'set_on_thank_you',
        note: 'true when lead is not sales-pursued but should receive periodic news/updates emails'
      },
      news_updates_contacted_at: {
        type: 'date',
        rule: 'set_on_thank_you',
        note: 'ISO timestamp of the thank-you / soft-contact outreach'
      },
      enrichment_score:{
         type: 'text',
        rule: 'set_if_empty',
      },
      source_thread_id:{
         type: 'text'
      
      },
       source_contact_id:{
         type: 'text'
      
      },
      associatedcompanyid:{
         type: 'text',
      }
      // Reply Review "not interested" reuses hs_lead_status (UNQUALIFIED / BAD_TIMING)
      // and clears next_email_due_at — no separate unsubscribe property.
    },
  
    company: {
  
      // ── Standard HubSpot fields ────────────────────────────────
      name:    { type: 'text', rule: 'set_if_empty' },
      website: { type: 'url',  rule: 'set_if_empty' },
      city:    { type: 'text', rule: 'set_if_empty' },
      country: { type: 'text', rule: 'set_if_empty' },
      phone:   { type: 'text', rule: 'set_if_empty' },
      twitterbio:   { type: 'text', rule: 'set_if_empty' },
      facebook_company_page: { type: 'text', rule: 'set_if_empty' },
      apollo_organisation_id: { type: 'text',   rule: 'set_if_empty' },
      industry: {
        type: 'dropdown',
        rule: 'always_update',  // existing values are wrong (media, software) — always correct
        note: 'Map to HubSpot standard industry list. For PAGEO customers, likely: Automotive, Aerospace/Defense, Industrial Automation, Research, Higher Education'
      },
  
      typo: {
        type: 'dropdown',
        rule: 'set_if_empty_or_altro',
        allowed: ['Prospect', 'Altro', 'Partner', 'Rivenditore', 'Vendor'],
        logic: 'lead_score >= 40 → Prospect, else → Altro'
      },
  
      // ── Custom fields — VERIFY API names before use ────────────
      market_areas: {
        type: 'multiselect',
        rule: 'merge_add_only',
        separator: ';',
        allowed: ['Aerospace', 'Motorsport', 'Transportation', 'Manufacturing', 'Automotive']
      },
  
      services: {
        type: 'multiselect',
        rule: 'merge_add_only',
        separator: ';',
        allowed: ['Acoustics', 'Data Acquisition', 'Design', 'Engineering',
                  'Industry 4.0', 'Mechanical Design', 'NVH', 'Vehicle Dynamics']
      },
  
      marchi_di_interesse_aziende: {
        type: 'multiselect',
        rule: 'merge_add_only',
        separator: ';',
        // Same allowed list as contact products
      },
  
      parole: {
        type: 'multiselect',
        rule: 'merge_add_only',
        separator: ';',
        note: 'Use existing HubSpot keyword taxonomy. Claude maps company profile to relevant tags.'
      },
      fonte_di_traffico_aziende: {
        type: 'dropdown',
        rule: 'set_if_empty',
        allowed: ['HappierLeads', 'ElevenLabs', 'Email', 'Aggiunta Manuale']
      },


    }
  };
  
  module.exports = { FIELD_MAP };