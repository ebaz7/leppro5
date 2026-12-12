const axios = require('axios');

async function run() {
  try {
    const sayanUrl = (process.env.SAYAN_API_URL ? process.env.SAYAN_API_URL.replace(/\/+$/, "") + "/query" : "");
    const sayanKey = (process.env.SAYAN_API_KEY || "");

    // Get unique status values
    const queryStr = `
        SELECT DISTINCT 
            t12.Field_015 as StatusDesc,
            t12.Field_016 as StatusCode
        FROM BUR_TBL_012 t12
    `;

    console.log("Querying unique status values...");
    const res = await axios.post(sayanUrl, { query: queryStr }, {
      headers: { 'Authorization': `Bearer ${sayanKey}` }
    });

    console.log("Status distribution:");
    console.log(res.data.data);

  } catch (err) {
    console.error("Error:", err.response?.data || err.message);
  }
}

run();
