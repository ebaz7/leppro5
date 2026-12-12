const fs = require('fs');

async function main() {
    const db = JSON.parse(fs.readFileSync('./database.json', 'utf8'));
    const settings = db.settings || {};
    const serverSayanBaseUrl = settings.sayanApiUrl || (process.env.SAYAN_API_URL || "");
    const serverSayanApiKey = settings.sayanApiKey || (process.env.SAYAN_API_KEY || "");
    const finalUrl = `${serverSayanBaseUrl.replace(/\/$/, '')}/query`;

    async function executeQuery(sql) {
        const response = await fetch(finalUrl, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${serverSayanApiKey}`,
                'Accept': 'application/json',
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ query: sql })
        });
        const data = await response.json();
        return data.data || [];
    }

    try {
        console.log("=== Querying PAY_TBL_009 inputs for Employee 1102 ===");
        const rows1102 = await executeQuery(`
            SELECT * 
            FROM PAY_TBL_009 
            WHERE Field_005 = '1102'
            ORDER BY CAST(Field_004 AS INT)
        `);
        console.log("Employee 1102:");
        console.log(JSON.stringify(rows1102, null, 2));

        console.log("=== Querying PAY_TBL_009 inputs for Employee 1019 ===");
        const rows1019 = await executeQuery(`
            SELECT * 
            FROM PAY_TBL_009 
            WHERE Field_005 = '1019'
            ORDER BY CAST(Field_004 AS INT)
        `);
        console.log("Employee 1019:");
        console.log(JSON.stringify(rows1019, null, 2));
    } catch (e) {
        console.error("Error:", e);
    }
}

main();
