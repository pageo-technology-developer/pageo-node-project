const path = require("path");
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
const axios = require("axios");

const { deleteDraftMessage } = require("../services/graphService");
const HS_BASE = "https://api.hubapi.com";
 var token =  process.env.HUBSPOT_ACCESS_TOKEN;
  if (!token) throw new Error('HUBSPOT_ACCESS_TOKEN is missing from .env');

const HS_HEADERS = {
  Authorization: `Bearer ${token}`,
  "Content-Type": "application/json",
};

/* 
SELECT
    t.hubspot_contact_id AS contact_id,
    COALESCE(m.hubspot_engagement_id, t.hubspot_engagement_id) AS engagement_id,
    t.assigned_agent,
    m.graph_message_id
FROM avr_email_threads t
LEFT JOIN avr_email_messages m
    ON m.thread_id = t.id
WHERE t.contact_email in ('dipankar.sarkar@shrachi.com','satheesh@sankar.com','dineshk@gail.co.in','sb@uceindia.com','srivatsa@rapido.bike')
ORDER BY m.created_datetime DESC
LIMIT 1;

//,'birac@umich.edu','jshea@mte85.com','zigang@pingspace.co','mehedi@witlingo.com'
//al.su@primax.com.tw,shubham@whatsdown.in ,

//'dipankar.sarkar@shrachi.com','satheesh@sankar.com','dineshk@gail.co.in','sb@uceindia.com','srivatsa@rapido.bike'
//
*/

// const contactEngagementMap = {  
//    "795524354266": {
//     engagement_id: "432491037901",
//     assigned_agent: "devika.iyer@pageotech.com",
//     graph_message_id: "AAMkADhhNjk0MDg1LTJkZjctNDljNy1iYTA1LTA1MzM3MTFkZGQ2NABGAAAAAAA7MAIXlXM1Sqw0dX46KplYBwAdvUxg0eUdRJqMBdAP4cOAAAAAAAEPAAAdvUxg0eUdRJqMBdAP4cOAAAAs3C9WAAA="
//   },
//   "805660984536": {
//     engagement_id: "434838054096",
//     assigned_agent: "kinga.wisniewska@pageotech.com",
//     graph_message_id: "AAMkAGViMDJhMjkyLWU2MjItNDI3My1iNTY4LTZkNmNmNjUyMGVkNABGAAAAAADW5vmnyUPNTJddEOGpAeiTBwBE9Y5xK-ONRKTWUXKgbHOlAAAAAAEPAABE9Y5xK-ONRKTWUXKgbHOlAAAluWq4AAA="
//   },
//   "846085681399": {
//     engagement_id: "443811498179",
//     assigned_agent: "diogo.silva@pageotech.com",
//     graph_message_id: "AAMkADM0ZWY0MGQ3LThkZDItNDkyMS05OGFjLThkZjM1ZmM2YWYwZQBGAAAAAADN-udkTyZWRqQb5aj1ItBzBwB1w__OMGvHSK_cnTyNeXG9AAAAAAEPAAB1w__OMGvHSK_cnTyNeXG9AAAlt1yZAAA="
//   },
//   "860102583540": {
//     engagement_id: "446179626227",
//     assigned_agent: "alistair.vance@pageotech.com",
//     graph_message_id: "AAMkADk5M2Y4OWIwLTg0NjktNDZkNy1hNTE0LTk4YjQyYWU4Y2Q4YwBGAAAAAAAPFkMqIy65S6_vshadVgViBwC47lC7OimLTpfHkkfg50L2AAAAAAEPAAC47lC7OimLTpfHkkfg50L2AAAs0pMoAAA="
//   },
//   "855708584133": {
//     engagement_id: "445514185933",
//     assigned_agent: "devika.iyer@pageotech.com",
//     graph_message_id: "AAMkADhhNjk0MDg1LTJkZjctNDljNy1iYTA1LTA1MzM3MTFkZGQ2NABGAAAAAAA7MAIXlXM1Sqw0dX46KplYBwAdvUxg0eUdRJqMBdAP4cOAAAAAAAEPAAAdvUxg0eUdRJqMBdAP4cOAAAAs3C7VAAA="
//   },
//   "790803748055": {
//     engagement_id: "431921483963",
//     assigned_agent: "devika.iyer@pageotech.com",
//     graph_message_id: "AAMkADhhNjk0MDg1LTJkZjctNDljNy1iYTA1LTA1MzM3MTFkZGQ2NABGAAAAAAA7MAIXlXM1Sqw0dX46KplYBwAdvUxg0eUdRJqMBdAP4cOAAAAAAAEPAAAdvUxg0eUdRJqMBdAP4cOAAAAs3C9lAAA="
//   },
//   "818224741571": {
//     engagement_id: "436825567466",
//     assigned_agent: "harper.davis@pageotech.com",
//     graph_message_id: "AAMkADk2Mjc1ZGVjLTY5YzgtNDBlNC1hMThmLTk0OTAyYjY4MzljMgBGAAAAAABBVGbDfNgSTpH4kdtZINWmBwBQY4OLH_EHSZXoPCKyVvvPAAAAAAEPAABQY4OLH_EHSZXoPCKyVvvPAAAr8obOAAA="
//   },
//   "837877606635": {
//     engagement_id: "441944740058",
//     assigned_agent: "harper.davis@pageotech.com",
//     graph_message_id: "AAMkADk2Mjc1ZGVjLTY5YzgtNDBlNC1hMThmLTk0OTAyYjY4MzljMgBGAAAAAABBVGbDfNgSTpH4kdtZINWmBwBQY4OLH_EHSZXoPCKyVvvPAAAAAAEPAABQY4OLH_EHSZXoPCKyVvvPAAAr8oWpAAA="
//   },
//   "797880379582": {
//     engagement_id: "432845468914",
//     assigned_agent: "harper.davis@pageotech.com",
//     graph_message_id: null
//   },
//   "793259276533": {
//     engagement_id: "432239955181",
//     assigned_agent: "prasoet.wongsuwan@pageotech.com",
//     graph_message_id: "AAMkADY1MTVlZWY4LTU0Y2EtNGVkNC1hYmQyLWNlZThhMjhhNjM1YwBGAAAAAACro2Omnt-_R7TEaOqy4v__BwCQsq-Hl7wySJgWuCyb-tv4AAAAAAEPAACQsq-Hl7wySJgWuCyb-tv4AAAhyD62AAA="
//   },
//   "848952160491": {
//     engagement_id: "444428617928",
//     assigned_agent: "harper.davis@pageotech.com",
//     graph_message_id: null
//   },
//   "844969786571": {
//     engagement_id: "443545200835",
//     assigned_agent: "harper.davis@pageotech.com",
//     graph_message_id: "AAMkADk2Mjc1ZGVjLTY5YzgtNDBlNC1hMThmLTk0OTAyYjY4MzljMgBGAAAAAABBVGbDfNgSTpH4kdtZINWmBwBQY4OLH_EHSZXoPCKyVvvPAAAAAAEPAABQY4OLH_EHSZXoPCKyVvvPAAAr8oVgAAA="
//   },
//   "850782434500": {
//     engagement_id: "444576741609",
//     assigned_agent: "harper.davis@pageotech.com",
//     graph_message_id: "AAMkADk2Mjc1ZGVjLTY5YzgtNDBlNC1hMThmLTk0OTAyYjY4MzljMgBGAAAAAABBVGbDfNgSTpH4kdtZINWmBwBQY4OLH_EHSZXoPCKyVvvPAAAAAAEPAABQY4OLH_EHSZXoPCKyVvvPAAAr8oT-AAA="
//   },
//   "861385866476": {
//     engagement_id: "428693867735",
//     assigned_agent: "alistair.vance@pageotech.com",
//     graph_message_id: "AAMkADk5M2Y4OWIwLTg0NjktNDZkNy1hNTE0LTk4YjQyYWU4Y2Q4YwBGAAAAAAAPFkMqIy65S6_vshadVgViBwC47lC7OimLTpfHkkfg50L2AAAAAAEPAAC47lC7OimLTpfHkkfg50L2AAAs0pMlAAA="
//   },
//   "800101823692": {
//     engagement_id: "433145608432",
//     assigned_agent: "diogo.silva@pageotech.com",
//     graph_message_id: null
//   },
//   "839498716354": {
//     engagement_id: "442054580420",
//     assigned_agent: "harper.davis@pageotech.com",
//     graph_message_id: "AAMkADk2Mjc1ZGVjLTY5YzgtNDBlNC1hMThmLTk0OTAyYjY4MzljMgBGAAAAAABBVGbDfNgSTpH4kdtZINWmBwBQY4OLH_EHSZXoPCKyVvvPAAAAAAEPAABQY4OLH_EHSZXoPCKyVvvPAAAr8oV4AAA="
//   },
//   "861364965589": {
//     engagement_id: "446440909045",
//     assigned_agent: "harper.davis@pageotech.com",
//     graph_message_id: "AAMkADk2Mjc1ZGVjLTY5YzgtNDBlNC1hMThmLTk0OTAyYjY4MzljMgBGAAAAAABBVGbDfNgSTpH4kdtZINWmBwBQY4OLH_EHSZXoPCKyVvvPAAAAAAEPAABQY4OLH_EHSZXoPCKyVvvPAAAr8oRZAAA="
//   },
//   "798289677544": {
//     engagement_id: "432965637310",
//     assigned_agent: "kinga.wisniewska@pageotech.com",
//     graph_message_id: "AAMkAGViMDJhMjkyLWU2MjItNDI3My1iNTY4LTZkNmNmNjUyMGVkNABGAAAAAADW5vmnyUPNTJddEOGpAeiTBwBE9Y5xK-ONRKTWUXKgbHOlAAAAAAEPAABE9Y5xK-ONRKTWUXKgbHOlAAAluWrJAAA="
//   },
//   "819392132336": {
//     engagement_id: "436909947093",
//     assigned_agent: "harper.davis@pageotech.com",
//     graph_message_id: "AAMkADk2Mjc1ZGVjLTY5YzgtNDBlNC1hMThmLTk0OTAyYjY4MzljMgBGAAAAAABBVGbDfNgSTpH4kdtZINWmBwBQY4OLH_EHSZXoPCKyVvvPAAAAAAEPAABQY4OLH_EHSZXoPCKyVvvPAAAr8oaCAAA="
//   }

// };
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function deleteEngagement(engagementId, contactId = '', graphMessageId = '') {
  try {
   // Delete engagement
    await axios.delete(
      `${HS_BASE}/engagements/v1/engagements/${engagementId}`,
      { headers: HS_HEADERS }
    );

    console.log(`✅ Deleted engagement: ${engagementId}`);

    // Reset first_email_sent
    console.log(contactId);
     if (contactId) {
      // await axios.patch(
      //   `${HS_BASE}/crm/v3/objects/contacts/${contactId}`,
      //   {
      //     properties: {
      //       first_email_sent: "done"
      //     }
      //   },
      //   { headers: HS_HEADERS }
      // );

      console.log(`✅ Reset first_email_sent: ${contactId}`);
    }

  } catch (error) {
    console.error(
      `❌ Failed for engagement ${engagementId}:`,
      error.response?.data || error.message
    );
  }
}


async function main() {


  const db = require("../../config/database");

  const [rows] = await db.execute(`
      SELECT d.id AS draft_thread_id, d.hubspot_contact_id, d.hubspot_engagement_id, d.contact_email, d.assigned_agent, dm.id AS draft_message_id, dm.graph_message_id AS draft_graph_message_id, dm.status AS draft_message_status, w.id AS waiting_reply_thread_id, w.hubspot_engagement_id AS waiting_reply_engagement_id, wm.id AS waiting_reply_message_id, wm.graph_message_id AS waiting_reply_graph_message_id, wm.status AS waiting_reply_message_status FROM avr_email_threads d INNER JOIN avr_email_messages dm ON dm.thread_id = d.id AND dm.status = 'DRAFT' INNER JOIN avr_email_threads w ON LOWER(TRIM(w.contact_email)) = LOWER(TRIM(d.contact_email)) AND w.status = 'draft' AND w.id <> d.id INNER JOIN avr_email_messages wm ON wm.thread_id = w.id AND wm.status = 'draft' WHERE d.status = 'DRAFT' ORDER BY d.contact_email, d.id, w.id LIMIT 500; `);
  console.log(rows.length);
  const contactEngagementMap = rows.reduce((map, row) => {
      map[String(row.hubspot_contact_id)] = {
          engagement_id: row.hubspot_engagement_id
              ? String(row.hubspot_engagement_id)
              : null,
          assigned_agent: row.assigned_agent,
          graph_message_id: row.graph_message_id,
          thread_id: row.id
      };
  
      return map;
  }, {});
  
  console.log(`Total contacts: ${Object.keys(contactEngagementMap).length}`);
 // return;
  
for (const [contactId, data] of Object.entries(contactEngagementMap)) {
  const {
    engagement_id: engagementId,
    assigned_agent: assignedAgent,
    graph_message_id: graphMessageId,
    thread_id: threadId
  } = data;

  try {
    await deleteEngagement(engagementId, contactId, graphMessageId);

    if (assignedAgent && graphMessageId) {
      await deleteDraftMessage(assignedAgent, graphMessageId);
    }
console.log(threadId + " " + "deleted");
    await db.execute(`DELETE FROM avr_email_threads WHERE id = ?`, [threadId]);
    await db.execute(`DELETE FROM avr_email_messages WHERE thread_id = ?`, [threadId]);
    

    console.log(`✅ Completed: ${contactId}`);
  } catch (error) {
    console.error(`❌ Failed: ${contactId}`, error.message);
  }

  await sleep(500);
}

  console.log("✅ Finished all engagements");
}
if (require.main === module) {
  main().catch(console.error);
}
module.exports = {
  deleteEngagement
};