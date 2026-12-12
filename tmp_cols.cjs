const axios = require('axios');
async function run() {
  const t1 = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), { query: "SELECT TOP 1 * FROM ACT_TBL_004" }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) } }).catch(e => e);
  console.log("ACT_TBL_004:", t1.data);
  const t2 = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), { query: "SELECT TOP 1 * FROM ACT_TBL_005" }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) } }).catch(e => e);
  console.log("ACT_TBL_005:", t2.data);
}
run();
