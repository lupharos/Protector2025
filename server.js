// server.js
require("dotenv").config();
const express = require("express");
const http = require("http");
const path = require("path");
const multer = require("multer");
const fs = require("fs");
const axios = require("axios");
const FormData = require("form-data");
const socketIo = require("socket.io");
const mammoth = require("mammoth");
const net = require("net");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

// Sabit JWT token (senin istediğin şekilde)
const protector_jwt = "jwttokenTalTal";

// --- PATH yardımcıları ---
const toPosixPath = (p = "") => p.replace(/\\/g, "/");
const ensureLeadingSlash = (p = "") => (p.startsWith("/") ? p : `/${p}`);

const uploadCasb = multer({ dest: "tmp/casb_uploads" });

// ---- Uploads klasörü
const uploadsDir = path.join(__dirname, "uploads");
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const upload = multer({ dest: uploadsDir });

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ---- Build edilmiş frontend'i serve et
app.use(express.static(path.join(__dirname, "client", "dist")));

io.on("connection", (socket) => {
  socket.on("message_from_a", (data) => io.emit("message_to_b", data));
  socket.on("message_from_b", (data) => io.emit("message_to_a", data));
});

// ---- yardımcılar
const isValidIp = (ip) => net.isIP(ip) !== 0;
const isValidPort = (p) => Number.isInteger(p) && p > 0 && p <= 65535;

const DEFAULT_PROTECTOR_IP = process.env.PROTECTOR_IP || "178.33.12.188";
const DEFAULT_PROTECTOR_PORT = parseInt(process.env.PROTECTOR_PORT || "8080", 10);

// metni normalize et: UTF-8, CRLF, BOM yok, NBSP -> space
function normalizeText(s) {
  if (typeof s !== "string") return "";
  const cleaned = s
    .replace(/\u00A0/g, " ")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\n/g, "\r\n");
  return cleaned;
}

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

// ---- TCP bağlantı testi (Connection Check)
app.post("/api/ping", async (req, res) => {
  try {
    const ip = (req.body.protector_ip || "").trim();
    const port = parseInt(req.body.protector_port, 10);
    if (net.isIP(ip) === 0 || !Number.isInteger(port) || port < 1 || port > 65535) {
      return res.status(400).json({ ok: false, error: "Invalid IP/port" });
    }

    const socket = new net.Socket();
    const timeoutMs = 3000;

    const done = (payload) => {
      try { socket.destroy(); } catch {}
      res.json(payload);
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done({ ok: true, ip, port }));
    socket.once("timeout", () => done({ ok: false, ip, port, error: "timeout" }));
    socket.once("error", (err) => done({ ok: false, ip, port, error: err?.message || "connect error" }));
    socket.connect(port, ip);
  } catch (e) {
    res.status(500).json({ ok: false, error: e?.message || "unknown" });
  }
});

// ---- Web & Email (inspection/v4.0)
app.post("/api/upload", upload.single("file"), async (req, res) => {
  const tempFilesToDelete = [];
  let toList = []; // Email alıcıları (email modunda doldurulacak)

  try {
    const messageText   = req.body.message_text || "";
    const username      = req.body.username || "unknown@example.com";
    const host_name     = req.body.host_name || "unknown-host";
    const destination_url = req.body.destination_url || "https://default.local/upload";
    const destination_ip  = req.body.destination_ip  || "127.0.0.1";

    // UI'dan gelen IP/Port
    const ipFromUi   = (req.body.protector_ip || "").trim();
    const portFromUi = parseInt(req.body.protector_port, 10);
    const targetIp   = isValidIp(ipFromUi) ? ipFromUi : DEFAULT_PROTECTOR_IP;
    const targetPort = isValidPort(portFromUi) ? portFromUi : DEFAULT_PROTECTOR_PORT;
    const dlpUrl     = `http://${targetIp}:${targetPort}/inspection/v4.0`;

    // Email/Web seçimi
    const inspectionType = (req.body.inspection_type || "web").toLowerCase();

    let payloadFilePath, payloadFileName, payloadContentType, payloadSize;

    if (inspectionType === "email") {
      // ---- EMAIL MODE: RFC822 .eml oluştur ----
      const fromName = req.body.email_from_name || "ChatApp User";
      const fromAddr = req.body.email_from_addr || username;

      // DIŞTAKİ toList değişkenine atama (shadowing yok)
      toList = (req.body.email_to || "")
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);

      if (toList.length === 0) {
        return res.status(400).json({ success: false, error: "email_to is required" });
      }

      const subject   = req.body.email_subject || "No subject";
      const bodyText  = normalizeText(req.body.message_text || "");
      const dateStr   = new Date().toUTCString();
      const boundary  = "mixed-" + crypto.randomBytes(8).toString("hex");

      // EML HEADERS
      let eml =
        `From: "${fromName}" <${fromAddr}>\r\n` +
        `To: ${toList.map(a => `<${a}>`).join(", ")}\r\n` +
        `Subject: ${subject}\r\n` +
        `Date: ${dateStr}\r\n` +
        `MIME-Version: 1.0\r\n` +
        `Content-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n`;

      // TEXT PART
      if (bodyText) {
        eml += `--${boundary}\r\n` +
               `Content-Type: text/plain; charset="utf-8"\r\n` +
               `Content-Transfer-Encoding: 8bit\r\n\r\n` +
               `${bodyText}\r\n`;
      }

      // ATTACHMENT (varsa)
      if (req.file) {
        const fileBuf  = fs.readFileSync(req.file.path);
        const fileMime = req.file.mimetype || "application/octet-stream";
        const safeName = (req.file.originalname || "file.bin").replace(/["\r\n]/g, "");
        const b64      = fileBuf.toString("base64").replace(/(.{76})/g, "$1\r\n");

        eml += `--${boundary}\r\n` +
               `Content-Type: ${fileMime}; name="${safeName}"\r\n` +
               `Content-Disposition: attachment; filename="${safeName}"\r\n` +
               `Content-Transfer-Encoding: base64\r\n\r\n` +
               `${b64}\r\n`;
      }

      eml += `--${boundary}--\r\n`;

      // DOSYAYA YAZ
      const emlBuf  = Buffer.from(eml, "utf8");
      const emlName = `mail_${Date.now()}.eml`;
      const emlPath = path.join(uploadsDir, emlName);
      fs.writeFileSync(emlPath, emlBuf);
      tempFilesToDelete.push(emlPath);

      payloadFilePath    = emlPath;
      payloadFileName    = emlName;
      payloadContentType = "message/rfc822";
      payloadSize        = emlBuf.length;

      // Subject & from’u metadata’da kullanacağız
      req._emailSubject  = subject;
      req._emailFromAddr = fromAddr;

    } else {
      // ---- WEB MODE: application/http DAT oluştur ----
      const CRLF = "\r\n";
      const innerBoundary = "---------------------------" + Math.random().toString(16).slice(2);

      const innerHeaders =
        "Accept: application/json" + CRLF +
        "Cache-Control: no-cache" + CRLF +
        "X-Requested-With: XMLHttpRequest" + CRLF +
        `Content-Type: multipart/form-data; boundary=${innerBoundary}` + CRLF +
        "User-Agent: DLP-Chat-Client" + CRLF + CRLF;

      const parts = [];

      // text alanı
      if (messageText) {
        const normalized = normalizeText(messageText);
        const fieldHeader =
          `--${innerBoundary}` + CRLF +
          `Content-Disposition: form-data; name="message_text"` + CRLF + CRLF;
        parts.push(Buffer.from(fieldHeader, "utf8"));
        parts.push(Buffer.from(normalized, "utf8"));
        parts.push(Buffer.from(CRLF, "utf8"));
      }

      // dosya alanı (varsa)
      if (req.file) {
        const fileName = req.file.originalname || "upload.bin";
        const fileMime = req.file.mimetype || "application/octet-stream";
        const fileBuf  = fs.readFileSync(req.file.path);

        const fileHeader =
          `--${innerBoundary}` + CRLF +
          `Content-Disposition: form-data; name="file"; filename="${fileName}"` + CRLF +
          `Content-Type: ${fileMime}` + CRLF + CRLF;
        parts.push(Buffer.from(fileHeader, "utf8"));
        parts.push(fileBuf);
        parts.push(Buffer.from(CRLF, "utf8"));
      }

      // bitiş
      parts.push(Buffer.from(`--${innerBoundary}--` + CRLF, "utf8"));

      // DAT buffer + dosyaya yaz
      const datBuffer = Buffer.concat([Buffer.from(innerHeaders, "utf8"), ...parts]);

      const datName = `trans_0_${Date.now()}.dat`;
      const datPath = path.join(uploadsDir, datName);
      fs.writeFileSync(datPath, datBuffer);
      tempFilesToDelete.push(datPath);

      payloadFilePath    = datPath;
      payloadFileName    = datName;
      payloadContentType = "application/http";
      payloadSize        = datBuffer.length;
    }

    // === Dış multipart: metadata + payload ===
    const form = new FormData();

    // contentDescriptors (email modunda subject’i ilet)
    const cd = {
      id: "0",
      name: payloadFileName,
      item_type: "FILE",
      size_bytes: payloadSize
    };
    if (inspectionType === "email" && req._emailSubject) {
      cd.email_subject = req._emailSubject; // DLP tarafına Subject burada gider
    }
    const contentDescriptors = [cd];

    // source: email’de göndereni bildir, web’de mevcut kullanıcı
    const source =
      inspectionType === "email"
        ? {
            user_principal_name: req._emailFromAddr || username,
            user_email_address : req._emailFromAddr || username,
            host_ips: ["127.0.0.1"],
            host_name,
            user_agent: req.headers["user-agent"] || "Custom React Chat App",
            host_domain: "chat.local"
          }
        : {
            user_principal_name: username,
            host_ips: ["127.0.0.1"],
            host_name,
            user_agent: req.headers["user-agent"] || "Custom React Chat App",
            host_domain: "chat.local"
          };

    // destinations: email’de her alıcı için ayrı obje, web’de tek hedef
    const destinations =
      inspectionType === "email"
        ? toList.map(addr => ({
            destination_type: "EMAIL_ADDRESS",
            email_address: addr
          }))
        : [{
            destination_type: "WEB_APPLICATION",
            http_request_url: destination_url,
            http_request_url_hostname: destination_url.replace(/^https?:\/\//, "").split("/")[0],
            http_request_method: "POST",
            destination_address_ip: destination_ip,
            url_categories: ["247"]
          }];

    const metadata = {
      context: {
        global_message_id: "chatapp:dlp:" + Date.now(),
        client_name: inspectionType === "email" ? "FORCEPOINT_EMAIL" : "FORCEPOINT_WEB",
        data_channel: inspectionType === "email" ? "EMAIL" : "HTTPS",
        activity_type: inspectionType === "email" ? "SEND" : "UPLOAD",
        occurred_message_timestamp_utc_ms: Date.now()
      },
      contentDescriptors,
      source,
      destinations
    };

    // form parçaları
    form.append("metadata", Buffer.from(JSON.stringify(metadata)), {
      filename: inspectionType === "email" ? "EmailInspectionRequest.json" : "WebInspectionRequest.json",
      contentType: "application/json"
    });

    form.append("0", fs.createReadStream(payloadFilePath), {
      filename: payloadFileName,
      contentType: payloadContentType
    });

    // DLP’ye gönder
    const response = await axios.post(dlpUrl, form, {
      headers: form.getHeaders(),
      maxContentLength: Infinity,
      maxBodyLength: Infinity
    });

    res.json({ success: true, result: response.data });

  } catch (err) {
    console.error("Upload error:", err?.message || err);
    res.status(500).json({ success: false, error: err.message || "Unknown error" });
  } finally {
    // temp dosya temizliği
    if (req.file) { try { fs.unlinkSync(req.file.path); } catch {} }
    tempFilesToDelete.forEach((p) => { try { fs.unlinkSync(p); } catch {} });
  }
});

		
// --- Çoklu dosya CASB (CASB_API)
app.post("/api/casb-scan", uploadCasb.array("files"), async (req, res) => {
  const {
    protector_ip,
    protector_port,
    protector_jwt,              // Bearer token (sadece token string)
    casb_activity_type,         // "CREATE" | "UPLOAD" | "DOWNLOAD" | "SHARE" | "DISCOVERY"
    casb_customer_name,         // "Virtuals3curity.com"
    casb_timeout_ms,            // 200000 (ms)
    casb_cloud_app_name,        // "MyFinanceApp"
    casb_cloud_service_name,    // "MyFinanceApp"
    casb_cloud_app_id,          // "10"
    casb_sub_cloud_app_id,      // "Customers"
    force_part_content_type     // "application/http" gibi (opsiyonel)
  } = req.body;

  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ ok: false, error: "No files uploaded" });
    }

    // contentDescriptors: id ⇔ form parça adı birebir
    const contentDescriptors = req.files.map((file, idx) => {
      const stats   = fs.statSync(file.path);
      const relRaw  = file.originalname || file.filename;
      const relPosix = toPosixPath(relRaw);
      const file_path = ensureLeadingSlash(relPosix);
      const name = path.basename(relPosix);

      return {
        id: String(idx),
        name,
        item_type: "FILE",
        size_bytes: stats.size,
        file_id: JSON.stringify({ id: String(idx) }),
        file_path,
        creation_time_utc_ms: Math.floor(stats.birthtimeMs || Date.now()),
        modification_time_utc_ms: Math.floor(stats.mtimeMs || Date.now()),
        access_time_utc_ms: Math.floor(stats.atimeMs || Date.now())
      };
    });

    const metadata = {
      context: {
        global_message_id: Date.now().toString(),
        client_name: "CUSTOM_APPLICATION",
        activity_type: (casb_activity_type || "CREATE").toUpperCase(),
        data_channel: (req.body.casb_data_channel || "CASB_API"),
        occurred_message_timestamp_utc_ms: Date.now(),
        ...(casb_customer_name ? { customer_name: String(casb_customer_name) } : {}),
        ...(casb_timeout_ms ? { inspection_request_timeout_ms: Number(casb_timeout_ms) } : {})
      },
      contentDescriptors,
      source: {
        user_principal_name: "kemal@virtuals3curity.com",
        down_level_logon_name: "Virtuals3curity/kemal",
        sam_account_name: "kemal",
        user_email_address: "kemal@virtuals3curity.com",
        distinguished_name: "CN=Kemal,OU=Users,DC=virtuals3curity,DC=com",
        host_ips: ["157.167.3.2"],
        user_agent: req.get("user-agent") || "Mozilla/5.0",
        host_domain: "virtuals3curity.com"
      },
      destinations: [{
        destination_type: "CLOUD_APPLICATION",
        cloud_application_name: casb_cloud_app_name || "MyFinanceApp",
        cloud_service_name:   casb_cloud_service_name || casb_cloud_app_name || "MyFinanceApp",
        cloud_application_id: casb_cloud_app_id || "10",
        sub_cloud_application_id: casb_sub_cloud_app_id || "Customers"
      }]
    };

    const form = new FormData();
    form.append("metadata", Buffer.from(JSON.stringify(metadata)), {
      filename: "CASB_API.json",
      contentType: "application/json"
    });

    // Parça adı = id ("0","1",...)
    req.files.forEach((file, idx) => {
      const partName = String(idx);
      const filename = path.basename(file.originalname || file.filename);
      form.append(partName, fs.createReadStream(file.path), {
        filename,
        contentType: force_part_content_type || file.mimetype || "application/octet-stream"
      });
    });


		const protectorUrl = `http://${protector_ip}:${protector_port}/inspection/v4.0`;
		const response = await axios.post(protectorUrl, form, {
		  headers: {
			...form.getHeaders(),
			Authorization: `Bearer ${protector_jwt}` // Her zaman bu gidecek
		  },
		  maxContentLength: Infinity,
		  maxBodyLength: Infinity,
		  timeout: 30000
		});

    // temp temizliği
    req.files.forEach(f => { try { fs.unlinkSync(f.path); } catch {} });

    res.json({ ok: true, dlp_response: response.data });
  } catch (err) {
    console.error("CASB scan error:", err?.message || err);
    if (req.files) req.files.forEach(f => { try { fs.unlinkSync(f.path); } catch {} });
    res.status(500).json({ ok: false, error: err.message });
  }
});

// --- Dosya-bazlı CASB (CASB_API / per-file)
const uploadOne = multer({ dest: "tmp/casb_uploads_one" });

app.post("/api/casb-scan-per-file", uploadOne.single("file"), async (req, res) => {
  const {
    protector_ip,
    protector_port,
    relative_path,
    protector_jwt,
    casb_activity_type,
    casb_customer_name,
    casb_timeout_ms,
    casb_cloud_app_name,
    casb_cloud_service_name,
    casb_cloud_app_id,
    casb_sub_cloud_app_id,
    force_part_content_type
  } = req.body;

  if (!req.file) return res.status(400).json({ ok: false, error: "No file" });

  try {
    const stats    = fs.statSync(req.file.path);
    const relRaw   = relative_path || req.file.originalname || req.file.filename;
    const relPosix = toPosixPath(relRaw);
    const name     = path.basename(relPosix);
    const file_path = ensureLeadingSlash(relPosix);

    const contentDescriptors = [{
      id: "0",
      name,
      item_type: "FILE",
      size_bytes: stats.size,
      file_id: JSON.stringify({ id: "0" }),
      file_path,
      creation_time_utc_ms: Math.floor(stats.birthtimeMs || Date.now()),
      modification_time_utc_ms: Math.floor(stats.mtimeMs || Date.now()),
      access_time_utc_ms: Math.floor(stats.atimeMs || Date.now())
    }];

    const metadata = {
      context: {
        global_message_id: "casb:" + Date.now(),
        client_name: "CUSTOM_APPLICATION",
        data_channel: (req.body.casb_data_channel || "CASB_API"),
        activity_type: (casb_activity_type || "CREATE").toUpperCase(),
        occurred_message_timestamp_utc_ms: Date.now(),
        ...(casb_customer_name ? { customer_name: String(casb_customer_name) } : {}),
        ...(casb_timeout_ms ? { inspection_request_timeout_ms: Number(casb_timeout_ms) } : {})
      },
      contentDescriptors,
      source: {
        user_principal_name: "kemal@virtuals3curity.com",
        down_level_logon_name: "Virtuals3curity/kemal",
        sam_account_name: "kemal",
        user_email_address: "kemal@virtuals3curity.com",
        distinguished_name: "CN=Kemal,OU=Users,DC=virtuals3curity,DC=com",
        host_ips: ["157.167.3.2"],
        user_agent: req.get("user-agent") || "Mozilla/5.0",
        host_domain: "virtuals3curity.com"
      },
      destinations: [{
        destination_type: "CLOUD_APPLICATION",
        cloud_application_name: casb_cloud_app_name || "MyFinanceApp",
        cloud_service_name:   casb_cloud_service_name || casb_cloud_app_name || "MyFinanceApp",
        cloud_application_id: casb_cloud_app_id || "10",
        sub_cloud_application_id: casb_sub_cloud_app_id || "Customers"
      }]
    };

    const form = new FormData();
    form.append("metadata", Buffer.from(JSON.stringify(metadata)), {
      filename: "CASB_API.json",
      contentType: "application/json"
    });
    form.append("0", fs.createReadStream(req.file.path), {
      filename: name,
      contentType: force_part_content_type || req.file.mimetype || "application/octet-stream"
    });

		const protectorUrl = `http://${protector_ip}:${protector_port}/inspection/v4.0`;
		const response = await axios.post(protectorUrl, form, {
		  headers: {
			...form.getHeaders(),
			Authorization: `Bearer ${protector_jwt}` // Her zaman bu gidecek
		  },
		  maxContentLength: Infinity,
		  maxBodyLength: Infinity,
		  timeout: 30000
		});

    res.json({ ok: true, relative_path: relPosix, dlp_response: response.data });
  } catch (err) {
    console.error("CASB per-file error:", err?.message || err);
    res.status(500).json({ ok: false, error: err.message });
  } finally {
    try { fs.unlinkSync(req.file.path); } catch {}
  }
});

// ---- SPA fallback
app.use((req, res) => {
  res.sendFile(path.join(__dirname, "client", "dist", "index.html"));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server listening on http://localhost:${PORT}`));
