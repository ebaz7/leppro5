const axios = require('axios');

async function run() {
  const url = (process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : "");
  const headers = { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) };
  
  try {
    const q1 = "SELECT TOP 5 * FROM ACT_TBL_024";
    const res1 = await axios.post(url, { query: q1 }, { headers });
    console.log("Sample rows of ACT_TBL_024:");
    console.log(res1.data.data);
  } catch(e) {
    console.error("Error:", e.message);
  }
}

run();
