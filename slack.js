const axios = require('axios');

async function sendSlackNotification(message) {
  try {
   
    const res = await axios.post(
      process.env.SLACK_WEBHOOK_URL,
      JSON.stringify({ text: message }), // 👈 force raw JSON
      {
        timeout: 5000,
        headers: {
          'Content-Type': 'application/json'
        }
      }
    );

    console.log('Slack success:', res.status);
       } catch (err) {
    console.error('Slack error:', err.message);

    if (err.code === 'ECONNRESET') {
      console.error('Connection reset — retrying...');
      // retry once
      await axios.post(
      process.env.SLACK_WEBHOOK_URL,
      JSON.stringify({ text: message }), // 👈 force raw JSON
      {
        timeout: 5000,
        headers: {
          'Content-Type': 'application/json'
        } 
      }
    );

    }
  }
}

module.exports = {
  sendSlackNotification,
};