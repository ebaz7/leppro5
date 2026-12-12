const axios = require('axios');

async function run() {
  const url = (process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : "");
  const headers = { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) };
  
  try {
    const q = "SELECT * FROM ACT_TBL_009 WHERE Field_001 IN ('429648', '401650', '429566')";
    const res = await axios.post(url, { query: q }, { headers });
    console.log(JSON.stringify(res.data.data, null, 2));
  } catch(e) {
    console.error("Error:", e.message);
  }
}

run();
