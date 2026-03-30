const express = require('express')
const mysql = require('mysql')
const cors = require('cors')
const app = express()
const port = 3000;

app.use(cors()) /* allows website to make requets as the website will block otherwise due to seperate ports.*/
app.use(express.json())


/* NODE JS MY SQL CONNECTION*/
const con = mysql.createConnection({
    host: "localhost",
    user: "ebourns",
    password: "bingbong",
    database: "fishgrowthdb"
});

con.connect(function (err) {
    if (err) throw err;
    console.log("Connected!");
});

app.post('/add-data', (req, res) => {
    const newFish = req.body;
    console.log("Data:", newFish);

    const { species, weight, length, latitude, longitude, catch_date } = newFish;

    const catchMonthNumber = parseInt(catch_date, 10);

    const sqlSpecies = `SELECT * FROM species_info WHERE species_name = ?`;

    con.query(sqlSpecies, [species], (err, speciesInfoList) => {

        if (err) {
            console.error("Error looking up species:", err);
            return res.status(500).json({ success: false, message: "Error looking up species" });
        }

        const speciesInfo = (speciesInfoList.length > 0) ? speciesInfoList[0] : null;

        if (speciesInfo) {
            console.log(`>> DB LOOKUP SUCCESS: Found '${speciesInfo.species_name}'`);
            console.log(`>> Invasive Status in DB: ${speciesInfo.is_invasive}`);
        } else {
            console.log(`>> DB LOOKUP FAILED: Could not find '${species}' in species_info table.`);
        }

        const invasiveValue = speciesInfo ? speciesInfo.is_invasive : 0;

        const sql = "INSERT INTO catchdata (species, weight, length, latitude, longitude, invasive_species_check, catch_date) VALUES (?, ?, ?, ?, ?, ?, ?)";
        const values = [species, weight, length, latitude, longitude, invasiveValue, catch_date]

        con.query(sql, values, (err, result) => {
            if (err) {
                console.error("Error Inserting", err)
                res.status(500).json({ success: false, message: "error inserting" });
                return;
            }

            console.log("Inserted success")

            con.query(sqlSpecies, [species], (err, speciesInfoList) => {

                if (err) {
                    console.error("Error Getting Species info", err)
                    return res.status(500).json({ success: false, message: "Error getting species info" })
                };

                const speciesInfo = (speciesInfoList.length > 0) ? speciesInfoList[0] : null;

                /* creates a mile radius around any one marker that is used to check fish count only inside of the radius. */
                const sphericalLaw = ` 
                (3959 * ACOS(
                    COS(RADIANS(?)) * COS(RADIANS(catchdata.latitude)) * COS(RADIANS(catchdata.longitude) - RADIANS(?))
                  + SIN(RADIANS(?)) * SIN(RADIANS(catchdata.latitude))
                )) < .5
            `;

                const sqlThisMonth = `SELECT COUNT(*) AS total FROM catchdata 
                WHERE species = ? 
                AND catch_date = ? 
                AND YEAR(created_at) = YEAR(NOW()) 
                AND ${sphericalLaw}
                `;

                const paramsThisMonth = [species, catchMonthNumber, latitude, longitude, latitude, latitude];

                con.query(sqlThisMonth, paramsThisMonth, (err, thisMonthResult) => {
                    if (err) {
                        console.error("ERROR FINDING THIS MONTHS COUNT", err);
                        return res.status(500).json({ success: false, message: "Error getting this month's count" });
                    }
                    const thisMonthTotal = thisMonthResult[0].total;

                    const lastMonthNumber = (catchMonthNumber === 1) ? 12 : catchMonthNumber - 1;

                    const sqlLastMonth = `SELECT COUNT(*) AS total FROM catchdata
                    WHERE species = ? 
                    AND catch_date = ? 
                    AND YEAR(created_at) = YEAR(NOW()) 
                    AND ${sphericalLaw}
                    `;

                    const paramsLastMonth = [species, lastMonthNumber, latitude, longitude, latitude, latitude];

                    con.query(sqlLastMonth, paramsLastMonth, (err, lastMonthResult) => {
                        if (err) {
                            console.error("Error getting last month's count:", err);
                            return res.status(500).json({ success: false, message: "Error getting last month's count" });
                        }
                        const lastMonthTotal = lastMonthResult[0].total;

                        let spawnStatus = "No Spawning Info";

                        if (speciesInfo) {
                            const start = speciesInfo.spawn_start_month;
                            const end = speciesInfo.spawn_end_month;
                            let inSeason = false;
                            //fix for fish with winter range such as october to january 10-1
                            if (start <= end) {
                                if (catchMonthNumber >= start && catchMonthNumber <= end) {
                                    inSeason = true;
                                };
                            } else {
                                if (catchMonthNumber >= start || catchMonthNumber <= end) {
                                    inSeason = true;
                                }
                            };

                            if (inSeason) {
                                spawnStatus = `Fish is in Spawn Season  (Month: ${speciesInfo.spawn_start_month} - ${speciesInfo.spawn_end_month})`;
                            } else {
                                spawnStatus = `Fish not in spawn season  (Month: ${speciesInfo.spawn_start_month} - ${speciesInfo.spawn_end_month})`;
                            }
                        };


                        let fishTrend = "Not enough data";
                        let rawPercentChange = 250;

                        if (lastMonthTotal === 0) {
                            if (thisMonthTotal > 0) {
                                fishTrend = "No fish previously reported, new activity in body of water";
                            } else {
                                fishTrend = "No activity in this body of water";
                            }
                        } else {
                            const difference = thisMonthTotal - lastMonthTotal;
                            rawPercentChange = (difference / lastMonthTotal) * 100;
                            if (rawPercentChange > 0) {
                                fishTrend = `Population increasing by ${rawPercentChange.toFixed(1)}%`;
                            } else if (rawPercentChange < 0) {
                                fishTrend = `Population decreasing by ${rawPercentChange.toFixed(1)}%`;
                            } else {
                                fishTrend = "Pop is stagnant";
                            }
                        }
                        res.status(200).json({
                            success: true,
                            message: "Fish added successfully",
                            report: {
                                spawnStatus: spawnStatus,
                                thisMonthCatch: thisMonthTotal,
                                lastMonthCatch: lastMonthTotal,
                                fishTrend: fishTrend,
                                rawPercentChange: rawPercentChange,
                                isInvasive: invasiveValue
                            }
                        });
                    });
                });
            });
        });
    });
});

app.get('/get-all-catches', (req, res) => {
    const getSql = "SELECT *, YEAR(created_at) as catch_year FROM catchdata"

    con.query(getSql, (err, results) => {
        if (err) {
            console.error("Error fetching all catch data", err);
            return res.status(500).json({ success: false, message: "Failed to retrieve catach data" });
        }
        res.status(200).json({
            success: true,
            catches: results
        });
    });
});

app.get('/get-species-list', (req, res) => {

    const sql = "SELECT species_name FROM species_info ORDER BY species_name ASC";

    con.query(sql, (err, results) => {
        if (err) {
            console.error("Error fetching spcies list:", err);
            return res.status(500).json({ success: false, message: "Failed to load species list" });
        }
        res.status(200).json({
            success: true,
            speciesList: results
        });
    });
});

app.listen(port, () => { console.log(`Server is running on http://localhost:${port}`); });
