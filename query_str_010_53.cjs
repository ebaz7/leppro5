const axios = require('axios');
async function run() {
    try {
        const res = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), {
            query: `SELECT TOP 2 Field_001, Field_009, Field_029, Field_010 FROM STR_TBL_010 WHERE Field_009 = '53'`
        }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) }});
        console.log("Docs with 53:", res.data.data);
    } catch(e) { console.error(e.response ? e.response.data : e.message); }
}
run();
