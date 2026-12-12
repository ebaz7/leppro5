const axios = require('axios');
async function run() {
    try {
        const res = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), {
            query: `SELECT COUNT(*) as c FROM ACT_TBL_007 WHERE Field_004 = '11'`
        }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) }});
        console.log("Count of Group 11 Tafsilis:", res.data.data);
    } catch(e) { }
}
run();
