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
        console.log("Listing all tables starting with ACT or BUR in SQL Server:");
        const tables = await executeQuery("SELECT name FROM sys.tables WHERE name LIKE 'ACT_TBL_%' OR name LIKE 'BUR_TBL_%' ORDER BY name");
        console.log("Found tables:", tables.map(t => t.name).join(', '));
    } catch (e) {
        console.error("Error:", e);
    }
}

main();
