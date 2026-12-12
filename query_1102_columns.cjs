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
        console.log("=== Querying columns of PAY_TBL_013 for 1102 in Month 34 ===");
        const rows = await executeQuery(`
            SELECT *
            FROM PAY_TBL_013
            WHERE Field_005 = '1102' AND Field_014 = '34'
        `);
        console.log(JSON.stringify(rows, null, 2));
    } catch (e) {
        console.error("Error:", e);
    }
}

main();
