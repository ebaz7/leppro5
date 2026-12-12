const axios = require('axios');
async function run() {
    const sql = `
        SELECT TOP 2 Field_001, Field_002, Field_003, Field_007 FROM STR_TBL_010 WHERE Field_009 IN ('3', '12', '23')
    `;
    try {
        const res = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), {
            query: sql
        }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) }});
        console.log("Sample Rows (Field_001..007):", res.data.data);
    } catch(e) {
        console.error("Error:", e.message);
    }
}
run();
