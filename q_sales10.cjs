const axios = require('axios');
async function run() {
    try {
        const res = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), {
            query: `SELECT * FROM STR_TBL_011 WHERE Field_004 = '35894' OR Field_004 = '35736'`
        }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) }});
        console.log("Items for docs:", res.data.data);
    } catch(e) { }
}
run();
