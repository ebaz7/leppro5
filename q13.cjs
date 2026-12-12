const axios = require('axios');
async function run() {
    try {
        const res = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), {
            query: `SELECT * FROM ACT_TBL_007 WHERE Field_003 = '111883' OR Field_001 = '111883' OR Field_005 = '111883'`
        }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) }});
        console.log("ACT_TBL_007 matches:", res.data.data);
    } catch(e) { }
}
run();
