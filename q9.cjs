const axios = require('axios');
async function run() {
  try {
    const res = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), {
      query: "SELECT TOP 5 * FROM ACT_TBL_010" 
    }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) } });
    console.log("ACT_TBL_010:", res.data.data);
  } catch(e) { console.error(e.message); }
}
run();
