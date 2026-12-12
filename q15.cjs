const axios = require('axios');
async function run() {
    try {
        const res = await axios.post((process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : ""), {
            query: `
                SELECT 
                    Field_010 as TafsiliRaw,
                    SUM(CAST(Field_006 AS FLOAT)) as TotalBed,
                    SUM(CAST(Field_007 AS FLOAT)) as TotalBes
                FROM ACT_TBL_024
                WHERE Field_010 LIKE '11:%'
                GROUP BY Field_010
            `
        }, { headers: { 'Authorization': ("Bearer " + (process.env.SAYAN_API_KEY || "")) }});
        console.log("Count of grouped ACT_TBL_024:", res.data.data.length);
    } catch(e) { }
}
run();
