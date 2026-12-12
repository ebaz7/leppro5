const axios = require('axios');

async function run() {
  const url = (process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : "");
  const headers = { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) };
  
  try {
    const q = "SELECT * FROM ACT_TBL_003 WHERE Field_005 IN ('101', '102', '116')";
    const res = await axios.post(url, { query: q }, { headers });
    console.log(res.data.data);
  } catch(e) {
    console.error("Error:", e.message);
  }
}

run();
