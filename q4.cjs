const axios = require('axios');
async function q(tbl) {
    try {
        const res = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), { query: `SELECT TOP 2 * FROM ${tbl}` }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) }});
        console.log(`\n--- ${tbl} ---`);
        console.log(res.data.data);
    } catch(e) { }
}
async function run() {
    await q('ACT_TBL_010');
    await q('ACT_TBL_011');
    await q('GNR_TBL_010'); // Tafsili groups?
    await q('GNR_TBL_011'); // actual tafsilis? wait GNR_TBL_011 didn't exist in q3 list, let's query GNR_TBL_012, 014
    await q('GNR_TBL_012');
}
run();
