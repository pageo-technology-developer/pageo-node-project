-- Separate draft vs sent Outlook web links on each message.
-- draft_web_link: Outlook draft open link created at draft time
-- sent_web_link: Outlook Sent Items link for the actual sent message

ALTER TABLE avr_email_messages
  ADD COLUMN draft_web_link TEXT NULL AFTER web_link,
  ADD COLUMN sent_web_link TEXT NULL AFTER draft_web_link;
