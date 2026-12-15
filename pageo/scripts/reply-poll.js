const path = require("path");
require("dotenv").config({  path: "/home/u4-xdegmmso7snz/www/mariog133.sg-host.com/pageo.env"});

const { runReplyPoll } = require("../services/graphWebhookService");

const mailbox = process.argv[2] || undefined;

runReplyPoll(mailbox)
  .then((summary) => {
    console.log("[reply-poll] complete", JSON.stringify(summary));
    process.exit(0);
  })
  .catch((err) => {
    console.error("[reply-poll] failed:", err?.message || err);
    process.exit(1);
  });
