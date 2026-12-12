const axios = require('axios');
async function run() {
    try {
        const res = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), {
            query: `SELECT Field_009, COUNT(*) as cnt FROM STR_TBL_010 GROUP BY Field_009`
        }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) }});
        console.log("Types:", res.data.data);
    } catch(e) { console.error(e.response ? e.response.data : e.message); }
}
run();
