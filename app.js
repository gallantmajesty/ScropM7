(function(){
"use strict";

var DEFAULT_JOIN = "analyzing-demographic.tun.ply.gg:19132";
var DEFAULT_HOST = "analyzing-demographic.tun.ply.gg";
var DEFAULT_PORT = "19132";
var cfg = window.TV_CONFIG || {};
var cloudOn = !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
var POLL_MS = 4000;
var STALE_MS = 90000;

var cloud = { ok:false, status:null, rules:null, sessions:[], error:"" };
var engine = { installed:false, hasPlayitCfg:false, hasRcloneCfg:false, running:false, state:"idle", message:"", hostName:"", logTail:"" };

var apkUaMatch = (navigator.userAgent || "").match(/ToxicVeinAPK\/(\d+)/);
var installedApkCode = apkUaMatch ? parseInt(apkUaMatch[1], 10) : 0;
var isNativeApp = installedApkCode > 0 || !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform());
var enginePlugin = (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.ToxicVeinEngine) || null;
var setupAutoCollapsed = false;

var els = {};
[
  "statusDot","livePill","updateBanner","updateBannerText","updateBannerLink","updateProgressWrap","updateProgressFill",
  "statusText","statusMeta","mainBtn","liveStages","stageWorld","stageTunnel","stageBedrock","actionMsg","joinAddress","joinPort","copyAddrBtn",
  "playersOnline","ramWrap","ramUsed","playerNamesWrap","playerNames",
  "downloadWrap","appVersionTag",
  "engineCard","setupToggleBtn","setupBody","setupSummaryPill","engineMsg","engHostName",
  "step1Icon","step2Icon","engInstallBtn","engImportPlayitBtn","standbyToggle","copyLogBtn","engLog",
  "memberList","kpiUptime","kpiSessions","kpiAvg","kpiRam","analyticsBars","sessionFeed",
  "rulesToggleBtn","rulesBody","rulesGrid"
].forEach(function(id){ els[id] = document.getElementById(id); });

function esc(s){
  return String(s == null ? "" : s)
    .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
    .replace(/"/g,"&quot;").replace(/'/g,"&#39;");
}
function fmtMinutes(m){
  m = Math.round(m || 0);
  var h = Math.floor(m/60), r = m%60;
  if(h && r) return h+"h "+r+"m";
  if(h) return h+"h";
  return r+"m";
}
function fmtRam(mb){
  mb = Number(mb) || 0;
  if(mb <= 0) return "";
  return mb >= 1024 ? (mb/1024).toFixed(1)+" GB RAM" : Math.round(mb)+" MB RAM";
}
function sbUrl(path){ return cfg.supabaseUrl.replace(/\/$/,"") + "/rest/v1/" + path; }
function sbHeaders(extra){
  return Object.assign({
    "apikey": cfg.supabaseAnonKey,
    "Authorization": "Bearer "+cfg.supabaseAnonKey,
    "Content-Type": "application/json"
  }, extra || {});
}
function sbGet(path){
  return fetch(sbUrl(path), {headers: sbHeaders()}).then(function(r){
    if(!r.ok) throw new Error("Can't connect ("+r.status+")");
    return r.json();
  });
}
function sbInsert(table, body){
  return fetch(sbUrl(table), {
    method:"POST",
    headers: sbHeaders({"Prefer":"return=minimal"}),
    body: JSON.stringify(body)
  }).then(function(r){ if(!r.ok) throw new Error("Request failed ("+r.status+")"); return true; });
}

function currentHost(){
  var st = cloud.status;
  return st && st.is_hosting && st.host_name ? st.host_name : null;
}
function isStale(){
  var st = cloud.status;
  if(!st || !st.is_hosting || !st.heartbeat_at) return false;
  return (Date.now() - new Date(st.heartbeat_at).getTime()) > STALE_MS;
}
function phoneEngineReady(){
  return !!(enginePlugin && engine.installed && engine.hasPlayitCfg);
}
function parseAddr(){
  var raw = (cloud.status && cloud.status.join_address) ? String(cloud.status.join_address) : DEFAULT_JOIN;
  var parts = raw.split(":");
  return { host: parts[0] || DEFAULT_HOST, port: parts[1] || DEFAULT_PORT };
}
function parsePlayerNames(){
  var st = cloud.status;
  if(!st) return [];
  if(Array.isArray(st.players_list)) return st.players_list.filter(Boolean).map(String);
  if(typeof st.players_list === "string" && st.players_list.trim()){
    return st.players_list.split(",").map(function(x){ return x.trim(); }).filter(Boolean);
  }
  return [];
}
function setMsg(text, bad){
  if(!els.actionMsg) return;
  els.actionMsg.textContent = text || "";
  els.actionMsg.className = "feedback" + (bad ? " bad" : "");
}

/* ---------- render ---------- */

function renderStatus(){
  var st = cloud.status;
  var host = currentHost();
  var stale = isStale();
  var maxPlayers = (cloud.rules && cloud.rules.max_players) ? cloud.rules.max_players : 5;
  var online = host && st && st.players_online != null ? (Number(st.players_online) || 0) : 0;
  var addr = parseAddr();

  els.joinAddress.textContent = addr.host;
  els.joinPort.textContent = "Port " + addr.port;
  els.playersOnline.textContent = online + " / " + maxPlayers;

  var ramTxt = host ? fmtRam(st && st.ram_mb) : "";
  els.ramWrap.hidden = !ramTxt;
  els.ramUsed.textContent = ramTxt;

  var names = host ? parsePlayerNames() : [];
  els.playerNamesWrap.hidden = names.length === 0;
  els.playerNames.innerHTML = names.map(function(n){
    return '<span class="chip">'+esc(n)+'</span>';
  }).join("");

  var showStages = !!(engine.running && (engine.state === "starting" || engine.state === "hosting"));
  if(els.liveStages) els.liveStages.hidden = !showStages;
  if(showStages){
    function setStage(el, ok, labelOk, labelWait){
      if(!el) return;
      el.className = "stage-pill " + (ok ? "ok" : "wait");
      el.textContent = ok ? (labelOk + " ✓") : (labelWait + "...");
    }
    setStage(els.stageWorld, !!engine.worldReady, "World", "World");
    setStage(els.stageTunnel, !!engine.tunnelReady, "Tunnel", "Tunnel");
    setStage(els.stageBedrock, !!engine.bdsReady, "Bedrock", engine.signalingReady ? "Finishing" : "Bedrock");
  }

  if(!cloudOn){
    els.statusDot.className = "dot off";
    els.livePill.className = "status-pill off";
    els.livePill.textContent = "NO CONFIG";
    els.statusText.textContent = "Not connected";
    els.statusMeta.textContent = "Missing database config.";
    els.mainBtn.disabled = true;
  } else if(!cloud.ok){
    els.statusDot.className = "dot warn";
    els.livePill.className = "status-pill warn";
    els.livePill.textContent = "OFFLINE";
    els.statusText.textContent = "No internet";
    els.statusMeta.textContent = "Retrying automatically...";
    els.mainBtn.disabled = true;
  } else if(engine.running && engine.state === "installing"){
    els.statusDot.className = "dot warn";
    els.livePill.className = "status-pill warn";
    els.livePill.textContent = "SETTING UP";
    els.statusText.textContent = "Setting up server...";
    els.statusMeta.textContent = engine.message || "Please keep app open on Wi-Fi.";
    els.mainBtn.textContent = "Setting up...";
    els.mainBtn.className = "big-btn start";
    els.mainBtn.disabled = true;
  } else if(engine.running && engine.state === "starting"){
    els.statusDot.className = "dot warn";
    els.livePill.className = "status-pill warn";
    els.livePill.textContent = "BOOTING";
    els.statusText.textContent = engine.signalingReady ? "Almost ready..." : "Starting server...";
    els.statusMeta.textContent = engine.message || "Wait ~1–2 min on phone before joining.";
    els.mainBtn.textContent = "Cancel & Stop";
    els.mainBtn.className = "big-btn stop";
    els.mainBtn.disabled = false;
  } else if(engine.running && engine.state === "stopping"){
    els.statusDot.className = "dot warn";
    els.livePill.className = "status-pill warn";
    els.livePill.textContent = "SAVING";
    els.statusText.textContent = "Saving world...";
    els.statusMeta.textContent = engine.message || "Please wait a moment.";
    els.mainBtn.textContent = "Saving...";
    els.mainBtn.className = "big-btn stop";
    els.mainBtn.disabled = true;
  } else if((engine.running && engine.state === "hosting") || (host && !stale)){
    var liveName = (engine.running && engine.activeHost) ? engine.activeHost : host;
    els.statusDot.className = "dot on";
    els.livePill.className = "status-pill on";
    els.livePill.textContent = "LIVE";
    els.statusText.textContent = liveName ? (liveName + " is hosting") : "Server is LIVE";
    els.statusMeta.textContent = (engine.running && !engine.bdsReady)
      ? "Booting world..."
      : "Connected! Open Minecraft and join now.";
    els.mainBtn.textContent = "Stop Server";
    els.mainBtn.className = "big-btn stop";
    els.mainBtn.disabled = false;
  } else {
    els.statusDot.className = "dot off";
    els.livePill.className = "status-pill off";
    els.livePill.textContent = "OFFLINE";
    els.statusText.textContent = host && stale ? (host + " disconnected") : "Server is Offline";
    els.statusMeta.textContent = phoneEngineReady()
      ? "Tap Start Server to host from this phone."
      : "Tap Start Server to begin playing.";
    els.mainBtn.textContent = "Start Server";
    els.mainBtn.className = "big-btn start";
    els.mainBtn.disabled = false;
  }
}

function sessionMinutes(s, host){
  if(typeof s.duration_min === "number" && s.duration_min !== null) return s.duration_min;
  var a = new Date(s.started_at).getTime();
  if(isNaN(a)) return 0;
  if(s.ended_at){
    var b = new Date(s.ended_at).getTime();
    return Math.max(0, (b-a)/60000);
  }
  if(s.host_name === host) return Math.max(0, (Date.now()-a)/60000);
  return 0;
}

function renderMembers(){
  var host = currentHost();
  var totals = {};
  (cloud.sessions || []).forEach(function(s){
    if(!s || !s.host_name) return;
    var n = String(s.host_name);
    totals[n] = (totals[n] || 0) + sessionMinutes(s, host);
  });
  if(host && totals[host] == null) totals[host] = 0;

  var names = Object.keys(totals).sort(function(a, b){
    if(a === host && b !== host) return -1;
    if(b === host && a !== host) return 1;
    return (totals[b] || 0) - (totals[a] || 0);
  });

  if(!names.length){
    els.memberList.innerHTML = '<div class="empty-text">No sessions yet.</div>';
    return;
  }
  els.memberList.innerHTML = names.map(function(n){
    var live = n === host;
    return '<div class="host-row'+(live?' live':'')+'">'
      + '<strong>'+esc(n)+(live?' • Now':'')+'</strong>'
      + '<span class="host-time">'+esc(fmtMinutes(totals[n]))+'</span>'
      + '</div>';
  }).join("");
}

var lastRenderedLog = "";
function copyTextSafe(text, okMsg){
  if(navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(text).then(function(){
      setMsg(okMsg);
    }).catch(function(){ fallbackCopy(text, okMsg); });
  } else {
    fallbackCopy(text, okMsg);
  }
}
function fallbackCopy(text, okMsg){
  try {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
    setMsg(okMsg);
  } catch (e) {
    setMsg("Long-press the log box to copy.", true);
  }
}

function renderEngine(){
  if(!enginePlugin || !els.engineCard) return;
  els.engineCard.hidden = false;

  var ready = phoneEngineReady();
  var apkLabel = installedApkCode >= 11 ? "v3.0.0"
    : (installedApkCode === 10 ? "v2.0.7 (old)"
    : (installedApkCode === 9 ? "v2.0.6 (old)"
    : (installedApkCode === 8 ? "v2.0.5 (old)"
    : (installedApkCode === 7 ? "v2.0.4 (old)"
    : (installedApkCode === 6 ? "v2.0.3 (old)"
    : (installedApkCode === 5 ? "v2.0.2 (old)"
    : (installedApkCode === 4 ? "v2.0.1 (old)"
    : (installedApkCode === 3 ? "v2.0.0 (old)" : "web"))))))));
  els.setupSummaryPill.textContent = engine.running ? engine.state.toUpperCase() : (ready ? "Ready • " + apkLabel : apkLabel);
  els.setupSummaryPill.className = "mini-pill" + (ready ? " ready" : "");
  els.engineMsg.textContent = ready
    ? "This phone is ready — just tap Start Server above."
    : (engine.message || "Finish these 2 steps once to host straight from your phone.");

  function mark(iconEl, btnEl, done, doneText, todoText){
    if(!iconEl || !btnEl) return;
    iconEl.className = "step-dot" + (done ? " done" : "");
    iconEl.textContent = done ? "✓" : iconEl.getAttribute("data-num");
    btnEl.textContent = done ? doneText : todoText;
    btnEl.className = "step-btn" + (done ? " done" : "");
    btnEl.disabled = !!engine.running;
  }
  if(els.step1Icon && !els.step1Icon.getAttribute("data-num")){
    els.step1Icon.setAttribute("data-num","1");
    if(els.step2Icon) els.step2Icon.setAttribute("data-num","2");
  }
  mark(els.step1Icon, els.engInstallBtn, !!engine.installed, "Re-run", engine.state==="installing" ? "Working..." : "Set up");
  mark(els.step2Icon, els.engImportPlayitBtn, !!engine.hasPlayitCfg, "Change", "Pick file");

  if(els.engHostName && document.activeElement !== els.engHostName && !els.engHostName.value && engine.hostName){
    els.engHostName.value = engine.hostName;
  }
  var nextLog = engine.logTail || "No logs yet.";
  if(els.engLog && nextLog !== lastRenderedLog){
    els.engLog.textContent = nextLog;
    lastRenderedLog = nextLog;
  }
}

function renderAll(){
  renderStatus();
  renderMembers();
  renderAnalytics();
  renderRules();
  renderEngine();
}

var selectedRange = "24h";
var standbyPendingTimer = null;

function rangeMs(r){
  if(r === "24h") return 24 * 60 * 60 * 1000;
  if(r === "7d") return 7 * 24 * 60 * 60 * 1000;
  return 30 * 24 * 60 * 60 * 1000;
}

function fmtAgo(iso){
  var t = new Date(iso).getTime();
  if(isNaN(t)) return "";
  var min = Math.max(0, Math.round((Date.now() - t) / 60000));
  if(min < 1) return "now";
  if(min < 60) return min + "m ago";
  var h = Math.round(min / 60);
  if(h < 48) return h + "h ago";
  return Math.round(h / 24) + "d ago";
}

function renderAnalytics(){
  if(!els.kpiUptime) return;
  var host = currentHost();
  var cutoff = Date.now() - rangeMs(selectedRange);
  var list = (cloud.sessions || []).filter(function(s){
    var t = new Date(s.started_at).getTime();
    return !isNaN(t) && t >= cutoff;
  });
  var totalMin = 0, peakRam = 0;
  var byHost = {};
  list.forEach(function(s){
    var m = sessionMinutes(s, host);
    totalMin += m;
    var r = Number(s.peak_ram_mb) || 0;
    if(r > peakRam) peakRam = r;
    var n = String(s.host_name || "Host");
    byHost[n] = (byHost[n] || 0) + m;
  });
  els.kpiUptime.textContent = fmtMinutes(totalMin);
  els.kpiSessions.textContent = String(list.length);
  els.kpiAvg.textContent = list.length ? fmtMinutes(totalMin / list.length) : "0m";
  els.kpiRam.textContent = peakRam ? (peakRam >= 1024 ? (peakRam/1024).toFixed(1)+" GB" : peakRam+" MB") : "—";

  var hosts = Object.keys(byHost).sort(function(a,b){ return byHost[b] - byHost[a]; });
  var maxM = hosts.length ? Math.max(1, byHost[hosts[0]]) : 1;
  if(els.analyticsBars){
    els.analyticsBars.innerHTML = hosts.length ? hosts.map(function(n){
      var pct = Math.max(6, Math.round((byHost[n] / maxM) * 100));
      return '<div class="bar-row"><div class="bar-top"><strong>'+esc(n)+'</strong><span>'+esc(fmtMinutes(byHost[n]))+'</span></div>'
        + '<div class="bar-track"><div class="bar-fill" style="width:'+pct+'%"></div></div></div>';
    }).join("") : '<div class="empty-text">No sessions in this range yet.</div>';
  }
  if(els.sessionFeed){
    els.sessionFeed.innerHTML = list.slice(0, 8).map(function(s){
      var m = fmtMinutes(sessionMinutes(s, host));
      var ram = s.peak_ram_mb ? (" • " + (s.peak_ram_mb >= 1024 ? (s.peak_ram_mb/1024).toFixed(1)+"G" : s.peak_ram_mb+"M")) : "";
      return '<div class="feed-item"><span><strong>'+esc(s.host_name || "Host")+'</strong> '+esc(fmtAgo(s.started_at))+'</span><span>'+esc(m)+esc(ram)+'</span></div>';
    }).join("");
  }
}

function renderRules(){
  if(!els.rulesGrid) return;
  var r = cloud.rules;
  if(!r){ els.rulesGrid.innerHTML = '<div class="empty-text">Loading rules...</div>'; return; }
  var items = [
    ["Max players", r.max_players],
    ["View distance", r.view_distance],
    ["Sim distance", r.sim_distance],
    ["Backups kept", r.keep_backups],
    ["SelfTP default off", r.selftp_default_off ? "Yes" : "No"],
    ["Block deathpos", r.block_deathpos ? "Yes" : "No"]
  ];
  els.rulesGrid.innerHTML = items.map(function(p){
    return '<div class="rule-chip"><span>'+esc(p[0])+'</span><strong>'+esc(p[1])+'</strong></div>';
  }).join("");
}

function maybeAutoHandoff(){
  if(!els.standbyToggle || !els.standbyToggle.checked) return;
  if(!cloud.ok || !phoneEngineReady() || engine.running) return;
  var host = currentHost();
  var stale = isStale();
  if(host && !stale){
    if(standbyPendingTimer){ clearTimeout(standbyPendingTimer); standbyPendingTimer = null; }
    return;
  }
  if(standbyPendingTimer) return;
  // Random small delay (3-10s) so multiple standby phones don't collide
  var delay = 3000 + Math.floor(Math.random() * 7000);
  setMsg("Standby ready — taking over hosting in " + Math.round(delay/1000) + "s...");
  standbyPendingTimer = setTimeout(function(){
    standbyPendingTimer = null;
    if(!els.standbyToggle.checked || engine.running) return;
    if(currentHost() && !isStale()) return;
    var name = (els.engHostName && els.engHostName.value.trim()) || engine.hostName || "AndroidHost";
    enginePlugin.startHost({hostName: name, joinAddress: DEFAULT_JOIN}).then(refreshEngine).catch(function(){});
  }, delay);
}

/* ---------- actions ---------- */

els.mainBtn.addEventListener("click", function(){
  var host = currentHost();
  var live = !!(host && !isStale());

  if(live || (enginePlugin && engine.running && engine.state === "starting")){
    els.mainBtn.disabled = true;
    if(enginePlugin && engine.running){
      setMsg("Saving world to cloud and stopping...");
      enginePlugin.stopHost().then(refreshEngine).catch(function(e){ setMsg(e.message, true); });
      return;
    }
    sbInsert("tv_commands", {command_text:"HOST_STOP", issued_by:host, status:"queued"})
      .then(function(){ setMsg("Stopping server & saving world..."); return sync(); })
      .catch(function(e){ setMsg(e.message, true); renderStatus(); });
    return;
  }

  // Start server (auto-runs setup inside the same Start Server button if needed!)
  if(enginePlugin && !engine.installed){
    setMsg("First-time setup started — please stay on Wi-Fi...");
    els.mainBtn.disabled = true;
    enginePlugin.installRuntime()
      .then(refreshEngine)
      .catch(function(e){ setMsg(e.message, true); renderStatus(); });
    return;
  }
  if(phoneEngineReady()){
    var name = (els.engHostName && els.engHostName.value.trim()) || engine.hostName || "AndroidHost";
    setMsg("Starting server on this phone...");
    els.mainBtn.disabled = true;
    enginePlugin.startHost({hostName: name, joinAddress: DEFAULT_JOIN})
      .then(refreshEngine)
      .catch(function(e){ setMsg(e.message, true); renderStatus(); });
    return;
  }
  if(enginePlugin && !engine.hasPlayitCfg){
    if(els.setupBody) els.setupBody.hidden = false;
    if(els.setupToggleBtn) els.setupToggleBtn.setAttribute("aria-expanded", "true");
    setMsg("Pick your tunnel file (playit.toml) in Host settings once.", true);
    return;
  }

  els.mainBtn.disabled = true;
  sbInsert("tv_commands", {command_text:"HOST_START", issued_by:"host", status:"queued"})
    .then(function(){
      setMsg(enginePlugin ? "Finish 'Host on this phone' below to host here." : "Start request sent!");
      return sync();
    })
    .catch(function(e){ setMsg(e.message, true); renderStatus(); });
});

els.copyAddrBtn.addEventListener("click", function(){
  var addr = parseAddr();
  if(navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(addr.host).then(function(){
      setMsg("Copied: " + addr.host + " (Port " + addr.port + ")");
    }).catch(function(){
      setMsg(addr.host + " • Port " + addr.port);
    });
  } else {
    setMsg(addr.host + " • Port " + addr.port);
  }
});

if(els.setupToggleBtn && els.setupBody){
  els.setupToggleBtn.addEventListener("click", function(){
    var open = els.setupBody.hidden;
    els.setupBody.hidden = !open;
    els.setupToggleBtn.setAttribute("aria-expanded", open ? "true" : "false");
  });
}
if(els.rulesToggleBtn && els.rulesBody){
  els.rulesToggleBtn.addEventListener("click", function(){
    var open = els.rulesBody.hidden;
    els.rulesBody.hidden = !open;
    els.rulesToggleBtn.setAttribute("aria-expanded", open ? "true" : "false");
  });
}
if(els.standbyToggle){
  try { els.standbyToggle.checked = localStorage.getItem("tv_standby") === "1"; } catch(e){}
  els.standbyToggle.addEventListener("change", function(){
    try { localStorage.setItem("tv_standby", els.standbyToggle.checked ? "1" : "0"); } catch(e){}
    if(els.standbyToggle.checked) maybeAutoHandoff();
    else if(standbyPendingTimer){ clearTimeout(standbyPendingTimer); standbyPendingTimer = null; }
  });
}
Array.prototype.forEach.call(document.querySelectorAll(".range-tab"), function(btn){
  btn.addEventListener("click", function(){
    selectedRange = btn.getAttribute("data-range") || "24h";
    Array.prototype.forEach.call(document.querySelectorAll(".range-tab"), function(b){
      b.classList.toggle("active", b === btn);
    });
    renderAnalytics();
  });
});

if(els.copyLogBtn){
  els.copyLogBtn.addEventListener("click", function(){
    var txt = (els.engLog && els.engLog.textContent) || "No logs yet.";
    copyTextSafe(txt, "Log copied! Paste it in chat.");
  });
}
if(enginePlugin){
  els.engInstallBtn.addEventListener("click", function(){
    setMsg("Installing server files — stay on Wi-Fi...");
    enginePlugin.installRuntime().then(refreshEngine).catch(function(e){ setMsg(e.message, true); });
  });
  if(els.engImportPlayitBtn){
    els.engImportPlayitBtn.addEventListener("click", function(){
      enginePlugin.importConfig({kind:"playit"})
        .then(function(){ setMsg("Tunnel file added."); return refreshEngine(); })
        .catch(function(e){ setMsg(e.message, true); });
    });
  }
  if(els.engHostName){
    els.engHostName.addEventListener("change", function(){
      enginePlugin.setHostName({name: els.engHostName.value.trim()}).catch(function(){});
    });
  }
}

/* ---------- sync ---------- */

function refreshEngine(){
  if(!enginePlugin) return Promise.resolve();
  return enginePlugin.getState().then(function(st){
    engine = Object.assign(engine, st || {});
    renderAll();
  }).catch(function(){});
}

function sync(){
  if(!cloudOn){ renderAll(); return Promise.resolve(); }
  return Promise.all([
    sbGet("tv_status?id=eq.1&select=*"),
    sbGet("tv_rules?id=eq.1&select=*"),
    sbGet("tv_sessions?select=id,host_name,started_at,ended_at,duration_min,peak_ram_mb&order=started_at.desc&limit=500")
  ]).then(function(res){
    cloud.status = (res[0] && res[0][0]) || null;
    cloud.rules = (res[1] && res[1][0]) || null;
    cloud.sessions = res[2] || [];
    cloud.ok = true;
    cloud.error = "";
    renderAll();
    maybeAutoHandoff();
  }).catch(function(e){
    cloud.ok = false;
    cloud.error = e && e.message ? e.message : "Offline";
    renderAll();
  });
}

function checkAppVersion(){
  fetch("./version.json?t=" + Date.now(), {cache:"no-store"})
    .then(function(r){ return r.ok ? r.json() : null; })
    .then(function(v){
      if(!v) return;
      if(els.appVersionTag && v.webVersion) els.appVersionTag.textContent = "v" + v.webVersion;
      if(els.downloadWrap && isNativeApp) els.downloadWrap.style.display = "none";
      if(els.updateBanner && isNativeApp && v.apkVersionCode && installedApkCode > 0 && Number(v.apkVersionCode) > installedApkCode){
        els.updateBanner.hidden = false;
        els.updateBannerText.textContent = "New app update (v" + (v.apkVersion || v.apkVersionCode) + ")";
        if(v.apkUrl) els.updateBannerLink.href = v.apkUrl;
      }
    }).catch(function(){});
}

var updatePollTimer = null;
function stopUpdatePoll(){
  if(updatePollTimer){ clearInterval(updatePollTimer); updatePollTimer = null; }
}
function resetUpdateBtn(){
  if(els.updateBannerLink){
    els.updateBannerLink.textContent = "Update";
    els.updateBannerLink.classList.remove("busy");
  }
}
function pollSelfUpdate(){
  if(!enginePlugin || typeof enginePlugin.getUpdateStatus !== "function") return;
  stopUpdatePoll();
  updatePollTimer = setInterval(function(){
    enginePlugin.getUpdateStatus().then(function(st){
      if(!st) return;
      var pct = Math.max(0, Math.min(100, Number(st.progress) || 0));
      if(els.updateProgressWrap) els.updateProgressWrap.hidden = false;
      if(els.updateProgressFill) els.updateProgressFill.style.width = pct + "%";
      if(st.downloading){
        var sizeTxt = (st.totalMb > 0) ? (" " + st.downloadedMb + "/" + st.totalMb + " MB") : "";
        if(els.updateBannerText) els.updateBannerText.textContent = "Downloading update..." + sizeTxt;
        if(els.updateBannerLink){ els.updateBannerLink.textContent = pct + "%"; els.updateBannerLink.classList.add("busy"); }
      } else if(st.error){
        stopUpdatePoll();
        resetUpdateBtn();
        if(els.updateProgressWrap) els.updateProgressWrap.hidden = true;
        if(els.updateBannerText) els.updateBannerText.textContent = "Update failed — tap to retry";
        setMsg(st.error, true);
      } else if(pct >= 100){
        stopUpdatePoll();
        resetUpdateBtn();
        if(els.updateBannerText) els.updateBannerText.textContent = "Tap Update in Android popup";
        setMsg("Update ready — tap Update in the popup!");
      }
    }).catch(function(){});
  }, 400);
}

if(els.updateBannerLink){
  els.updateBannerLink.addEventListener("click", function(e){
    e.preventDefault();
    var url = els.updateBannerLink.href || "https://scropm7.vercel.app/ToxicVeinHost.apk";
    if(enginePlugin && typeof enginePlugin.downloadAndInstallUpdate === "function" && installedApkCode >= 6){
      if(els.updateBannerLink.classList.contains("busy")) return;
      els.updateBannerLink.textContent = "Starting...";
      els.updateBannerLink.classList.add("busy");
      if(els.updateProgressWrap) els.updateProgressWrap.hidden = false;
      if(els.updateProgressFill) els.updateProgressFill.style.width = "2%";
      enginePlugin.downloadAndInstallUpdate({url: url}).then(function(res){
        if(res && res.status === "need_permission"){
          resetUpdateBtn();
          if(els.updateProgressWrap) els.updateProgressWrap.hidden = true;
          if(els.updateBannerText) els.updateBannerText.textContent = "Allow installs once, then tap Update";
          setMsg("Turn on 'Allow from this source', then come back and tap Update.");
          return;
        }
        setMsg("Downloading update inside app...");
        pollSelfUpdate();
      }).catch(function(err){
        resetUpdateBtn();
        if(els.updateProgressWrap) els.updateProgressWrap.hidden = true;
        setMsg((err && err.message) || "Update failed.", true);
      });
      return;
    }
    if(enginePlugin && typeof enginePlugin.openUrl === "function" && installedApkCode >= 5){
      enginePlugin.openUrl({url: url}).catch(function(){ copyTextSafe(url, "Link copied — paste in Chrome to update."); });
      setMsg("Opening Chrome to download update...");
      return;
    }
    copyTextSafe(url, "Link copied — paste in Chrome to update.");
  });
}

if(isNativeApp && els.downloadWrap) els.downloadWrap.style.display = "none";

if("serviceWorker" in navigator){
  window.addEventListener("load", function(){
    navigator.serviceWorker.register("./sw.js").catch(function(){});
  });
}

setInterval(function(){ sync(); refreshEngine(); }, POLL_MS);
document.addEventListener("visibilitychange", function(){ if(!document.hidden){ sync(); refreshEngine(); } });
window.addEventListener("online", sync);

checkAppVersion();
refreshEngine();
sync();
})();
