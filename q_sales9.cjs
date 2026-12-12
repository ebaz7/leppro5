const axios = require('axios');
async function run() {
    try {
        const res = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), {
            query: `SELECT * FROM STR_TBL_006 WHERE Field_004 LIKE N'%فروش%' OR Field_004 LIKE N'%فاکتور%'`
        }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) }});
        console.log("Types:", res.data.data);
    } catch(e) { }
}
run();
