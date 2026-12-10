const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });
const axios = require("axios");
const ExcelJS = require("exceljs");
const { FIELD_MAP } = require("../data/field-map");

const HUBSPOT_TOKEN = process.env.HUBSPOT_ACCESS_TOKEN;
// Build export columns from the centralized contact field map.
const PROPERTIES = Object.keys(FIELD_MAP.contact || {});

async function fetchContacts() {
  let results = [];
  let after = undefined;

  try {
    do {
      const response = await axios.get(
        "https://api.hubapi.com/crm/v3/objects/contacts",
        {
          headers: {
            Authorization: `Bearer ${HUBSPOT_TOKEN}`,
            "Content-Type": "application/json"
          },
          params: {
            limit: 100,
            after,
            properties: PROPERTIES.join(",")
          }
        }
      );

      const data = response.data;

      results.push(...data.results);

      after = data.paging?.next?.after;

      console.log(`Fetched: ${results.length}`);

    } while (after);

    return results;

  } catch (error) {
    console.error("Error fetching contacts:", error.response?.data || error.message);
    process.exit(1);
  }
}

async function exportToExcel(contacts) {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("Contacts");

  // Header row
  worksheet.columns = PROPERTIES.map(prop => ({
    header: prop,
    key: prop,
    width: 25
  }));

  // Add rows
  contacts.forEach(contact => {
    const row = {};
    PROPERTIES.forEach(prop => {
      row[prop] = contact.properties[prop] || "";
    });
    worksheet.addRow(row);
  });

  // Save file
  const fileName = "hubspot_contacts.xlsx";
  await workbook.xlsx.writeFile(fileName);

  console.log(`Export complete: ${fileName}`);
}

async function main() {
  console.log("Fetching contacts...");
  const contacts = await fetchContacts();

  console.log("Exporting to Excel...");
  await exportToExcel(contacts);
}

main();