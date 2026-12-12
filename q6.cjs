const axios = require('axios');
async function q(tbl) {
    try {
        const res = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), { query: `SELECT TOP 2 * FROM ${tbl}` }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) }});
        console.log(`\n--- ${tbl} ---`);
        console.log(res.data.data);
    } catch(e) { }
}
async function run() {
    await q('ACT_TBL_019'); 
    await q('ACT_TBL_020'); 
    await q('ACT_TBL_021'); 
    await q('ACT_TBL_022');
    await q('GNR_TBL_014');
}
run();
