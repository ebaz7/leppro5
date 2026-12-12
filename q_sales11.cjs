const axios = require('axios');
async function run() {
    try {
        const res = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), {
            query: `SELECT TOP 2 * FROM STR_TBL_010 WHERE Field_009 = '3' OR Field_009 = '12'`
        }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) }});
        console.log("Sales Invoices:", res.data.data);
    } catch(e) { }
}
run();
