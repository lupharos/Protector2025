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
  
  // CASB form state
  const [casbFolder, setCasbFolder] = useState("");
  const [casbResult, setCasbResult] = useState(null);
  const [casbFiles, setCasbFiles] = useState([]);
  const [casbItems, setCasbItems] = useState([]); // { path, status: 'idle|scanning|ok|fail', result? }

  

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
      await Swal.fire({
        icon: "warning",
        title: "Missing Data",
        text: "Both IP and Port must be provided."
      });
      return;
    }
    localStorage.setItem("protector_ip", protectorIp.trim());
    localStorage.setItem("protector_port", String(protectorPort).trim());
    await Swal.fire({
      icon: "success",
      title: "Saved",
      text: "Protector IP and Port have been updated."
    });
    setShowSettings(false);
  };


  const handleSend = async (sender, inspectionType = "web") => {
    const text = sender === "A" ? messageA : messageB;
    const file = sender === "A" ? fileA : fileB;
	const hasText = inspectionType === "email" ? !!emailBody : !!text;
	 
	const username = inspectionType === "email"
    ? (emailFromAddr || "unknown@example.com")
    : (sender === "A" ? "userA@example.com" : "userB@example.com");
		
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
      const res = await axios.post("/api/upload", formData, {
        headers: { "Content-Type": "multipart/form-data" }
      });
      setDlpResult(res.data.result);

      const isBlocked = res.data.result?.actions?.some((a) => a.action_type === "Block");
      if (isBlocked) {
        await Swal.fire({
          icon: "error",
          title: "Blocked by DLP",
          text: "🚫 The message has been blocked by Forcepoint DLP."
        });

        const warningPayload = { text: "🚫 A message or file has been blocked by Forcepoint DLP.", fileName: null, blocked: true };
        socket.emit(sender === "A" ? "message_from_a" : "message_from_b", warningPayload);

        if (sender === "A") {
          setFileA(null); setFileNameA(""); if (fileInputA.current) fileInputA.current.value = "";
        } else {
          setFileB(null); setFileNameB(""); if (fileInputB.current) fileInputB.current.value = "";
        }
        return;
      }
    } catch (error) {
      console.error("Upload error:", error);
      await Swal.fire({
        icon: "error",
        title: "Upload Failed",
        text: "An error occurred while sending data to the server."
      });
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    const payload = { text, fileName: file?.name || null };
    socket.emit(sender === "A" ? "message_from_a" : "message_from_b", payload);
    (sender === "A" ? setChatA : setChatB)((prev) => [...prev, { from: sender, ...payload }]);

    if (sender === "A") {
      setMessageA(""); setFileA(null); setFileNameA(""); if (fileInputA.current) fileInputA.current.value = "";
    } else {
      setMessageB(""); setFileB(null); setFileNameB(""); if (fileInputB.current) fileInputB.current.value = "";
    }
  };
  
	const handleFolderSelect = (e) => {
	  const files = Array.from(e.target.files);
	  setCasbFiles(files);
	  setCasbItems(files.map(f => ({
		path: f.webkitRelativePath || f.name,
		status: "idle",
		result: null
	  })));
	};



const handleCasbScan = async () => {
  if (!casbFiles.length) {
    alert("Please select a folder first");
    return;
  }

  // SIRALI (basit) tarama
  const itemsCopy = [...casbItems];
  for (let i = 0; i < casbFiles.length; i++) {
    const file = casbFiles[i];

    itemsCopy[i] = { ...itemsCopy[i], status: "scanning" };
    setCasbItems([...itemsCopy]);

    const fd = new FormData();
    fd.append("protector_ip", protectorIp);
    fd.append("protector_port", protectorPort);
    fd.append("relative_path", file.webkitRelativePath || file.name);
    fd.append("file", file, file.name);

    try {
      const res = await axios.post("/api/casb-scan-per-file", fd, {
        headers: { "Content-Type": "multipart/form-data" }
      });

      itemsCopy[i] = {
        ...itemsCopy[i],
        status: res.data?.ok ? "ok" : "fail",
        result: res.data
      };
    } catch (err) {
      itemsCopy[i] = {
        ...itemsCopy[i],
        status: "fail",
        result: { error: err.response?.data?.error || err.message }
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
            <span className="endpoint-value">{protectorIp}:{protectorPort}</span>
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
			  <button
				className={`tab-btn ${activeTab === "Web" ? "active" : ""}`}
				onClick={() => setActiveTab("Web")}
			  >
				Web
			  </button>
			  <button
				className={`tab-btn ${activeTab === "Email" ? "active" : ""}`}
				onClick={() => setActiveTab("Email")}
			  >
				Email
			  </button>
			  <button
				className={`tab-btn ${activeTab === "CASB" ? "active" : ""}`}
				onClick={() => setActiveTab("CASB")}
			  >
				CASB
			  </button>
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
                    {m.fileName && <div><strong>📎 {m.fileName}</strong></div>}
                  </div>
                ))}
              </div>
              <div className="input-group">
                <textarea value={messageA} onChange={(e) => setMessageA(e.target.value)} rows={6} />
                <label className="custom-upload">
                  📎 File
                  <input type="file" ref={fileInputA} onChange={(e) => { setFileA(e.target.files[0]); setFileNameA(e.target.files[0]?.name || ""); }} />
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
                    {m.fileName && <div><strong>📎 {m.fileName}</strong></div>}
                  </div>
                ))}
              </div>
              <div className="input-group">
                <textarea value={messageB} onChange={(e) => setMessageB(e.target.value)} rows={6} />
                <label className="custom-upload">
                  📎 File
                  <input type="file" ref={fileInputB} onChange={(e) => { setFileB(e.target.files[0]); setFileNameB(e.target.files[0]?.name || ""); }} />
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
		  <input
			id="emailSubject"
			type="text"
			value={emailSubject}
			onChange={(e) => setEmailSubject(e.target.value)}
			placeholder="Message Subject"
		  />
		</div>

		<div className="form-group">
		  <label htmlFor="emailBody">Message Body</label>
		  <textarea
			id="emailBody"
			value={emailBody}
			onChange={(e) => setEmailBody(e.target.value)}
			placeholder="Message text..."
			rows={6}
			required
		  />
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

       {/* Casb Tab */}
		{activeTab === "CASB" && (
		  <form onSubmit={(e) => { e.preventDefault(); handleCasbScan(); }} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
			<label className="custom-upload">
			  📁 Select Folder
			  <input
				type="file"
				webkitdirectory="true"
				directory="true"
				multiple
				onChange={handleFolderSelect}
			  />
			</label>

			{casbItems.length > 0 && (
			  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 8 }}>
				{casbItems.map((it, idx) => (
				  <div key={idx} style={{ background: "#f9f9f9", padding: 8, borderRadius: 6, fontSize: 12 }}>
					<div style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
					  {it.path}
					</div>
					<div style={{ marginTop: 6 }}>
					  {it.status === "idle" && <span className="status-badge">Idle</span>}
					  {it.status === "scanning" && <span className="status-badge loading">Scanning…</span>}
					  {it.status === "ok" && <span className="status-badge ok">OK</span>}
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
