import React, { useState, useEffect, useRef } from "react";
import io from "socket.io-client";
import axios from "axios";
import Swal from "sweetalert2";
import "./App.css";

const socket = io();

function App() {
  const [activeTab, setActiveTab] = useState("Web"); // Web | Email | CASB

  // Chat state
  const [messageA, setMessageA] = useState("");
  const [messageB, setMessageB] = useState("");
  const [chatA, setChatA] = useState([]);
  const [chatB, setChatB] = useState([]);
  const [fileA, setFileA] = useState(null);
  const [fileB, setFileB] = useState(null);
  const [fileNameA, setFileNameA] = useState("");
  const [fileNameB, setFileNameB] = useState("");
  const [dlpResult, setDlpResult] = useState(null);

  // Email form state
  const [emailTo, setEmailTo] = useState("");
  const [emailSubject, setEmailSubject] = useState("ChatApp message");
  const [emailFromName, setEmailFromName] = useState("ChatApp User");
  const [emailFromAddr, setEmailFromAddr] = useState("user@example.com");
  const [emailBody, setEmailBody] = useState("");

  // CASB basics
  const [casbFiles, setCasbFiles] = useState([]);
  const [casbItems, setCasbItems] = useState([]); // { path, status: 'idle|scanning|ok|fail', result? }
  const [showCasbAdvanced, setShowCasbAdvanced] = useState(false);

  // CASB Advanced (persisted)
  const [casbJwt, setCasbJwt] = useState(localStorage.getItem("casb_jwt") || "");
  const [casbActivity, setCasbActivity] = useState(localStorage.getItem("casb_activity") || "CREATE");
  const [casbCustomerName, setCasbCustomerName] = useState(localStorage.getItem("casb_customer") || "");
  const [casbTimeoutMs, setCasbTimeoutMs] = useState(localStorage.getItem("casb_timeout") || "200000");
  const [casbCloudAppName, setCasbCloudAppName] = useState(localStorage.getItem("casb_app_name") || "MyFinanceApp");
  const [casbCloudServiceName, setCasbCloudServiceName] = useState(localStorage.getItem("casb_service_name") || "MyFinanceApp");
  const [casbCloudAppId, setCasbCloudAppId] = useState(localStorage.getItem("casb_app_id") || "10");
  const [casbSubCloudAppId, setCasbSubCloudAppId] = useState(localStorage.getItem("casb_sub_app_id") || "Customers");

	// Data Channel: CASB_API | CASB_REAL_TIME
	const [casbDataChannel, setCasbDataChannel] = useState(
	  localStorage.getItem("casb_data_channel") || "CASB_API"
	);

	// Kanal bazlı activity seçenekleri
	const CASB_API_ACTIVITIES = [
	  "CREATE",
	  "MODIFY",
	  "DOWNLOAD",
	  "EXTERNAL_SHARE",
	  "INTERNAL_SHARE",
	  "PUBLIC_SHARE",
	];
	const CASB_RT_ACTIVITIES = ["UPLOAD", "DOWNLOAD"];

	// Kanal değişince activity’yi uygun ilk değere çek
	useEffect(() => {
	  const validList =
		casbDataChannel === "CASB_API" ? CASB_API_ACTIVITIES : CASB_RT_ACTIVITIES;
	  if (!validList.includes(casbActivity)) {
		setCasbActivity(validList[0]);
	  }
	  // persist de edelim
	  localStorage.setItem("casb_data_channel", casbDataChannel);
	  localStorage.setItem("casb_activity", validList[0]);
	  // eslint-disable-next-line react-hooks/exhaustive-deps
	}, [casbDataChannel]);

	// Persist fonksiyonuna data channel’ı da ekle
	const persistCasbAdvanced = () => {
	  localStorage.setItem("casb_jwt", casbJwt);
	  localStorage.setItem("casb_activity", casbActivity);
	  localStorage.setItem("casb_customer", casbCustomerName);
	  localStorage.setItem("casb_timeout", casbTimeoutMs);
	  localStorage.setItem("casb_app_name", casbCloudAppName);
	  localStorage.setItem("casb_service_name", casbCloudServiceName);
	  localStorage.setItem("casb_app_id", casbCloudAppId);
	  localStorage.setItem("casb_sub_app_id", casbSubCloudAppId);
	  localStorage.setItem("casb_data_channel", casbDataChannel);
	};

		// component içi (hooks bölümüne ekle)
		const casbFolderInputRef = useRef(null);

		const formatBytes = (bytes) => {
		  if (!bytes && bytes !== 0) return "-";
		  const units = ["B","KB","MB","GB","TB"];
		  let i = 0, n = Number(bytes);
		  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
		  return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
		};

		const totalSize = casbFiles.reduce((s,f)=> s + (f.size || 0), 0);


		// Yardımcı: DLP sonucu "matched" mı?
		const isMatched = (res) => {
		  const r = res?.dlp_response || res; // bazı yerlerde direkt dlp_response dönebilir
		  if (!r || typeof r !== "object") return false;

		  // 1) resolution alanı
		  if (typeof r.resolution === "string" && r.resolution.toUpperCase() === "MATCHED") return true;

		  // 2) violations dizisi
		  if (Array.isArray(r.violations) && r.violations.length > 0) return true;

		  // 3) toplam eşleşme sayısı
		  if (typeof r.max_number_of_matches === "number" && r.max_number_of_matches > 0) return true;

		  return false;
		};
		
  // Protector settings
  const [protectorIp, setProtectorIp] = useState(localStorage.getItem("protector_ip") || "178.33.12.188");
  const [protectorPort, setProtectorPort] = useState(localStorage.getItem("protector_port") || "8080");
  const [showSettings, setShowSettings] = useState(false);
  const [checkBusy, setCheckBusy] = useState(false);
  const [checkResult, setCheckResult] = useState(null);

  const fileInputA = useRef();
  const fileInputB = useRef();

  useEffect(() => {
    socket.on("message_to_b", (data) => setChatB((prev) => [...prev, { from: "A", ...data }]));
    socket.on("message_to_a", (data) => setChatA((prev) => [...prev, { from: "B", ...data }]));
    return () => {
      socket.off("message_to_b");
      socket.off("message_to_a");
    };
  }, []);

  const checkConnection = async () => {
    setCheckBusy(true);
    setCheckResult(null);
    try {
      const { data } = await axios.post("/api/ping", {
        protector_ip: protectorIp,
        protector_port: protectorPort,
      });
      setCheckResult({ ok: !!data.ok, error: data.error });
    } catch (e) {
      setCheckResult({ ok: false, error: e?.message || "request failed" });
    } finally {
      setCheckBusy(false);
    }
  };

  const saveSettings = async () => {
    if (!protectorIp.trim() || !protectorPort) {
      await Swal.fire({ icon: "warning", title: "Missing Data", text: "Both IP and Port must be provided." });
      return;
    }
    localStorage.setItem("protector_ip", protectorIp.trim());
    localStorage.setItem("protector_port", String(protectorPort).trim());
    await Swal.fire({ icon: "success", title: "Saved", text: "Protector IP and Port have been updated." });
    setShowSettings(false);
  };

  const handleSend = async (sender, inspectionType = "web") => {
    const text = sender === "A" ? messageA : messageB;
    const file = sender === "A" ? fileA : fileB;
    const hasText = inspectionType === "email" ? !!emailBody : !!text;

    const username =
      inspectionType === "email" ? (emailFromAddr || "unknown@example.com") : (sender === "A" ? "userA@example.com" : "userB@example.com");

    const fileInputRef = sender === "A" ? fileInputA : fileInputB;
    if (!hasText && !file) return;

    const formData = new FormData();
    formData.append("username", username);
    formData.append("host_name", "ChatApp");
    formData.append("destination_url", "https://chat.local/upload");
    formData.append("destination_ip", "127.0.0.1");
    formData.append("protector_ip", protectorIp);
    formData.append("protector_port", protectorPort);
    formData.append("inspection_type", inspectionType);

    if (inspectionType === "email") {
      formData.append("email_to", emailTo);
      formData.append("email_subject", emailSubject);
      formData.append("email_from_name", emailFromName);
      formData.append("email_from_addr", emailFromAddr);
      formData.append("message_text", emailBody);
    } else {
      if (text) formData.append("message_text", text);
    }

    if (file) {
      formData.append("file", file);
    }

    try {
      const res = await axios.post("/api/upload", formData, { headers: { "Content-Type": "multipart/form-data" } });
      setDlpResult(res.data.result);

      const isBlocked = res.data.result?.actions?.some((a) => a.action_type === "Block");
      if (isBlocked) {
        await Swal.fire({ icon: "error", title: "Blocked by DLP", text: "🚫 The message has been blocked by Forcepoint DLP." });

        const warningPayload = { text: "🚫 A message or file has been blocked by Forcepoint DLP.", fileName: null, blocked: true };
        socket.emit(sender === "A" ? "message_from_a" : "message_from_b", warningPayload);

        if (sender === "A") {
          setFileA(null);
          setFileNameA("");
          if (fileInputA.current) fileInputA.current.value = "";
        } else {
          setFileB(null);
          setFileNameB("");
          if (fileInputB.current) fileInputB.current.value = "";
        }
        return;
      }
    } catch (error) {
      console.error("Upload error:", error);
      await Swal.fire({ icon: "error", title: "Upload Failed", text: "An error occurred while sending data to the server." });
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    const payload = { text, fileName: file?.name || null };
    socket.emit(sender === "A" ? "message_from_a" : "message_from_b", payload);
    (sender === "A" ? setChatA : setChatB)((prev) => [...prev, { from: sender, ...payload }]);

    if (sender === "A") {
      setMessageA("");
      setFileA(null);
      setFileNameA("");
      if (fileInputA.current) fileInputA.current.value = "";
    } else {
      setMessageB("");
      setFileB(null);
      setFileNameB("");
      if (fileInputB.current) fileInputB.current.value = "";
    }
  };

  const handleFolderSelect = (e) => {
    const files = Array.from(e.target.files);
    setCasbFiles(files);
    setCasbItems(
      files.map((f) => ({
        path: f.webkitRelativePath || f.name,
        status: "idle",
        result: null,
      }))
    );
  };

  const handleCasbScan = async () => {
    if (!casbFiles.length) {
      alert("Please select a folder first");
      return;
    }

    const itemsCopy = [...casbItems];

    for (let i = 0; i < casbFiles.length; i++) {
      const file = casbFiles[i];

      itemsCopy[i] = { ...itemsCopy[i], status: "scanning" };
      setCasbItems([...itemsCopy]);

      const fd = new FormData();
      // Required protector info
      fd.append("protector_ip", protectorIp);
      fd.append("protector_port", protectorPort);

      // Advanced (CASB_API ile tam uyum)
		if (casbJwt) fd.append("protector_jwt", casbJwt);
		fd.append("casb_data_channel", casbDataChannel);  // <— YENİ
		fd.append("casb_activity_type", casbActivity || "CREATE");
		if (casbCustomerName) fd.append("casb_customer_name", casbCustomerName);
		if (casbTimeoutMs) fd.append("casb_timeout_ms", casbTimeoutMs);
		if (casbCloudAppName) fd.append("casb_cloud_app_name", casbCloudAppName);
		if (casbCloudServiceName) fd.append("casb_cloud_service_name", casbCloudServiceName);
		if (casbCloudAppId) fd.append("casb_cloud_app_id", casbCloudAppId);
		if (casbSubCloudAppId) fd.append("casb_sub_cloud_app_id", casbSubCloudAppId);

      // cURL davranışına eş—sabit application/http
      fd.append("force_part_content_type", "application/http");

      // dosya + relative path
      fd.append("relative_path", file.webkitRelativePath || file.name);
      fd.append("file", file, file.name);

      try {
        const res = await axios.post("/api/casb-scan-per-file", fd, {
          headers: { "Content-Type": "multipart/form-data" },
        });

        itemsCopy[i] = {
          ...itemsCopy[i],
          status: res.data?.ok ? "ok" : "fail",
          result: res.data,
        };
      } catch (err) {
        itemsCopy[i] = {
          ...itemsCopy[i],
          status: "fail",
          result: { error: err.response?.data?.error || err.message },
        };
      }

      setCasbItems([...itemsCopy]);
    }
  };

  return (
    <>
      {/* Topbar */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">🔐</div>
          <div className="brand-text">
            <div className="brand-title">Forcepoint Protector API Demonstration Tool</div>
            <div className="brand-sub">Real-Time Inspection</div>
          </div>
        </div>
        <div className="topbar-actions">
          <div className="endpoint">
            <span className="endpoint-label">Protector:</span>
            <span className="endpoint-value">
              {protectorIp}:{protectorPort}
            </span>
          </div>
          <button className="btn outline" onClick={() => setShowSettings((v) => !v)}>
            Settings
          </button>
        </div>
      </header>

      {/* Settings Panel */}
      <div className={`settings-panel ${showSettings ? "open" : ""}`}>
        <div className="settings-card">
          <div className="settings-header">
            <h3>Protector Settings</h3>
            <button className="icon-btn close" onClick={() => setShowSettings(false)}>✕</button>
          </div>
          <div className="settings-form">
            <div className="form-field">
              <label>Protector IP</label>
              <input type="text" value={protectorIp} onChange={(e) => setProtectorIp(e.target.value)} />
            </div>
            <div className="form-field">
              <label>Port</label>
              <input type="number" value={protectorPort} onChange={(e) => setProtectorPort(e.target.value)} />
            </div>
            <div className="form-field fullrow">
              <div className="check-row">
                <button className="btn secondary" onClick={checkConnection} disabled={checkBusy}>
                  {checkBusy ? "Checking..." : "Check Connection"}
                </button>
                {checkResult && (
                  <span className={`status-badge ${checkResult.ok ? "ok" : "fail"}`}>
                    {checkResult.ok ? "Connected" : `No access${checkResult.error ? ` (${checkResult.error})` : ""}`}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="settings-actions">
            <button className="btn ghost" onClick={() => setShowSettings(false)}>Cancel</button>
            <button className="btn primary" onClick={saveSettings}>Save</button>
          </div>
        </div>
      </div>

      {/* Page Content */}
      <main className="page">
        <h1>Real-Time Chat & File DLP Check</h1>

        {/* Tabs */}
        <div className="tabs">
          <button className={`tab-btn ${activeTab === "Web" ? "active" : ""}`} onClick={() => setActiveTab("Web")}>Web</button>
          <button className={`tab-btn ${activeTab === "Email" ? "active" : ""}`} onClick={() => setActiveTab("Email")}>Email</button>
          <button className={`tab-btn ${activeTab === "CASB" ? "active" : ""}`} onClick={() => setActiveTab("CASB")}>CASB</button>
        </div>

        {/* Web Tab */}
        {activeTab === "Web" && (
          <div className="chat-container">
            {/* Panel A */}
            <div className="chat-panel">
              <h2>Company User</h2>
              <div className="chat-box">
                {chatA.map((m, i) => (
                  <div key={i} className={`message ${m.from === "A" ? "me" : "them"}`}>
                    {m.text}
                    {m.fileName && (
                      <div>
                        <strong>📎 {m.fileName}</strong>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="input-group">
                <textarea value={messageA} onChange={(e) => setMessageA(e.target.value)} rows={6} />
                <label className="custom-upload">
                  📎 File
                  <input
                    type="file"
                    ref={fileInputA}
                    onChange={(e) => {
                      setFileA(e.target.files[0]);
                      setFileNameA(e.target.files[0]?.name || "");
                    }}
                  />
                </label>
                {fileNameA && <span className="file-name">{fileNameA}</span>}
                <button onClick={() => handleSend("A", "web")}>Send</button>
              </div>
            </div>

            {/* Panel B */}
            <div className="chat-panel">
              <h2>Customer</h2>
              <div className="chat-box">
                {chatB.map((m, i) => (
                  <div key={i} className={`message ${m.from === "B" ? "me" : "them"}`}>
                    {m.text}
                    {m.fileName && (
                      <div>
                        <strong>📎 {m.fileName}</strong>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="input-group">
                <textarea value={messageB} onChange={(e) => setMessageB(e.target.value)} rows={6} />
                <label className="custom-upload">
                  📎 File
                  <input
                    type="file"
                    ref={fileInputB}
                    onChange={(e) => {
                      setFileB(e.target.files[0]);
                      setFileNameB(e.target.files[0]?.name || "");
                    }}
                  />
                </label>
                {fileNameB && <span className="file-name">{fileNameB}</span>}
                <button onClick={() => handleSend("B", "web")}>Send</button>
              </div>
            </div>
          </div>
        )}

        {/* Email Tab */}
        {activeTab === "Email" && (
          <form
            className="email-form"
            onSubmit={(e) => {
              e.preventDefault();
              handleSend("A", "email");
            }}
          >
            <div className="form-group">
              <label htmlFor="senderName">Sender Name</label>
              <input
                id="senderName"
                type="text"
                value={emailFromName}
                onChange={(e) => setEmailFromName(e.target.value)}
                placeholder="e.g. John Doe"
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="senderEmail">Sender Email</label>
              <input
                id="senderEmail"
                type="email"
                value={emailFromAddr}
                onChange={(e) => setEmailFromAddr(e.target.value)}
                placeholder="e.g. john@example.com"
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="emailTo">To</label>
              <input
                id="emailTo"
                type="text"
                value={emailTo}
                onChange={(e) => setEmailTo(e.target.value)}
                placeholder="a@b.com, b@c.com"
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="emailSubject">Subject</label>
              <input id="emailSubject" type="text" value={emailSubject} onChange={(e) => setEmailSubject(e.target.value)} placeholder="Message Subject" />
            </div>

            <div className="form-group">
              <label htmlFor="emailBody">Message Body</label>
              <textarea id="emailBody" value={emailBody} onChange={(e) => setEmailBody(e.target.value)} placeholder="Message text..." rows={6} required />
            </div>

            <div className="form-group">
              <label>Attachment</label>
              <label className="custom-upload">
                📎 Attach File
                <input
                  type="file"
                  ref={fileInputA}
                  onChange={(e) => {
                    setFileA(e.target.files[0]);
                    setFileNameA(e.target.files[0]?.name || "");
                  }}
                />
              </label>
              {fileNameA && <span className="file-name">{fileNameA}</span>}
            </div>

            <button type="submit" className="btn primary">Send Email</button>
          </form>
        )}

        {/* CASB Tab */}
        {activeTab === "CASB" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleCasbScan();
            }}
            style={{ display: "flex", flexDirection: "column", gap: 12 }}
          >
<div className="picker-card">
  <div className="picker-body">
    <div className="picker-icon">📁</div>
    <div className="picker-texts">
      <div className="picker-sub">Select a folder for DLP scanning. Subdirectories are supported..</div>
      <div className="picker-meta">
        <span className="badge">{casbFiles.length || 0} X File</span>
        <span className="divider">•</span>
        <span className="muted">Total Size: {formatBytes(totalSize)}</span>
      </div>
    </div>
    <div className="picker-actions">
      <button
        type="button"
        className="btn primary"
        onClick={() => casbFolderInputRef.current?.click()}
      >
        Select Folder
	</button>
      {casbFiles.length > 0 && (
        <button
          type="button"
          className="btn ghost"
          onClick={() => { setCasbFiles([]); setCasbItems([]); }}
        >
          Clear
        </button>
      )}
    </div>
  </div>

  {/* Gizli input */}
  <input
    ref={casbFolderInputRef}
    type="file"
    webkitdirectory="true"
    directory="true"
    multiple
    onChange={handleFolderSelect}
    style={{ display: "none" }}
  />
</div>


            {/* CASB Advanced */}
            <button type="button" className="btn outline" onClick={() => setShowCasbAdvanced((v) => !v)}>
              {showCasbAdvanced ? "Hide Advanced" : "Show Advanced"}
            </button>

			{showCasbAdvanced && (
			  <div className="card" style={{ padding: 12, borderRadius: 8, border: "1px solid #e5e7eb" }}>
				<div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 8 }}>
				  

				<div>
				  <label>JWT (Bearer)</label>
				  <input
					type="text"
					value="jwttokenTalTal"
					readOnly
					placeholder="Managed by admin / env"
					title="This token is hardcoded for demo purposes"
					style={{ background: "#f7f7f7", cursor: "not-allowed" }}
				  />
				</div>

				  {/* Data Channel seçimi */}
				  <div>
					<label>Data Channel</label>
					<select
					  value={casbDataChannel}
					  onChange={(e) => setCasbDataChannel(e.target.value)}
					>
					  <option value="CASB_API">CASB_API</option>
					  <option value="CASB_REAL_TIME">CASB_REAL_TIME</option>
					</select>
				  </div>

				  {/* Activity: kanala göre seçenekler */}
				  <div>
					<label>Activity</label>
					<select
					  value={casbActivity}
					  onChange={(e) => setCasbActivity(e.target.value)}
					>
					  {(casbDataChannel === "CASB_API" ? CASB_API_ACTIVITIES : CASB_RT_ACTIVITIES)
						.map(opt => <option key={opt} value={opt}>{opt}</option>)}
					</select>
				  </div>

				  <div>
					<label>Customer Name</label>
					<input type="text" value={casbCustomerName} onChange={(e) => setCasbCustomerName(e.target.value)} placeholder="Virtuals3curity.com" />
				  </div>
				  <div>
					<label>Timeout (ms)</label>
					<input type="number" value={casbTimeoutMs} onChange={(e) => setCasbTimeoutMs(e.target.value)} placeholder="200000" />
				  </div>
				  <div>
					<label>Cloud App Name</label>
					<input type="text" value={casbCloudAppName} onChange={(e) => setCasbCloudAppName(e.target.value)} placeholder="MyFinanceApp" />
				  </div>
				  <div>
					<label>Cloud Service Name</label>
					<input type="text" value={casbCloudServiceName} onChange={(e) => setCasbCloudServiceName(e.target.value)} placeholder="MyFinanceApp" />
				  </div>
				  <div>
					<label>Cloud App ID</label>
					<input type="text" value={casbCloudAppId} onChange={(e) => setCasbCloudAppId(e.target.value)} placeholder="10" />
				  </div>
				  <div>
					<label>Sub Cloud App ID</label>
					<input type="text" value={casbSubCloudAppId} onChange={(e) => setCasbSubCloudAppId(e.target.value)} placeholder="Customers" />
				  </div>
				</div>

				<div style={{ marginTop: 8, display: "flex", gap: 8 }}>
				  <button type="button" className="btn secondary" onClick={persistCasbAdvanced}>
					Save Advanced
				  </button>
				</div>
			  </div>
			)}



            {casbItems.length > 0 && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 8 }}>
                {casbItems.map((it, idx) => (
                  <div key={idx} style={{ background: "#f9f9f9", padding: 8, borderRadius: 6, fontSize: 12 }}>
                    <div style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{it.path}</div>
						<div style={{ marginTop: 6 }}>
						  {it.status === "idle" && <span className="status-badge">Idle</span>}
						  {it.status === "scanning" && <span className="status-badge loading">Scanning…</span>}

						  {it.status === "ok" && (
							isMatched(it.result)
							  ? <span className="status-badge ok">Sensitive Data</span>
							  : <span className="status-badge fail" style={{ color: "red" }}>Unmatched</span>
						  )}

						  {it.status === "fail" && <span className="status-badge fail">Failed</span>}
						</div>

                    {it.result && it.status !== "scanning" && (
                      <details style={{ marginTop: 6 }}>
                        <summary>Result</summary>
                        <pre style={{ maxHeight: 180, overflow: "auto" }}>
{JSON.stringify(it.result?.dlp_response || it.result, null, 2)}
                        </pre>
                      </details>
                    )}
                  </div>
                ))}
              </div>
            )}

            <button type="submit" className="btn primary">Scan Folder</button>
          </form>
        )}

        {/* DLP Result */}
        {dlpResult && (
          <div className="dlp-result">
            <h3>DLP Result</h3>
            <pre>{JSON.stringify(dlpResult, null, 2)}</pre>
          </div>
        )}
      </main>
    </>
  );
}

export default App;
