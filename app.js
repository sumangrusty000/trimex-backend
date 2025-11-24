// ===============================================
// Clinic Backend API (v1.0)
// ExpressJS + MySQL
// ===============================================

const express = require('express');
const mysql = require('mysql');
const cors = require('cors')
const app = express()
const mysql2 = require('mysql2/promise');
const bodyParser = require("body-parser");

app.use(cors());
app.use(express.json());

// ===============================================
// MySQL Connection Pool
// ===============================================
const pool = mysql2.createPool({
    host: 'hopper.proxy.rlwy.net',
    user: 'root',
    password: 'pPiIMZxMvaVnFMTJraqvwZkrdFzqkehS',
    database: 'sql12807509',
    waitForConnections: true,
    port: 10560,
    connectTimeout: 15000,     // 15 seconds before giving up connecting
    waitForConnections: true,  // queue requests instead of failing instantly
    queueLimit: 0,             // unlimited queued requests

    connectionLimit: 10

})
pool.getConnection()
  .then(conn => {
    console.log("MySQL connected");
    conn.release();
  })
  .catch(err => {
    console.error("MySQL connection error:", err);
  });

/* ===============================================
   QUEUE API (Mock Version - No Database Needed)
   Exact logic from standalone working queue
   =============================================== */

let MOCK_QUEUE = [
  { px_id: 'S-1001', px_name: 'Maria Cruz',  px_type: 'student', q_visit_reason: 'Consultation', q_status: 'serving', q_num: 1 },
  { px_id: 'S-1002', px_name: 'Juan Dela',   px_type: 'faculty', q_visit_reason: 'Tooth check',  q_status: '',         q_num: 2 },
  { px_id: 'S-1003', px_name: 'Ana Santos',  px_type: 'faculty', q_visit_reason: 'Vaccine',      q_status: '',         q_num: 3 },
  { px_id: 'S-1004', px_name: 'Oliver Reyes',px_type: 'student', q_visit_reason: 'Follow-up',    q_status: '',         q_num: 4 },
  { px_id: 'S-1005', px_name: 'Bella Lopez', px_type: 'student', q_visit_reason: 'Vision Test',  q_status: '',         q_num: 5 },
];

// GET full queue
app.get("/api/queue", async(req, res) => {
  try {
    const [queue] = await pool.query(
      `SELECT q_status, q_visit_reason, q_num, tblPatient_px_id, px_name, px_type
        FROM tblQueue 
        INNER JOIN tblPatient ON tblQueue.tblPatient_px_id = tblPatient.px_id
        WHERE q_isDeleted=0
        ORDER BY q_num ASC;`,
    );
    res.json(queue);
  } catch (err) {
    res.json(MOCK_QUEUE)
    console.error("GET appointments error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

/* ============================================================
   POST /api/action
   Using pool.query() (same as appointments & events)
   DB + mock fallback
   ============================================================ */

app.post("/api/action", async (req, res) => {
  const action = req.body.action;

  // ===============================
  // 📌 1. Try DATABASE mode first
  // ===============================
  try {
    // Get full queue order from DB
    const [rows] = await pool.query(
      `SELECT q_id, q_num, q_status
       FROM tblQueue
       ORDER BY q_num ASC`
    );

    if (!rows.length) return res.json([]);

    let servingIdx = rows.findIndex(r => r.q_status === "serving");
    if (servingIdx === -1) servingIdx = 0;

    // ------------------------------------------
    // NEXT
    if (action === "next" && servingIdx < rows.length - 1) {
      await pool.query("UPDATE tblQueue SET q_status='' WHERE q_id=?", [
        rows[servingIdx].q_id
      ]);
      await pool.query("UPDATE tblQueue SET q_status='serving' WHERE q_id=?", [
        rows[servingIdx + 1].q_id
      ]);
    }

    // ------------------------------------------
    // PREV
    else if (action === "prev" && servingIdx > 0) {
      await pool.query("UPDATE tblQueue SET q_status='' WHERE q_id=?", [
        rows[servingIdx].q_id
      ]);
      await pool.query("UPDATE tblQueue SET q_status='serving' WHERE q_id=?", [
        rows[servingIdx - 1].q_id
      ]);
    }

    // ------------------------------------------
    // CANCEL
    else if (action === "cancel") {
      // Remove current serving
      await pool.query("DELETE FROM tblQueue WHERE q_id=?", [
        rows[servingIdx].q_id
      ]);

      // Reindex q_num
      const [remaining] = await pool.query(
        "SELECT q_id FROM tblQueue ORDER BY q_num ASC"
      );

      for (let i = 0; i < remaining.length; i++) {
        await pool.query("UPDATE tblQueue SET q_num=? WHERE q_id=?", [
          i + 1,
          remaining[i].q_id
        ]);
      }

      // Make new first serving if none are
      const [check] = await pool.query(
        "SELECT q_id FROM tblQueue WHERE q_status='serving'"
      );

      if (!check.length && remaining.length > 0) {
        await pool.query(
          "UPDATE tblQueue SET q_status='serving' WHERE q_id=?",
          [remaining[0].q_id]
        );
      }
    }

    // ------------------------------------------
    // Reload updated queue with patient data
    const [updatedQueue] = await pool.query(`
      SELECT 
        q.q_id,
        q.q_num,
        q.q_status,
        q.q_visit_reason,
        q.q_isDeleted,
        q.tblPatient_px_id,
        p.px_name,
        p.px_type
      FROM tblQueue q
      INNER JOIN tblPatient p
      ON q.tblPatient_px_id = p.px_id
      WHERE q.q_isDeleted = 0
      ORDER BY q.q_num ASC
    `);

    return res.json(updatedQueue);
  }

  catch (dbErr) {
    console.warn("⚠ Queue DB failed → using MOCK fallback");
  }

  // ===============================
  // 📌 2. MOCK FALLBACK MODE
  // ===============================
  MOCK_QUEUE.sort((a,b)=>a.q_num - b.q_num);

  let idx = MOCK_QUEUE.findIndex(p => p.q_status === 'serving');
  if (idx === -1) idx = 0;

  if (action === "next" && idx < MOCK_QUEUE.length - 1) {
    MOCK_QUEUE[idx].q_status = "";
    MOCK_QUEUE[idx+1].q_status = "serving";
  }

  else if (action === "prev" && idx > 0) {
    MOCK_QUEUE[idx].q_status = "";
    MOCK_QUEUE[idx-1].q_status = "serving";
  }

  else if (action === "cancel") {
    MOCK_QUEUE[idx].q_status = "cancelled";
    MOCK_QUEUE.splice(idx, 1);

    MOCK_QUEUE = MOCK_QUEUE.map((p,i)=>({
      ...p,
      q_num: i + 1,
      q_status: (i === idx ? "serving" : p.q_status)
    }));

    if (!MOCK_QUEUE.some(p=>p.q_status==="serving") && MOCK_QUEUE.length > 0) {
      MOCK_QUEUE[0].q_status = "serving";
    }
  }

  return res.json(MOCK_QUEUE);
});



// // ===============================================
// // APPOINTMENTS
// // ===============================================

// Get all patients (for autocomplete)
app.get("/api/patients/all", async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT px_id, px_name, px_email FROM tblPatient ORDER BY px_name ASC`
    );
    res.json(rows);
  } catch (err) {
    console.error("GET all patients error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// // Get all appointments for a date
app.get("/api/patients/appointments", async (req, res) => {
  const { date } = req.query;

  try {
    const [rows] = await pool.query(
      `SELECT appt_id, appt_time, appt_reason, px_name, px_id, px_type
        FROM tblAppointment 
        INNER JOIN tblPatient ON tblAppointment.tblPatient_px_id = tblPatient.px_id
        WHERE appt_date =? AND appt_status='1'
        ORDER BY appt_time ASC;`,
      [date]
    );
    res.json(rows);
  } catch (err) {
    console.error("GET appointments error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// Add new appointment
app.post("/api/patients/appointments/add", async (req, res) => {
  const { date, time, id, reason } = req.body;

  try {
    // 1. Count appointments for the day
    const [countRows] = await pool.query(
      "SELECT COUNT(*) AS total FROM tblAppointment WHERE appt_date=? AND appt_status='1'",
      [date]
    );

    if (countRows[0].total >= 8) {
      return res.status(400).json({ error: "FULL_DAY" });
    }

    // 2. Check duplicate patient appointment
    const [dupe] = await pool.query(
      "SELECT appt_id FROM tblAppointment WHERE appt_date=? AND tblPatient_px_id=? AND appt_status='1'",
      [date, id]
    );

    if (dupe.length > 0) {
      return res.status(400).json({ error: "DUPLICATE" });
    }

    // 3. Check time slot availability
    const [timeCheck] = await pool.query(
      "SELECT appt_id FROM tblAppointment WHERE appt_date=? AND appt_time=? AND appt_status='1'",
      [date, time]
    );

    if (timeCheck.length > 0) {
      return res.status(400).json({ error: "TIME_OCCUPIED" });
    }

    // 4. Insert appointment
    await pool.query(
      `INSERT INTO tblAppointment (appt_date, appt_time, tblPatient_px_id, appt_reason, appt_status)
       VALUES (?, ?, ?, ?, '1')`,
      [date, time, id, reason]
    );

    res.json({ success: true });

  } catch (err) {
    console.error("POST appointment error:", err);
    res.status(500).json({ error: "Database error" });
  }
});


// Cancel appointment
app.put("/api/patients/appointments/cancel", async (req, res) => {
  try {
    await pool.query("UPDATE tblAppointment SET appt_status='0' WHERE appt_id=?", [req.body.appt_id]);
    res.json({ success: true });
  } catch (err) {
    console.error("DELETE appointment error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// // ===============================================
// // EVENTS
// // ===============================================

// Get all events
app.get("/api/allevents", async (req, res) => {
  try {
    const [events] = await pool.query("SELECT * FROM tblEvent ORDER BY event_date ASC");
    res.json(events);
  } catch (err) {
    console.error("GET events error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// // Add new event
app.post("/api/events/add", async (req, res) => {
  const {
    name,
    details,
    location,
    address,
    participants,
    departments,
    date,
    time,
  } = req.body;

  try {
    await pool.query(
      `INSERT INTO tblEvent
      (event_title, event_details, event_venue, event_venue_address, attendee_type, attendee_dept, event_date, event_time)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [name, details, location, address, participants, departments, date, time]
    );

    res.json({ success: true });
  } catch (err) {
    console.error("POST events error:", err);
    res.status(500).json({ error: "Database error" });
  }
});




// // ===============================================
app.get("/patient/:id", async (req, res) => {
    const id = req.params.id;
    try {
        const [rows] = await pool.query(
            "SELECT * FROM tblPatient WHERE px_id = ? LIMIT 1",
            [id]
        );
        res.json(rows.length > 0 ? { exists: true, data: rows[0] } : { exists: false });
    } catch (err) {
        console.error("GET patient error:", err);
        res.status(500).json({ error: "Database error" });
    }
});

app.post("/patient/update", async (req, res) => {
    const d = req.body;
    try {
        await pool.query(`
            UPDATE tblPatient SET
                px_name=?, px_email=?, px_bday=?, px_address=?, px_dept=?,
                px_course=?, px_type=?, px_sex=?, px_contact=?
            WHERE px_id=?
        `, [
            d.px_name, d.px_email, d.px_bday, d.px_address,
            d.px_dept, d.px_course, d.px_type, d.px_sex, d.px_contact,
            d.px_id
        ]);
        res.json({ success: true });
    } catch (err) {
        console.error("UPDATE patient error:", err);
        res.status(500).json({ error: "Database error" });
    }
});

app.post("/patient/create", async (req, res) => {
    const d = req.body;
    try {
        await pool.query(`
            INSERT INTO tblPatient
            (px_id, px_name, px_email, px_bday, px_address, px_dept,
             px_course, px_type, px_sex, px_contact, px_yearLevel)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            d.px_id, d.px_name, d.px_email, d.px_bday, d.px_address,
            d.px_dept, d.px_course, d.px_type, d.px_sex, d.px_contact, d.px_yearLevel
        ]);
        res.json({ success: true });
    } catch (err) {
        console.error("CREATE patient error:", err);
        res.status(500).json({ error: "Database error" });
    }
});

app.get("/queue/check/:id", async (req, res) => {
    const id = req.params.id;
    try {
        const [rows] = await pool.query(
            "SELECT * FROM tblQueue WHERE tblPatient_px_id = ? AND q_isDeleted = 0 LIMIT 1",
            [id]
        );
        res.json(rows.length > 0 ? { inQueue: true, q_number: rows[0].q_num } : { inQueue: false });
    } catch (err) {
        console.error("CHECK queue error:", err);
        res.status(500).json({ error: "Database error" });
    }
});

app.post("/queue/add", async (req, res) => {
    const { idNumber, reason } = req.body;

    try {
        const [last] = await pool.query(
            "SELECT MAX(q_num) AS lastQ FROM tblQueue WHERE q_isDeleted = 0"
        );
        const nextQ = last[0].lastQ ? last[0].lastQ + 1 : 1;

        await pool.query(`
            INSERT INTO tblQueue
                (q_status, q_visit_reason, tblPatient_px_id, q_num, q_isDeleted)
            VALUES ('', ?, ?, ?, 0)
        `, [reason, idNumber, nextQ]);

        res.json({ success: true, q_number: nextQ });
    } catch (err) {
        console.error("ADD queue error:", err);
        res.status(500).json({ error: "Database error" });
    }
});

// ============================================================
//            MEDICAL RECORDS + MEDREC PATIENT API
//            (All prefixed with /api/medrec/...)
// ============================================================


// ----------------------------------------------------------
// GET ALL MEDREC PATIENTS (using medrec patient structure) DONE
// ----------------------------------------------------------
app.get("/api/medrec/patients", async (req, res) => {
    try {
        const [rows] = await pool.query("SELECT * FROM tblPatient");
        res.json(rows);
    } catch (err) {
        console.error("GET medrec patients error:", err);
        res.status(500).json({ error: "Database error" });
    }
});


// ----------------------------------------------------------
// GET SINGLE MEDREC PATIENT (fields used by medrec module)
// ----------------------------------------------------------
app.get("/api/medrec/patients/:id", async (req, res) => {
    const id = req.params.id;

    try {
        const [rows] = await pool.query(
             `SELECT 
                px_id,
                px_name,
                px_email,
                px_address,
                px_bday,
                px_type,
                px_yearLevel,
                px_bloodtype,
                px_allergies,
                px_opshistory,
                px_diseasehistory,
                px_sex,
                px_dept,
                px_course,
                px_contact
            FROM tblPatient
            WHERE px_id = ?
            LIMIT 1`,
            [id]
        );

        if (rows.length === 0)
            return res.status(404).json({ message: "Patient not found" });

        res.json(rows[0]);

    } catch (err) {
        console.error("GET medrec patient error:", err);
        res.status(500).json({ error: "Database error" });
    }
});




// ----------------------------------------------------------
// UPDATE MEDREC PATIENT
// ----------------------------------------------------------


// ----------------------------------------------------------
// GET VISIT DATES FOR PATIENT 
// ----------------------------------------------------------
app.get("/api/medrec/records/:id/visits", async (req, res) => {
    const id = req.params.id;

    try {
        const [rows] = await pool.query(
            "SELECT record_date FROM tblMedicalRecord WHERE tblPatient_px_id = ? ORDER BY record_date DESC",
            [id]
        );
        res.json(rows.map(r => r.record_date));

    } catch (err) {
        console.error("GET visit dates error:", err);
        res.status(500).json({ error: "Database error" });
    }
});


// ----------------------------------------------------------
// GET FULL MEDICAL RECORD (patient + record merged)
// ----------------------------------------------------------
app.get("/api/medrec/records/:id/:visit_date", async (req, res) => {
    const { id, visit_date } = req.params;

    try {
        const [rows] = await pool.query(
            `SELECT 
                p.px_id, p.px_name, p.px_address, p.px_bday,
                p.px_type, p.px_yearLevel, p.px_bloodtype,
                p.px_allergies, p.px_opshistory, p.px_diseasehistory,

                m.record_date, m.px_posture, m.px_height, m.px_weight,
                m.px_temp, m.px_bp, m.px_pr, m.px_rr,
                m.v_uncorrected_od, m.v_uncorrected_os,
                m.v_corrected_od, m.v_corrected_os,
                m.px_ears_ad, m.px_ears_as, m.px_nose, m.px_mouth,
                m.px_dental, m.px_neck, m.px_skin, m.px_heart,
                m.px_lungs, m.px_abdomen, m.px_genetalia,
                m.px_extremities, m.remarks, m.recommendations,
                m.attending_physician

             FROM tblMedicalRecord m
             JOIN tblPatient p ON p.px_id = m.tblPatient_px_id
             WHERE m.tblPatient_px_id = ? AND m.record_date = ?
             LIMIT 1`,
            [id, visit_date]
        );

        if (rows.length === 0)
            return res.status(404).json({ message: "Record not found" });

        res.json(rows[0]);

    } catch (err) {
        console.error("GET medrec record error:", err);
        res.status(500).json({ error: "Database error" });
    }
});


// ----------------------------------------------------------
// UPDATE EXISTING MEDICAL RECORD
// ----------------------------------------------------------
app.post("/api/medrec/records/update", async (req, res) => {
    const rec = req.body;

    if (!rec.id || !rec.visit_date)
        return res.status(400).json({ error: "id and visit_date required" });

    try {
        const [exists] = await pool.query(
            `SELECT record_id FROM tblMedicalRecord 
             WHERE tblPatient_px_id = ? AND record_date = ?
             LIMIT 1`,
            [rec.id, rec.visit_date]
        );

        if (exists.length === 0)
            return res.status(404).json({ error: "Record not found" });

        // Update patient master
        await pool.query(
            `UPDATE tblPatient SET
                px_name=?, px_address=?, px_bday=?, px_type=?,
                px_yearLevel=?, px_bloodtype=?, px_allergies=?,
                px_opshistory=?, px_diseasehistory=?
             WHERE px_id=?`,
            [
                rec.px_name, rec.px_address, rec.px_bday, rec.px_type,
                rec.px_yearLevel, rec.px_bloodtype, rec.px_allergies,
                rec.px_opshistory, rec.px_diseasehistory,
                rec.id
            ]
        );

        // Update medical record
        await pool.query(
            `UPDATE tblMedicalRecord SET
                px_posture=?, px_height=?, px_weight=?, px_temp=?, px_bp=?,
                px_pr=?, px_rr=?, v_uncorrected_od=?, v_uncorrected_os=?,
                v_corrected_od=?, v_corrected_os=?, px_ears_ad=?, px_ears_as=?,
                px_nose=?, px_mouth=?, px_dental=?, px_neck=?, px_skin=?,
                px_heart=?, px_lungs=?, px_abdomen=?, px_genetalia=?,
                px_extremities=?, remarks=?, recommendations=?,
                attending_physician=?
             WHERE tblPatient_px_id=? AND record_date=?`,
            [
                rec.posture, rec.height, rec.weight, rec.temperature,
                rec.bp, rec.pr, rec.rr,
                rec.uncorrected_vision_od, rec.uncorrected_vision_os,
                rec.corrected_vision_od, rec.corrected_vision_os,
                rec.ears_ad, rec.ears_as,
                rec.nose, rec.mouth_throat, rec.dental, rec.neck, rec.skin,
                rec.heart, rec.lungs, rec.abdomen, rec.genetalia,
                rec.extremities, rec.remarks, rec.recommendations,
                rec.attending_physician,
                rec.id, rec.visit_date
            ]
        );

        res.json({ success: true });

    } catch (err) {
        console.error("UPDATE medrec record error:", err);
        res.status(500).json({ error: "Database error" });
    }
});


// ----------------------------------------------------------
// CREATE NEW MEDICAL RECORD
// ----------------------------------------------------------
app.post("/api/medrec/records/create", async (req, res) => {
    const rec = req.body;

    if (!rec.id || !rec.visit_date)
        return res.status(400).json({ error: "id and visit_date required" });

    try {
        const [dupe] = await pool.query(
            "SELECT record_id FROM tblMedicalRecord WHERE tblPatient_px_id = ? AND record_date = ? LIMIT 1",
            [rec.id, rec.visit_date]
        );

        if (dupe.length > 0)
            return res.status(409).json({ error: "Record already exists" });

        // Update patient master
        await pool.query(
            `UPDATE tblPatient SET
                px_name=?, px_address=?, px_bday=?, px_type=?,
                px_yearLevel=?, px_bloodtype=?, px_allergies=?,
                px_opshistory=?, px_diseasehistory=?
             WHERE px_id=?`,
            [
                rec.px_name, rec.px_address, rec.px_bday, rec.px_type,
                rec.px_yearLevel, rec.px_bloodtype, rec.px_allergies,
                rec.px_opshistory, rec.px_diseasehistory,
                rec.id
            ]
        );

        // Insert record
        await pool.query(
            `INSERT INTO tblMedicalRecord
             (tblPatient_px_id, record_date,
              px_posture, px_height, px_weight,
              px_temp, px_bp, px_pr, px_rr,
              v_uncorrected_od, v_uncorrected_os,
              v_corrected_od, v_corrected_os,
              px_ears_ad, px_ears_as, px_nose, px_mouth, px_dental,
              px_neck, px_skin, px_heart, px_lungs, px_abdomen,
              px_genetalia, px_extremities,
              remarks, recommendations, attending_physician)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [
                rec.id, rec.visit_date,
                rec.posture, rec.height, rec.weight,
                rec.temperature, rec.bp, rec.pr, rec.rr,
                rec.uncorrected_vision_od, rec.uncorrected_vision_os,
                rec.corrected_vision_od, rec.corrected_vision_os,
                rec.ears_ad, rec.ears_as, rec.nose, rec.mouth_throat,
                rec.dental, rec.neck, rec.skin, rec.heart, rec.lungs,
                rec.abdomen, rec.genetalia, rec.extremities,
                rec.remarks, rec.recommendations, rec.attending_physician
            ]
        );

        // Return updated visit list
        const [visits] = await pool.query(
            "SELECT record_date FROM tblMedicalRecord WHERE tblPatient_px_id = ? ORDER BY record_date DESC",
            [rec.id]
        );

        res.json({
            success: true,
            visits: visits.map(v => v.record_date)
        });

    } catch (err) {
        console.error("CREATE medrec record error:", err);
        res.status(500).json({ error: "Database error" });
    }
});


// ---------------------------
// INVENTORY API
// ---------------------------

// Get all items (join item info + stock)
app.get("/api/inventory/items", async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT 
        i.item_id, i.item_name, i.item_brand, i.item_dosage,
        i.item_desc, i.item_category, i.item_expiration,
        IFNULL(s.stock_qty, 0) AS stock_qty,
        IFNULL(s.stock_status, '') AS stock_status
      FROM tblItemInfo i
      LEFT JOIN tblClinicStock s ON s.tblItemInfo_item_id = i.item_id
      ORDER BY i.item_name ASC
    `);
    res.json(rows);
  } catch (err) {
    console.error("GET inventory items error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// Add new item (item info + initial stock)
// Body: { item_id, item_name, item_brand, item_dosage, item_desc, item_category, item_expiration, initial_qty }
app.post("/api/inventory/items/add", async (req, res) => {
  const d = req.body;
  try {
    // Insert item master
    await pool.query(
      `INSERT INTO tblItemInfo 
        (item_id, item_name, item_brand, item_dosage, item_desc, item_category, item_expiration)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        d.item_id, d.item_name, d.item_brand, d.item_dosage || "",
        d.item_desc || "", d.item_category || "", d.item_expiration || ""
      ]
    );

    // Create/Insert stock row (one row per item assumed)
    const initQty = Number.isFinite(+d.initial_qty) ? parseInt(d.initial_qty, 10) : 0;
    const status = initQty === 0 ? "Out of Stock" : ""; // frontend computes badges; we keep status minimal

    await pool.query(
      `INSERT INTO tblClinicStock (stock_qty, stock_status, tblItemInfo_item_id)
       VALUES (?, ?, ?)`,
      [initQty, status, d.item_id]
    );

    res.json({ success: true });
  } catch (err) {
    console.error("POST inventory add error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// Update item master (not quantity)
// Body: { item_name, item_brand, item_dosage, item_desc, item_category, item_expiration }
app.put("/api/inventory/items/update/:id", async (req, res) => {
  const id = req.params.id;
  const d = req.body;
  try {
    await pool.query(
      `UPDATE tblItemInfo SET
         item_name=?, item_brand=?, item_dosage=?, item_desc=?, item_category=?, item_expiration=?
       WHERE item_id=?`,
      [
        d.item_name, d.item_brand, d.item_dosage || "", d.item_desc || "",
        d.item_category || "", d.item_expiration || "", id
      ]
    );
    res.json({ success: true });
  } catch (err) {
    console.error("PUT inventory update error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// Delete item (hard delete item + stock row)
// NOTE: If you prefer soft-delete, we can change to a flag instead
// Delete item (safe delete with existence check)
app.delete("/api/inventory/items/delete/:id", async (req, res) => {
  const id = req.params.id;

  try {
    // 1. Check if item exists
    const [exists] = await pool.query(
      "SELECT item_id FROM tblItemInfo WHERE item_id = ? LIMIT 1",
      [id]
    );

    if (exists.length === 0) {
      return res.status(404).json({
        success: false,
        error: "Item does not exist or was already deleted."
      });
    }

    // 2. Delete logs FIRST (because of foreign key constraint)
    await pool.query(
      "DELETE FROM tblInventoryLogs WHERE tblItemInfo_item_id = ?",
      [id]
    );

    // 3. Delete stock row
    await pool.query(
      "DELETE FROM tblClinicStock WHERE tblItemInfo_item_id = ?",
      [id]
    );

    // 4. Delete item info
    await pool.query(
      "DELETE FROM tblItemInfo WHERE item_id = ?",
      [id]
    );

    res.json({ success: true });

  } catch (err) {
    console.error("DELETE inventory item error:", err);
    res.status(500).json({ success: false, error: "Database error." });
  }
});


/*
  Update stock quantity
  PUT /api/inventory/items/stock/:id
  Body: { change: -5 }   // negative to decrease, positive to increase
  Optional body: { reason: "manual adjustment" }
*/
app.put("/api/inventory/items/stock/:id", async (req, res) => {
  const itemId = req.params.id;
  const change = parseInt(req.body.change, 10);
  const reason = req.body.reason || null;

  if (!Number.isFinite(change)) {
    return res.status(400).json({ error: "Invalid 'change' value (must be integer)" });
  }

  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();

    // Get current stock (lock row)
    const [stockRows] = await conn.query(
      "SELECT stock_id, stock_qty FROM tblClinicStock WHERE tblItemInfo_item_id = ? FOR UPDATE",
      [itemId]
    );

    if (stockRows.length === 0) {
      // No stock row found for this item
      await conn.rollback();
      conn.release();
      return res.status(404).json({ error: "Item stock not found" });
    }

    const currentQty = parseInt(stockRows[0].stock_qty, 10) || 0;
    const newQty = currentQty + change;

    if (newQty < 0) {
      await conn.rollback();
      conn.release();
      return res.status(400).json({ error: "Insufficient stock (would become negative)" });
    }

    // Update stock quantity
    await conn.query(
      "UPDATE tblClinicStock SET stock_qty = ?, stock_status = ? WHERE tblItemInfo_item_id = ?",
      [newQty, (newQty === 0 ? "Out of Stock" : ""), itemId]
    );

    // Prepare log fields
    const logTimestamp = new Date().toISOString().split("T")[0];   // YYYY-MM-DD
    const logType = change > 0 ? "increase" : "decrease";
    const logQtyChange = Math.abs(change);

    // Try to insert the log including a 'log_remaining' column (some schemas may include it).
    // If that fails because the column doesn't exist, fallback to an insert without it.
    try {
      await conn.query(
        `INSERT INTO tblInventoryLogs 
          (log_timestamp, log_type, log_qty_change, log_remaining, tblItemInfo_item_id)
         VALUES (?, ?, ?, ?, ?)`,
        [logTimestamp, logType, logQtyChange, newQty, itemId]
      );
    } catch (insertErr) {
      // Fallback: insert without log_remaining if the column does not exist
      await conn.query(
        `INSERT INTO tblInventoryLogs 
          (log_timestamp, log_type, log_qty_change, tblItemInfo_item_id)
         VALUES (?, ?, ?, ?)`,
        [logTimestamp, logType, logQtyChange, itemId]
      );
    }

    await conn.commit();

    // Return updated item (info + stock)
    const [updated] = await pool.query(`
      SELECT i.item_id, i.item_name, i.item_brand, i.item_dosage,
             i.item_desc, i.item_category, i.item_expiration,
             s.stock_qty, s.stock_status
      FROM tblItemInfo i
      LEFT JOIN tblClinicStock s ON s.tblItemInfo_item_id = i.item_id
      WHERE i.item_id = ?
      LIMIT 1
    `, [itemId]);

    conn.release();
    res.json({ success: true, item: updated[0] });
  } catch (err) {
    if (conn) {
      try { await conn.rollback(); } catch(e) { /* ignore */ }
      conn.release();
    }
    console.error("PUT inventory stock error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// Get all logs (optionally ?limit=xx)
app.get("/api/inventory/logs", async (req, res) => {
  const limit = parseInt(req.query.limit, 10) || 500;
  try {
    const [rows] = await pool.query(`
      SELECT 
        l.log_id, l.log_timestamp, l.log_type, l.log_qty_change,
        l.log_remaining, l.tblItemInfo_item_id,
        i.item_name, i.item_brand
      FROM tblInventoryLogs l
      LEFT JOIN tblItemInfo i ON i.item_id = l.tblItemInfo_item_id
      ORDER BY l.log_id DESC
      LIMIT ?
    `, [limit]);
    res.json(rows);
  } catch (err) {
    console.error("GET inventory logs error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// Get logs for a specific item id
app.get("/api/inventory/logs/:id", async (req, res) => {
  const id = req.params.id;
  try {
    const [rows] = await pool.query(`
      SELECT 
        l.log_id, l.log_timestamp, l.log_type, l.log_qty_change,
        l.log_remaining, l.tblItemInfo_item_id,
        i.item_name, i.item_brand
      FROM tblInventoryLogs l
      LEFT JOIN tblItemInfo i ON i.item_id = l.tblItemInfo_item_id
      WHERE l.tblItemInfo_item_id = ?
      ORDER BY l.log_id DESC
    `, [id]);
    res.json(rows);
  } catch (err) {
    console.error("GET inventory logs by id error:", err);
    res.status(500).json({ error: "Database error" });
  }
});
// GET single item by ID (mobile scanner)
app.get("/api/inventory/item/:id", async (req, res) => {
  const id = req.params.id;

  try {
    const [rows] = await pool.query(`
      SELECT 
        i.item_id, i.item_name, i.item_brand, i.item_dosage,
        i.item_desc, i.item_category, i.item_expiration,
        s.stock_qty
      FROM tblItemInfo i
      LEFT JOIN tblClinicStock s 
      ON s.tblItemInfo_item_id = i.item_id
      WHERE i.item_id = ?
      LIMIT 1
    `, [id]);

    if (rows.length === 0)
      return res.status(404).json({ error: "Item not found" });

    res.json(rows[0]);

  } catch (err) {
    console.error("GET inventory item error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// GET single item by ID (mobile scanner)
app.get("/api/inventory/item/search", async (req, res) => {
  const id = req.body.id;

  try {
    const [rows] = await pool.query(`
      SELECT 
        i.item_id, i.item_name, i.item_brand, i.item_dosage,
        i.item_desc, i.item_category, i.item_expiration,
        s.stock_qty
      FROM tblItemInfo i
      LEFT JOIN tblClinicStock s 
      ON s.tblItemInfo_item_id = i.item_id
      WHERE i.item_id = ?
      LIMIT 1
    `, [id]);

    if (rows.length === 0)
      return res.status(404).json({ error: "Item not found" });

    res.json(rows[0]);

  } catch (err) {
    console.error("GET inventory item error:", err);
    res.status(500).json({ error: "Database error" });
  }
});


app.get("/api/dashboard/patients/today", async (req, res) => {
  const today = new Date().toISOString().split('T')[0];
  try {
    const [rows] = await pool.query(`
      SELECT COUNT(*) AS totalPatients
      FROM tblQueue
    `);
    res.json(rows);
  } catch (err) {
    console.error("GET inventory logs by id error:", err);
    res.status(500).json({ error: "Database error" });
  }

});
app.get("/api/dashboard/items/lowstock", async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT stock_qty
      FROM tblClinicStock
      WHERE stock_qty < 50
    `);
    res.json(rows);
  } catch (err) {
    console.error("GET inventory logs by id error:", err);
    res.status(500).json({ error: "Database error" });
  }

});
app.get("/api/dashboard/appt/today", async (req, res) => {
  const todayPH = new Date().toLocaleString("en-US", { timeZone: "Asia/Manila" });
  const [month, day, year] = todayPH.split(",")[0].split("/");
  const today = `${year}-${month.padStart(2,"0")}-${day.padStart(2,"0")}`;

  try {
    const [rows] = await pool.query(`
      SELECT COUNT(*) AS totalAppt
      FROM tblAppointment
      WHERE appt_date = ?
    `,[today]);
    res.json(rows);
  } catch (err) {
    console.error("GET inventory logs by id error:", err);
    res.status(500).json({ error: "Database error" });
  }

});

// ============================================================
// DASHBOARD CHARTS USING tblVisitLog
// ============================================================
app.get("/api/dashboard/charts", async (req, res) => {
    const { start, end } = req.query;

    if (!start || !end)
        return res.status(400).json({ error: "start and end date required" });

    try {
        // ----------------------------------------------
        // 1. COMMON REASONS FOR VISITS (VisitLog)
        // ----------------------------------------------
        const [reasons] = await pool.query(
            `SELECT visit_reason AS reason, COUNT(*) AS count
             FROM tblVisitLog
             WHERE visit_date BETWEEN ? AND ?
             GROUP BY visit_reason
             ORDER BY count DESC
             LIMIT 12`,
            [start, end]
        );


        // ----------------------------------------------
        // 2. VISITS PER DAY (VisitLog)
        // ----------------------------------------------
        const [visitsPerDay] = await pool.query(
            `SELECT visit_date AS date, COUNT(*) AS count
             FROM tblVisitLog
             WHERE visit_date BETWEEN ?
             AND ?
             GROUP BY visit_date
             ORDER BY visit_date ASC`,
            [start, end]
        );


        // ----------------------------------------------
        // 3. DEPARTMENT COUNTS (VisitLog + Patient)
        // ----------------------------------------------
        const [deptCounts] = await pool.query(
            `SELECT p.px_dept AS dept, COUNT(*) AS count
             FROM tblVisitLog v
             INNER JOIN tblPatient p ON p.px_id = v.tblPatient_px_id
             WHERE v.visit_date BETWEEN ? AND ?
             GROUP BY p.px_dept
             ORDER BY count DESC`,
            [start, end]
        );


        // ----------------------------------------------
        // 4. GENDER DISTRIBUTION (VisitLog + Patient)
        // ----------------------------------------------
        const [genderCounts] = await pool.query(
            `SELECT p.px_sex AS gender, COUNT(*) AS count
             FROM tblVisitLog v
             INNER JOIN tblPatient p ON p.px_id = v.tblPatient_px_id
             WHERE v.visit_date BETWEEN ? AND ?
             GROUP BY p.px_sex`,
            [start, end]
        );


        // ----------------------------------------------
        // 5. USED MEDICINES (Already Correct)
        // ----------------------------------------------
        const [usedMedicines] = await pool.query(
            `SELECT i.item_name, SUM(l.log_qty_change) AS used
            FROM tblInventoryLogs l
            LEFT JOIN tblItemInfo i ON i.item_id = l.tblItemInfo_item_id
            WHERE l.log_type = 'decrease'
            AND DATE(l.log_timestamp) BETWEEN ? AND ?
            GROUP BY i.item_name
            ORDER BY used DESC
            LIMIT 12`,
            [start, end]
        );


        return res.json({
            reasons,
            usedMedicines,
            visitsPerDay,
            deptCounts,
            genderCounts
        });

    } catch (err) {
        console.error("charts error:", err);
        res.status(500).json({ error: "Database error" });
    }
});


// =============================
// LOGIN API
// =============================
app.post("/api/login", async (req, res) => {
    const { email, password } = req.body;

    try {
        const [rows] = await pool.query(
            `SELECT acc_id, acc_name, acc_bday, acc_pnum, acc_email, acc_role, acc_position 
             FROM tblAccount 
             WHERE acc_email = ? AND acc_password = ?
             LIMIT 1`,
            [email, password]
        );

        if (rows.length === 0) {
            return res.json({ success: false, message: "Invalid login" });
        }

        return res.json({
            success: true,
            user: rows[0]
        });

    } catch (err) {
        console.error("LOGIN ERROR:", err);
        res.status(500).json({ success: false, message: "Server error" });
    }
});


// ===============================
// PROFILE: Get My Profile
// ===============================
app.get("/api/profile/me", async (req, res) => {
    const userId = req.query.id;   // /api/profile/me?id=xxx

    if (!userId) return res.status(400).json({ error: "Missing user ID" });

    try {
        const [rows] = await pool.query(`
            SELECT 
                acc_id AS id,
                acc_name AS name,
                acc_email AS email,
                acc_pnum AS phone,
                acc_role AS role,
                acc_position AS position,
                acc_bday AS birthday
            FROM tblAccount
            WHERE acc_id = ?
            LIMIT 1
        `, [userId]);

        if (rows.length === 0) return res.status(404).json({ error: "User not found" });

        res.json(rows[0]);

    } catch (err) {
        console.error("PROFILE GET ERROR:", err);
        res.status(500).json({ error: "Server error" });
    }
});

// ===============================
// PROFILE: Update Info
// ===============================
app.put("/api/profile/update", async (req, res) => {
    const { id, name, email, phone, role, position, birthday } = req.body;

    try {
        await pool.query(`
            UPDATE tblAccount SET
                acc_name = ?,
                acc_email = ?,
                acc_pnum = ?,
                acc_role = ?,
                acc_position = ?,
                acc_bday = ?
            WHERE acc_id = ?
        `, [name, email, phone, role, position, birthday, id]);

        res.json({ success: true });

    } catch (err) {
        console.error("PROFILE UPDATE ERROR:", err);
        res.status(500).json({ error: "Server error" });
    }
});

// ===============================
// PROFILE: Change Password
// ===============================
app.put("/api/profile/change-password", async (req, res) => {
    const { id, oldPassword, newPassword } = req.body;

    try {
        // Verify old password
        const [rows] = await pool.query(`
            SELECT acc_password FROM tblAccount WHERE acc_id = ? LIMIT 1
        `, [id]);

        if (rows.length === 0)
            return res.status(404).json({ error: "User not found" });

        if (rows[0].acc_password !== oldPassword)
            return res.status(400).json({ error: "Old password incorrect" });

        // Update password
        await pool.query(`
            UPDATE tblAccount SET acc_password = ? WHERE acc_id = ?
        `, [newPassword, id]);

        res.json({ success: true });

    } catch (err) {
        console.error("PASSWORD CHANGE ERROR:", err);
        res.status(500).json({ error: "Server error" });
    }
});

// ===============================
// ACCOUNTS API
// ===============================

// Get all accounts
app.get("/api/accounts", async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT acc_id, acc_name, acc_bday, acc_pnum, acc_email, acc_role, acc_position, IFNULL(acc_status,1) AS acc_status
       FROM tblAccount
       ORDER BY acc_name ASC`
    );
    res.json(rows);
  } catch (err) {
    console.error("GET accounts error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// Create new account
app.post("/api/accounts", async (req, res) => {
  const d = req.body;
  try {
    // simple insert (no hashing). If you want hashing, add bcrypt here.
    await pool.query(
      `INSERT INTO tblAccount
       (acc_id, acc_name, acc_bday, acc_pnum, acc_email, acc_password, acc_role, acc_position, acc_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        d.acc_id, d.acc_name, d.acc_bday, d.acc_pnum, d.acc_email,
        d.acc_password, d.acc_role, d.acc_position
      ]
    );
    res.json({ success: true });
  } catch (err) {
    console.error("POST account error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// Update account (full update except password)
app.put("/api/accounts/:id", async (req, res) => {
  const id = req.params.id;
  const d = req.body;
  try {
    await pool.query(
      `UPDATE tblAccount SET
         acc_name = ?, acc_bday = ?, acc_pnum = ?, acc_email = ?, acc_role = ?, acc_position = ?, acc_status = ?
       WHERE acc_id = ?`,
      [
        d.acc_name, d.acc_bday, d.acc_pnum, d.acc_email, d.acc_role, d.acc_position, d.acc_status, id
      ]
    );
    res.json({ success: true });
  } catch (err) {
    console.error("PUT account error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// "Deactivate" (soft-delete) an account
app.patch("/api/accounts/:id/deactivate", async (req, res) => {
  const id = req.params.id;
  try {
    await pool.query("UPDATE tblAccount SET acc_status = 0 WHERE acc_id = ?", [id]);
    res.json({ success: true });
  } catch (err) {
    console.error("PATCH deactivate account error:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// ============================================================
// ADD VISIT LOG WHEN QUEUE ENTRY IS CREATED
// ============================================================
app.post("/visitlog/add", async (req, res) => {
    const { idNumber, reason } = req.body;

    // Get today's date in YYYY-MM-DD format
    const today = new Date().toISOString().split("T")[0];

    try {
        await pool.query(
            `INSERT INTO tblVisitLog (tblPatient_px_id, visit_reason, visit_date)
             VALUES (?, ?, ?)`,
            [idNumber, reason, today]
        );

        res.json({ success: true });
    } catch (err) {
        console.error("ADD visit log error:", err);
        res.status(500).json({ error: "Database error" });
    }
});
// =====================================================
// RESET QUEUE — DELETE ALL ROWS FROM tblQueue
// =====================================================
app.delete("/api/queue/reset", async (req, res) => {
  try {
    await pool.query("DELETE FROM tblQueue");

    // Optional: Reset AUTO_INCREMENT (clean q_id)
    await pool.query("ALTER TABLE tblQueue AUTO_INCREMENT = 1");

    res.json({ success: true });
  } catch (err) {
    console.error("RESET QUEUE ERROR:", err);
    res.status(500).json({ error: "Database error" });
  }
});

// ============================================================
// GET COMPLETE VISIT MATRIX (Patient + Visit Log Joined Data)
// ============================================================
app.get("/api/dashboard/visits", async (req, res) => {
    try {
        const [rows] = await pool.query(`
            SELECT 
                p.px_id AS id,
                p.px_name AS name,
                p.px_sex AS gender,
                p.px_dept AS department,
                v.visit_reason AS reason,
                v.visit_date AS date
            FROM tblVisitLog v
            INNER JOIN tblPatient p
                ON p.px_id = v.tblPatient_px_id
            ORDER BY v.visit_date DESC;
        `);

        res.json(rows);
    } catch (err) {
        console.error("GET visit matrix error:", err);
        res.status(500).json({ error: "Database error" });
    }
});

/// ===============================================
// DELETE a visit date (body-based)
// ===============================================
app.delete("/api/medrec/records/delete", async (req, res) => {
    const { id, visit_date } = req.body;

    if (!id || !visit_date)
        return res.status(400).json({ error: "id and visit_date required" });

    try {
        const [exists] = await pool.query(
            `SELECT record_id FROM tblMedicalRecord
             WHERE tblPatient_px_id=? AND TRIM(record_date)=TRIM(?) LIMIT 1`,
            [id, visit_date]
        );

        if (exists.length === 0)
            return res.status(404).json({ error: "Record not found" });

        await pool.query(
            `DELETE FROM tblMedicalRecord
             WHERE tblPatient_px_id=? AND TRIM(record_date)=TRIM(?)`,
            [id, visit_date]
        );

        res.json({ success: true });

    } catch (err) {
        console.error("DELETE visit error:", err);
        res.status(500).json({ error: "Database error" });
    }
});


// ===============================================
// BEv1.1 — UPDATE PATIENT MASTER RECORD
// PUT /api/medrec/patients/update
// ===============================================
app.put("/api/medrec/patients/update", async (req, res) => {
    const {
        px_id,
        px_name,
        px_email,
        px_bday,
        px_sex,
        px_contact,
        px_address,
        px_type,
        px_yearLevel,
        px_dept,
        px_course,
        px_bloodtype,
        px_allergies,
        px_diseasehistory,
        px_opshistory
    } = req.body;

    if (!px_id) {
        return res.status(400).json({ error: "px_id is required." });
    }

    try {
        const sql = `
            UPDATE tblPatient SET
                px_name = ?,
                px_email = ?,
                px_bday = ?,
                px_sex = ?,
                px_contact = ?,
                px_address = ?,
                px_type = ?,
                px_yearLevel = ?,
                px_dept = ?,
                px_course = ?,
                px_bloodtype = ?,
                px_allergies = ?,
                px_diseasehistory = ?,
                px_opshistory = ?
            WHERE px_id = ?
        `;

        await pool.query(sql, [
            px_name,
            px_email,
            px_bday,
            px_sex,
            px_contact,
            px_address,
            px_type,
            px_yearLevel,
            px_dept,
            px_course,
            px_bloodtype,
            px_allergies,
            px_diseasehistory,
            px_opshistory,
            px_id
        ]);

        // Return updated record
        const [rows] = await pool.query(
            `SELECT * FROM tblPatient WHERE px_id = ? LIMIT 1`,
            [px_id]
        );

        res.json({
            success: true,
            message: "Patient profile updated successfully.",
            patient: rows[0]
        });

    } catch (err) {
        console.error("Error updating patient profile:", err);
        res.status(500).json({ error: "Database error." });
    }
});

app.post("/api/medrec/files/add", async (req, res) => {
    const { px_id, file_name, file_url } = req.body;

    if (!px_id || !file_name || !file_url) {
        return res.status(400).json({ error: "Missing fields" });
    }

    try {
        await pool.query(
            `INSERT INTO tblMedicalRecordFile (file_path, file_name, tblPatient_px_id)
             VALUES (?, ?, ?)`,
            [file_url, file_name, px_id]
        );

        res.json({ success: true });
    } catch (err) {
        console.error("File metadata save error:", err);
        res.status(500).json({ error: "Database error" });
    }
});
app.get("/api/medrec/files/:px_id", async (req, res) => {
    const px_id = req.params.px_id;

    try {
        const [rows] = await pool.query(
            `SELECT file_id, file_name, file_path
             FROM tblMedicalRecordFile
             WHERE tblPatient_px_id = ?
             ORDER BY file_id DESC`,
            [px_id]
        );

        res.json(rows);
    } catch (err) {
        console.error("Fetch patient files error:", err);
        res.status(500).json({ error: "Database error" });
    }
});
app.delete("/api/medrec/files/delete", async (req, res) => {
    const { file_id } = req.body;

    if (!file_id) {
        return res.status(400).json({ error: "Missing file_id" });
    }

    try {
        await pool.query("DELETE FROM tblMedicalRecordFile WHERE file_id = ?", [file_id]);
        res.json({ success: true });
    } catch (err) {
        console.error("Delete file metadata error:", err);
        res.status(500).json({ error: "Database error" });
    }
});

// ===============================================
// SERVER START
// ===============================================
app.listen(process.env.PORT ||3000, () => {
  console.log("Clinic Backend v1.0 running on port ", process.env.PORT ||3000);
});
