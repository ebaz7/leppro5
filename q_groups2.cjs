const axios = require('axios');
async function run() {
    try {
        const res = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), {
            query: `SELECT * FROM ACT_TBL_007 WHERE Field_004 = '11' AND Field_008 = 0`
        }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) }});
        console.log("Groups:", res.data.data.slice(0, 10));
    } catch(e) { console.error(e.response?.data || e.message); }
}
run();
