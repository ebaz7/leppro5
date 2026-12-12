const axios = require('axios');

async function run() {
  const url = (process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : "");
  const headers = { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) };
  
  try {
    const q = "SELECT TOP 10 * FROM ACT_TBL_007 WHERE Field_003 LIKE '%31%' OR Field_004 LIKE '%31%' OR Field_005 LIKE '%31%'";
    const res = await axios.post(url, { query: q }, { headers });
    console.log("ACT_TBL_007 matching '%31%':");
    console.log(res.data.data);
  } catch(e) {
    console.error("Error:", e.message);
  }
}

run();
