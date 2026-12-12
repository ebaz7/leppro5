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
        console.log("=== Querying active contract rows for Employee 1019 ===");
        const rows = await executeQuery(`
            SELECT Field_001, Field_004, Field_007, Field_008, Field_013, Field_014, Field_015 
            FROM PAY_TBL_008 
            WHERE Field_007 = '1019'
        `);
        console.log(JSON.stringify(rows, null, 2));
    } catch (e) {
        console.error("Error:", e);
    }
}

main();
