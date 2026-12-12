const axios = require('axios');
async function run() {
  const t = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), { query: "SELECT TOP 1 * FROM ACT_TBL_009" }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) } }).catch(e => e);
  console.log("ACT_TBL_009:", t.data);
  const t24 = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), { query: "SELECT TOP 1 * FROM ACT_TBL_024" }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) } }).catch(e => e);
  console.log("ACT_TBL_024:", t24.data);
}
run();
