const axios = require('axios');
async function run() {
    try {
        const res = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), {
            query: `SELECT * FROM ACT_TBL_007 WHERE Field_004 = '11' AND Field_006 LIKE '%تامین%' OR Field_006 LIKE '%مشتری%' OR Field_006 LIKE '%سهام%' OR Field_006 LIKE '%پرسنل%'`
        }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) }});
        console.log("Categories:", res.data.data);
    } catch(e) { console.error(e.response?.data || e.message); }
}
run();
