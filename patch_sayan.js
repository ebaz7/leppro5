const fs = require('fs');
const db = JSON.parse(fs.readFileSync('database.json', 'utf8'));
if (!db.settings.sayanApiUrl) {
    db.settings.sayanApiUrl = "http://process.env.SAYAN_HOST || "":3000/api/external/v1";
}
if (!db.settings.sayanApiKey) {
    db.settings.sayanApiKey = (process.env.SAYAN_API_KEY || "");
}
fs.writeFileSync('database.json', JSON.stringify(db, null, 2));
console.log("Patched");
