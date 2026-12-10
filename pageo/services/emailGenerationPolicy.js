function isFirstEmail(properties = {}) {
  const sourceContactId = String(properties.source_contact_id || "").trim();
  const sourceDetail = String(properties.hs_object_source_detail_1 || "").trim().toLowerCase();

  if (sourceContactId && sourceDetail === "email") {
    return false;
  }

  const firstEmailSent = String(properties.first_email_sent || "").trim().toLowerCase();

  return !["yes", "done"].includes(firstEmailSent);
}

function hasEmailContent(email) {
  if (typeof email?.subject !== "string" || !email.subject.trim()) return false;
  if (typeof email?.body !== "string") return false;
  return Boolean(email.body
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;|&#x0*a0;/gi, " ")
    .trim());
}

async function generateCompleteEmail(generate, contact, options = {}) {
  const firstEmail = isFirstEmail(contact.properties || contact);
  for (let attempt = 0; attempt < 2; attempt++) {
    const email = await generate(contact, { ...options, retryIncompleteEmail: attempt > 0 });
    if (hasEmailContent(email)) {
      return {
        ...email,
        shouldContact: firstEmail ? true : (email.shouldContact ?? true)
      };
    }
  }
  throw new Error("Email generation returned an empty subject or body after retry; no draft was created");
}

module.exports = { isFirstEmail, hasEmailContent, generateCompleteEmail };
